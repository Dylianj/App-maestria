import {
  query,
  recordAudit,
} from '/opt/nodejs/src/db.mjs';
import {
  authenticateRequest,
  requireRoles,
} from '/opt/nodejs/src/auth.mjs';
import {
  HttpError,
  getMethod,
  getPath,
  getQuery,
  jsonResponse,
  handleError,
  assertUuid,
  cleanText,
} from '/opt/nodejs/src/http.mjs';
import {
  DEFAULT_RISK_CONFIG,
  daysRemaining,
  daysSince,
  computeWeightedProgress,
  countConsecutiveNoResponse,
  evaluateRisk,
} from '/opt/nodejs/src/risk.mjs';

async function loadScopedDataset(user, filters = {}) {
  const conditions = [];
  const params = [];

  // RBAC estricto a nivel de fila
  if (user.rol_codigo === 'POSTULANTE') {
    params.push(user.id_usuario);
    conditions.push(`i.id_postulante = $${params.length}`);
  } else if (user.rol_codigo === 'TUTOR') {
    params.push(user.id_usuario);
    conditions.push(`i.id_tutor = $${params.length}`);
  }

  if (filters.enrollmentId) {
    params.push(assertUuid(filters.enrollmentId, 'enrollmentId'));
    conditions.push(`i.id_inscripcion = $${params.length}`);
  }
  if (filters.programId) {
    params.push(assertUuid(filters.programId, 'programId'));
    conditions.push(`p.id_programa = $${params.length}`);
  }
  if (filters.cohortId) {
    params.push(assertUuid(filters.cohortId, 'cohortId'));
    conditions.push(`c.id_convocatoria = $${params.length}`);
  }
  if (filters.courseId) {
    params.push(assertUuid(filters.courseId, 'courseId'));
    conditions.push(`i.id_curso = $${params.length}`);
  }
  if (filters.tutorId && ['ADMIN', 'COORDINADOR'].includes(user.rol_codigo)) {
    params.push(assertUuid(filters.tutorId, 'tutorId'));
    conditions.push(`i.id_tutor = $${params.length}`);
  }
  if (filters.status && ['En curso', 'Aprobado', 'No aprobado', 'Retirado'].includes(filters.status)) {
    params.push(filters.status);
    conditions.push(`i.estado = $${params.length}`);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [cfgRes, enrRes, activeCoursesRes] = await Promise.all([
    query(`SELECT * FROM config_riesgo WHERE id_config = 1`),
    query(
      `SELECT i.id_inscripcion, i.id_postulante, i.id_curso, i.id_tutor,
              i.fecha_inscripcion, COALESCE(i.fecha_limite_override, cp.fecha_limite) AS fecha_limite,
              i.estado, i.ultima_actividad_en, i.creado_en,
              u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo, u.sede AS postulante_sede,
              pp.documento_identidad, pp.telefono, pp.ciudad, pp.titulo_pregrado,
              pp.s3_key_documento_identidad, pp.s3_key_titulo_pregrado, pp.s3_key_hoja_vida,
              pp.perfil_completo,
              t.nombre_completo AS tutor_nombre, t.correo AS tutor_correo,
              cp.codigo AS curso_codigo, cp.nombre AS curso_nombre, cp.plazo_maximo_dias, cp.activo AS curso_activo,
              c.id_convocatoria, c.codigo AS convocatoria_codigo, c.nombre AS convocatoria_nombre,
              c.fecha_inicio AS convocatoria_inicio, c.fecha_cierre AS convocatoria_cierre,
              c.porcentaje_minimo_aprobacion, c.requisitos_aprobacion,
              p.id_programa, p.codigo AS programa_codigo, p.nombre AS programa_nombre, p.facultad
         FROM inscripcion i
         JOIN usuario u ON u.id_usuario = i.id_postulante
         LEFT JOIN postulante_perfil pp ON pp.id_usuario = u.id_usuario
         LEFT JOIN usuario t ON t.id_usuario = i.id_tutor
         JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
         JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
         JOIN programa_maestria p ON p.id_programa = c.id_programa
         ${whereSql}
        ORDER BY p.nombre ASC, u.nombre_completo ASC`,
      params
    ),
    query(`SELECT COUNT(*)::int AS total FROM curso_preparatorio WHERE activo = TRUE`),
  ]);

  const riskConfig = cfgRes.rows[0] || DEFAULT_RISK_CONFIG;
  const rows = enrRes.rows;
  const globalActiveCourses = Number(activeCoursesRes.rows[0]?.total || 0);

  if (rows.length === 0) {
    return {
      riskConfig,
      enrollments: [],
      globalActiveCourses,
    };
  }

  const enrollmentIds = rows.map((r) => r.id_inscripcion);
  const courseIds = [...new Set(rows.map((r) => r.id_curso))];

  const [actsRes, evsRes, fupsRes, notifsRes] = await Promise.all([
    query(
      `SELECT * FROM actividad WHERE id_curso = ANY($1::uuid[]) ORDER BY orden ASC, fecha_limite ASC`,
      [courseIds]
    ),
    query(
      `SELECT e.*, rev.nombre_completo AS revisor_nombre
         FROM evidencia e
         LEFT JOIN usuario rev ON rev.id_usuario = e.revisado_por
        WHERE e.id_inscripcion = ANY($1::uuid[])
        ORDER BY e.cargado_en DESC`,
      [enrollmentIds]
    ),
    query(
      `SELECT s.*, t.nombre_completo AS tutor_nombre
         FROM seguimiento s
         JOIN usuario t ON t.id_usuario = s.id_tutor
        WHERE s.id_inscripcion = ANY($1::uuid[])
        ORDER BY s.fecha_contacto DESC, s.hora_contacto DESC, s.creado_en DESC`,
      [enrollmentIds]
    ),
    query(
      `SELECT n.*
         FROM notificacion_alerta n
        WHERE n.id_inscripcion = ANY($1::uuid[])
        ORDER BY n.enviado_en DESC`,
      [enrollmentIds]
    ),
  ]);

  const actsByCourse = new Map();
  for (const a of actsRes.rows) {
    if (!actsByCourse.has(a.id_curso)) actsByCourse.set(a.id_curso, []);
    actsByCourse.get(a.id_curso).push(a);
  }

  const evsByEnr = new Map();
  for (const e of evsRes.rows) {
    if (!evsByEnr.has(e.id_inscripcion)) evsByEnr.set(e.id_inscripcion, []);
    evsByEnr.get(e.id_inscripcion).push(e);
  }

  const fupsByEnr = new Map();
  for (const f of fupsRes.rows) {
    if (!fupsByEnr.has(f.id_inscripcion)) fupsByEnr.set(f.id_inscripcion, []);
    fupsByEnr.get(f.id_inscripcion).push(f);
  }

  const notifsByEnr = new Map();
  for (const n of notifsRes.rows) {
    if (!notifsByEnr.has(n.id_inscripcion)) notifsByEnr.set(n.id_inscripcion, []);
    notifsByEnr.get(n.id_inscripcion).push(n);
  }

  let enrollments = rows.map((row) => {
    const activities = actsByCourse.get(row.id_curso) || [];
    const evidences = evsByEnr.get(row.id_inscripcion) || [];
    const followups = fupsByEnr.get(row.id_inscripcion) || [];
    const notifications = notifsByEnr.get(row.id_inscripcion) || [];

    const progress = computeWeightedProgress(
      activities,
      evidences,
      Number(row.porcentaje_minimo_aprobacion || riskConfig.porcentaje_aprobacion_default || 80)
    );
    const remaining = daysRemaining(row.fecha_limite);
    const inactive = daysSince(row.ultima_actividad_en);
    const consecutiveNoResp = countConsecutiveNoResponse(followups);
    const risk = evaluateRisk(
      {
        estado: row.estado,
        fechaLimite: row.fecha_limite,
        diasRestantes: remaining,
        diasInactividad: inactive,
        sinRespuestaConsecutivos: consecutiveNoResp,
        progressPct: progress.progressPct,
        rejectedCount: progress.rejectedCount,
        pendingActivities: progress.pendingActivities,
      },
      riskConfig
    );

    const noResponseTotal = followups.filter((f) => f.resultado === 'Sin respuesta').length;

    return {
      ...row,
      fecha_inscripcion: String(row.fecha_inscripcion).slice(0, 10),
      fecha_limite: String(row.fecha_limite).slice(0, 10),
      avance_ponderado_pct: progress.progressPct,
      actividades_completadas: progress.completedActivities,
      actividades_pendientes: progress.pendingActivities,
      total_actividades: progress.totalActivities,
      evidencias_rechazadas: progress.rejectedCount,
      cumple_aprobacion: progress.meetsApproval,
      dias_restantes: remaining,
      dias_inactividad: inactive,
      seguimientos_total: followups.length,
      seguimientos_sin_respuesta: noResponseTotal,
      seguimientos_sin_respuesta_consecutivos: consecutiveNoResp,
      ultimo_seguimiento: followups[0] || null,
      riesgo_nivel: risk.nivel,
      riesgo_motivos: risk.motivos,
      activities,
      evidences,
      followups,
      notifications,
    };
  });

  if (filters.risk && ['Alto', 'Medio', 'Bajo'].includes(filters.risk)) {
    enrollments = enrollments.filter((e) => e.riesgo_nivel === filters.risk);
  }

  return {
    riskConfig,
    enrollments,
    globalActiveCourses,
  };
}

function buildKpisAndCharts(user, enrollments, globalActiveCourses) {
  const distinctStudents = new Set(enrollments.map((e) => e.id_postulante));
  const distinctActiveCourses = new Set(
    enrollments.filter((e) => e.curso_activo).map((e) => e.id_curso)
  );

  const totalPostulantes = distinctStudents.size;
  const cursosActivos =
    user.rol_codigo === 'ADMIN' || user.rol_codigo === 'COORDINADOR'
      ? globalActiveCourses
      : distinctActiveCourses.size;
  const postulantesAprobados = enrollments.filter((e) => e.estado === 'Aprobado').length;
  const postulantesEnRiesgo = enrollments.filter((e) => e.riesgo_nivel === 'Alto').length;
  const porcentajeCumplimiento =
    enrollments.length > 0
      ? Math.round(
          enrollments.reduce((acc, e) => acc + Number(e.avance_ponderado_pct || 0), 0) /
            enrollments.length
        )
      : 0;
  const actividadesPendientes = enrollments.reduce(
    (acc, e) => acc + Number(e.actividades_pendientes || 0),
    0
  );
  const seguimientosRealizados = enrollments.reduce(
    (acc, e) => acc + Number(e.seguimientos_total || 0),
    0
  );
  const seguimientosSinRespuesta = enrollments.reduce(
    (acc, e) => acc + Number(e.seguimientos_sin_respuesta || 0),
    0
  );

  // Gráfica 1: Distribución por programa de maestría
  const progMap = new Map();
  for (const e of enrollments) {
    const key = e.id_programa;
    if (!progMap.has(key)) {
      progMap.set(key, {
        id_programa: e.id_programa,
        codigo: e.programa_codigo,
        programa: e.programa_nombre,
        total: 0,
        aprobados: 0,
        enCurso: 0,
        enRiesgo: 0,
      });
    }
    const bucket = progMap.get(key);
    bucket.total += 1;
    if (e.estado === 'Aprobado') bucket.aprobados += 1;
    else if (e.estado === 'En curso') bucket.enCurso += 1;
    if (e.riesgo_nivel === 'Alto') bucket.enRiesgo += 1;
  }

  // Gráfica 2: Estado de avance ponderado por tramos
  const progressRanges = [
    { rango: '0%', cantidad: 0 },
    { rango: '1% – 39%', cantidad: 0 },
    { rango: '40% – 79%', cantidad: 0 },
    { rango: '80% – 99%', cantidad: 0 },
    { rango: '100%', cantidad: 0 },
  ];
  for (const e of enrollments) {
    const p = Number(e.avance_ponderado_pct || 0);
    if (p === 0) progressRanges[0].cantidad += 1;
    else if (p < 40) progressRanges[1].cantidad += 1;
    else if (p < 80) progressRanges[2].cantidad += 1;
    else if (p < 100) progressRanges[3].cantidad += 1;
    else progressRanges[4].cantidad += 1;
  }

  // Gráfica 3: Clasificación por riesgo (semáforo institucional UIDE)
  const riskCounts = { Bajo: 0, Medio: 0, Alto: 0 };
  for (const e of enrollments) {
    if (riskCounts[e.riesgo_nivel] !== undefined) riskCounts[e.riesgo_nivel] += 1;
  }
  const clasificacionPorRiesgo = [
    { nivel: 'Bajo', cantidad: riskCounts.Bajo, color: '#15803D' },
    { nivel: 'Medio', cantidad: riskCounts.Medio, color: '#B45309' },
    { nivel: 'Alto', cantidad: riskCounts.Alto, color: '#B91C1C' },
  ];

  // Gráfica 4: Actividades pendientes vs completadas por curso
  const actCourseMap = new Map();
  for (const e of enrollments) {
    const key = e.id_curso;
    if (!actCourseMap.has(key)) {
      actCourseMap.set(key, {
        codigo: e.curso_codigo,
        curso: e.curso_nombre,
        completadas: 0,
        pendientes: 0,
      });
    }
    const item = actCourseMap.get(key);
    item.completadas += Number(e.actividades_completadas || 0);
    item.pendientes += Number(e.actividades_pendientes || 0);
  }

  // Gráfica 5: Cumplimiento de fechas / plazos
  const deadlineBuckets = {
    aprobadoATiempo: 0,
    enPlazo: 0,
    proximoAVencer: 0,
    vencido: 0,
  };
  for (const e of enrollments) {
    if (e.estado === 'Aprobado') {
      deadlineBuckets.aprobadoATiempo += 1;
    } else if (e.dias_restantes < 0) {
      deadlineBuckets.vencido += 1;
    } else if (e.dias_restantes <= 10) {
      deadlineBuckets.proximoAVencer += 1;
    } else {
      deadlineBuckets.enPlazo += 1;
    }
  }
  const cumplimientoDeFechas = [
    { estadoPlazo: 'Aprobado a tiempo', cantidad: deadlineBuckets.aprobadoATiempo, color: '#15803D' },
    { estadoPlazo: 'En plazo (>10 días)', cantidad: deadlineBuckets.enPlazo, color: '#0F265C' },
    { estadoPlazo: 'Próximo a vencer (1–10d)', cantidad: deadlineBuckets.proximoAVencer, color: '#B45309' },
    { estadoPlazo: 'Plazo vencido', cantidad: deadlineBuckets.vencido, color: '#B91C1C' },
  ];

  // Gráfica 6: Seguimientos por tutor
  const tutorMap = new Map();
  for (const e of enrollments) {
    for (const f of e.followups) {
      const key = f.id_tutor;
      if (!tutorMap.has(key)) {
        tutorMap.set(key, {
          id_tutor: key,
          tutor: f.tutor_nombre || 'Tutor asignado',
          total: 0,
          efectivos: 0,
          compromisos: 0,
          sinRespuesta: 0,
          regularizados: 0,
          escalados: 0,
        });
      }
      const t = tutorMap.get(key);
      t.total += 1;
      if (f.resultado === 'Contactado efectivo') t.efectivos += 1;
      else if (f.resultado === 'Compromiso adquirido') t.compromisos += 1;
      else if (f.resultado === 'Sin respuesta') t.sinRespuesta += 1;
      else if (f.resultado === 'Caso regularizado') t.regularizados += 1;
      else if (f.resultado === 'Escalado a Coordinación') t.escalados += 1;
    }
  }

  return {
    kpis: {
      totalPostulantes,
      cursosActivos,
      postulantesAprobados,
      postulantesEnRiesgo,
      porcentajeCumplimiento,
      actividadesPendientes,
      seguimientosRealizados,
      seguimientosSinRespuesta,
    },
    charts: {
      distribucionPorPrograma: [...progMap.values()],
      estadoDeAvance: progressRanges,
      clasificacionPorRiesgo,
      actividadesPendientesVsCompletadas: [...actCourseMap.values()],
      cumplimientoDeFechas,
      seguimientosPorTutor: [...tutorMap.values()].sort((a, b) => b.total - a.total),
    },
  };
}

async function buildUnifiedTimeline(enrollments, limit = 150) {
  if (enrollments.length === 0) return [];

  const studentIds = [...new Set(enrollments.map((e) => e.id_postulante))];
  const auditRes = await query(
    `SELECT *
       FROM bitacora_auditoria
      WHERE id_postulante_afectado = ANY($1::uuid[])
      ORDER BY fecha_hora DESC
      LIMIT $2`,
    [studentIds, limit]
  );

  const events = [];

  for (const enr of enrollments) {
    events.push({
      id: `enr-${enr.id_inscripcion}`,
      fecha_hora: enr.creado_en,
      categoria: 'INSCRIPCION',
      titulo: `Inscripción en ${enr.curso_nombre}`,
      detalle: `${enr.postulante_nombre} inscrito en ${enr.programa_nombre} (${enr.convocatoria_codigo}). Límite: ${enr.fecha_limite}.`,
      actor: enr.postulante_nombre,
      rol_actor: 'Postulante',
      postulante_nombre: enr.postulante_nombre,
      id_inscripcion: enr.id_inscripcion,
      estado: enr.estado,
    });

    for (const ev of enr.evidences) {
      const act = enr.activities.find((a) => a.id_actividad === ev.id_actividad);
      events.push({
        id: `ev-upload-${ev.id_evidencia}`,
        fecha_hora: ev.cargado_en,
        categoria: 'EVIDENCIA',
        titulo: `Carga de evidencia v${ev.version}: ${act?.titulo || ev.nombre_archivo}`,
        detalle: `Archivo "${ev.nombre_archivo}" (${ev.estado}).${ev.observaciones_postulante ? ` Nota: ${ev.observaciones_postulante}` : ''}`,
        actor: enr.postulante_nombre,
        rol_actor: 'Postulante',
        postulante_nombre: enr.postulante_nombre,
        id_inscripcion: enr.id_inscripcion,
        estado: ev.estado,
      });

      if (ev.revisado_en) {
        events.push({
          id: `ev-review-${ev.id_evidencia}`,
          fecha_hora: ev.revisado_en,
          categoria: 'REVISION',
          titulo: `Revisión académica (${ev.estado}): ${act?.titulo || ev.nombre_archivo}`,
          detalle: ev.observaciones_revisor || `Evidencia marcada como ${ev.estado}.`,
          actor: ev.revisor_nombre || 'Revisor UIDE',
          rol_actor: 'Revisor',
          postulante_nombre: enr.postulante_nombre,
          id_inscripcion: enr.id_inscripcion,
          estado: ev.estado,
        });
      }
    }

    for (const f of enr.followups) {
      const isoTs = `${String(f.fecha_contacto).slice(0, 10)}T${String(f.hora_contacto).slice(0, 8)}Z`;
      events.push({
        id: `fup-${f.id_seguimiento}`,
        fecha_hora: f.creado_en || isoTs,
        categoria: 'SEGUIMIENTO',
        titulo: `${f.numero_seguimiento} — ${f.tipo_contacto} (${f.resultado})`,
        detalle: `${f.accion_realizada}. Estado caso: ${f.estado_caso}.${f.compromisos ? ` Compromisos: ${f.compromisos}` : ''}`,
        actor: f.tutor_nombre,
        rol_actor: 'Tutor',
        postulante_nombre: enr.postulante_nombre,
        id_inscripcion: enr.id_inscripcion,
        estado: f.estado_caso,
        codigo: f.numero_seguimiento,
      });
    }

    for (const n of enr.notifications) {
      events.push({
        id: `notif-${n.id_notificacion}`,
        fecha_hora: n.enviado_en,
        categoria: 'NOTIFICACION',
        titulo: `${n.tipo_evento}: ${n.asunto}`,
        detalle: `Canal: ${n.canal} | Estado SES: ${n.estado_envio_ses}${n.dias_anticipacion ? ` | Anticipación: ${n.dias_anticipacion}d` : ''}.`,
        actor: 'Sistema de Alertas UIDE',
        rol_actor: 'Sistema',
        postulante_nombre: enr.postulante_nombre,
        id_inscripcion: enr.id_inscripcion,
        estado: n.estado_envio_ses,
      });
    }
  }

  for (const a of auditRes.rows) {
    events.push({
      id: `audit-${a.id_auditoria}`,
      fecha_hora: a.fecha_hora,
      categoria: 'AUDITORIA',
      titulo: a.accion,
      detalle: a.detalle,
      actor: a.nombre_actor,
      rol_actor: a.rol_actor,
      postulante_nombre: null,
      id_inscripcion: null,
      estado: a.entidad,
    });
  }

  events.sort((a, b) => Date.parse(String(b.fecha_hora)) - Date.parse(String(a.fecha_hora)));
  return events.slice(0, limit);
}

export const handler = async (event) => {
  const method = getMethod(event);
  const path = getPath(event);

  if (method === 'OPTIONS') {
    return jsonResponse(204, {});
  }

  try {
    const { user, renewedToken } = await authenticateRequest(event);
    const qs = getQuery(event);

    // ==================================================================
    // 1. DASHBOARD EJECUTIVO (8 KPIs ENTEROS + 6 GRÁFICAS FILTRADAS POR ROL)
    // ==================================================================
    if (method === 'GET' && path === '/api/dashboard') {
      const { riskConfig, enrollments, globalActiveCourses } = await loadScopedDataset(user, {
        programId: qs.programId,
        cohortId: qs.cohortId,
        courseId: qs.courseId,
        tutorId: qs.tutorId,
      });

      const { kpis, charts } = buildKpisAndCharts(user, enrollments, globalActiveCourses);

      const priorityAlerts = enrollments
        .filter((e) => e.riesgo_nivel === 'Alto' || e.riesgo_nivel === 'Medio')
        .sort((a, b) => {
          const rank = { Alto: 0, Medio: 1, Bajo: 2 };
          if (rank[a.riesgo_nivel] !== rank[b.riesgo_nivel]) {
            return rank[a.riesgo_nivel] - rank[b.riesgo_nivel];
          }
          return a.dias_restantes - b.dias_restantes;
        })
        .slice(0, 10)
        .map((e) => ({
          id_inscripcion: e.id_inscripcion,
          postulante_nombre: e.postulante_nombre,
          postulante_correo: e.postulante_correo,
          programa_nombre: e.programa_nombre,
          curso_nombre: e.curso_nombre,
          tutor_nombre: e.tutor_nombre || 'Sin asignar',
          avance_ponderado_pct: e.avance_ponderado_pct,
          dias_restantes: e.dias_restantes,
          riesgo_nivel: e.riesgo_nivel,
          riesgo_motivos: e.riesgo_motivos,
        }));

      return jsonResponse(
        200,
        {
          role: user.rol_codigo,
          generatedAt: new Date().toISOString(),
          kpis,
          charts,
          priorityAlerts,
          riskConfig,
        },
        renewedToken
      );
    }

    // ==================================================================
    // 2. LÍNEA DE TIEMPO CRONOLÓGICA UNIFICADA (/api/traceability[/{enrollmentId}])
    // ==================================================================
    const traceParamMatch = path.match(/^\/api\/traceability\/([^/]+)$/);
    if (method === 'GET' && (path === '/api/traceability' || traceParamMatch)) {
      const enrollmentId = traceParamMatch ? traceParamMatch[1] : qs.enrollmentId;
      const limit = Math.min(300, Math.max(10, Number(qs.limit || 150)));
      const { enrollments } = await loadScopedDataset(user, {
        enrollmentId,
        programId: qs.programId,
      });

      const timeline = await buildUnifiedTimeline(enrollments, limit);
      return jsonResponse(
        200,
        {
          total: timeline.length,
          timeline,
        },
        renewedToken
      );
    }

    // ==================================================================
    // 3. REPORTE 1: REPORTE INDIVIDUAL DEL POSTULANTE (PDF)
    // ==================================================================
    const indivMatch = path.match(/^\/api\/reports\/individual\/([^/]+)$/);
    if (method === 'GET' && indivMatch) {
      const enrollmentId = assertUuid(indivMatch[1], 'enrollmentId');
      const { enrollments, riskConfig } = await loadScopedDataset(user, { enrollmentId });
      if (enrollments.length === 0) {
        throw new HttpError(404, 'Expediente no encontrado o sin permisos de acceso.');
      }

      const enr = enrollments[0];
      const timeline = await buildUnifiedTimeline([enr], 200);

      const activityMatrix = enr.activities.map((act) => {
        const ev = enr.evidences.find((item) => item.id_actividad === act.id_actividad) || null;
        return {
          id_actividad: act.id_actividad,
          orden: act.orden,
          titulo: act.titulo,
          tipo: act.tipo,
          ponderacion_pct: Number(act.ponderacion_pct),
          fecha_limite: String(act.fecha_limite).slice(0, 10),
          obligatoria: Boolean(act.obligatoria),
          estado_evidencia: ev ? ev.estado : 'No cargada',
          nombre_archivo: ev?.nombre_archivo || null,
          version: ev?.version || 0,
          cargado_en: ev?.cargado_en || null,
          revisado_en: ev?.revisado_en || null,
          revisor_nombre: ev?.revisor_nombre || null,
          observaciones_postulante: ev?.observaciones_postulante || '',
          observaciones_revisor: ev?.observaciones_revisor || '',
        };
      });

      await recordAudit(null, {
        idActor: user.id_usuario,
        nombreActor: user.nombre_completo,
        rolActor: user.rol_nombre,
        idPostulanteAfectado: enr.id_postulante,
        accion: 'GENERAR_REPORTE_INDIVIDUAL',
        entidad: 'reporte',
        entidadId: enrollmentId,
        detalle: `Reporte individual generado para ${enr.postulante_nombre} (${enr.curso_nombre}).`,
      });

      return jsonResponse(
        200,
        {
          reportType: 'REPORTE_INDIVIDUAL',
          generatedAt: new Date().toISOString(),
          generatedBy: {
            nombre: user.nombre_completo,
            rol: user.rol_nombre,
          },
          postulante: {
            id_usuario: enr.id_postulante,
            nombre_completo: enr.postulante_nombre,
            correo: enr.postulante_correo,
            sede: enr.postulante_sede,
            documento_identidad: enr.documento_identidad || 'No registrado',
            telefono: enr.telefono || 'No registrado',
            ciudad: enr.ciudad || enr.postulante_sede,
            titulo_pregrado: enr.titulo_pregrado || 'No registrado',
            perfil_completo: Boolean(enr.perfil_completo),
            documentos_personales: {
              documento_identidad: Boolean(enr.s3_key_documento_identidad),
              titulo_pregrado: Boolean(enr.s3_key_titulo_pregrado),
              hoja_vida: Boolean(enr.s3_key_hoja_vida),
            },
          },
          expediente: {
            id_inscripcion: enr.id_inscripcion,
            programa_codigo: enr.programa_codigo,
            programa_nombre: enr.programa_nombre,
            facultad: enr.facultad,
            convocatoria_codigo: enr.convocatoria_codigo,
            convocatoria_nombre: enr.convocatoria_nombre,
            curso_codigo: enr.curso_codigo,
            curso_nombre: enr.curso_nombre,
            tutor_nombre: enr.tutor_nombre || 'Sin asignar',
            tutor_correo: enr.tutor_correo || '',
            fecha_inscripcion: enr.fecha_inscripcion,
            fecha_limite: enr.fecha_limite,
            dias_restantes: enr.dias_restantes,
            dias_inactividad: enr.dias_inactividad,
            estado: enr.estado,
            porcentaje_minimo_aprobacion: Number(enr.porcentaje_minimo_aprobacion),
            requisitos_aprobacion: enr.requisitos_aprobacion,
            avance_ponderado_pct: enr.avance_ponderado_pct,
            actividades_completadas: enr.actividades_completadas,
            actividades_pendientes: enr.actividades_pendientes,
            total_actividades: enr.total_actividades,
            riesgo_nivel: enr.riesgo_nivel,
            riesgo_motivos: enr.riesgo_motivos,
          },
          actividades: activityMatrix,
          seguimientos: enr.followups,
          notificaciones: enr.notifications,
          lineaTiempo: timeline,
          riskConfig,
        },
        renewedToken
      );
    }

    // ==================================================================
    // 4. REPORTE 2: MATRIZ CONSOLIDADA POR PROGRAMA/COHORTE (PDF / EXCEL)
    // ==================================================================
    if (method === 'GET' && path === '/api/reports/consolidated') {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
      const { enrollments, globalActiveCourses } = await loadScopedDataset(user, {
        programId: qs.programId,
        cohortId: qs.cohortId,
        courseId: qs.courseId,
        tutorId: qs.tutorId,
        risk: qs.risk,
        status: qs.status,
      });

      const { kpis } = buildKpisAndCharts(user, enrollments, globalActiveCourses);

      const rows = enrollments.map((e) => ({
        id_inscripcion: e.id_inscripcion,
        postulante_nombre: e.postulante_nombre,
        postulante_correo: e.postulante_correo,
        documento_identidad: e.documento_identidad || '',
        sede: e.postulante_sede,
        programa_codigo: e.programa_codigo,
        programa_nombre: e.programa_nombre,
        convocatoria_codigo: e.convocatoria_codigo,
        curso_codigo: e.curso_codigo,
        curso_nombre: e.curso_nombre,
        tutor_nombre: e.tutor_nombre || 'Sin asignar',
        fecha_inscripcion: e.fecha_inscripcion,
        fecha_limite: e.fecha_limite,
        dias_restantes: e.dias_restantes,
        dias_inactividad: e.dias_inactividad,
        actividades_completadas: e.actividades_completadas,
        actividades_pendientes: e.actividades_pendientes,
        total_actividades: e.total_actividades,
        avance_ponderado_pct: e.avance_ponderado_pct,
        porcentaje_minimo_aprobacion: Number(e.porcentaje_minimo_aprobacion),
        estado: e.estado,
        riesgo_nivel: e.riesgo_nivel,
        riesgo_motivos: e.riesgo_motivos.join(' | '),
        seguimientos_total: e.seguimientos_total,
        seguimientos_sin_respuesta: e.seguimientos_sin_respuesta,
        ultimo_seguimiento_codigo: e.ultimo_seguimiento?.numero_seguimiento || 'N/A',
        ultimo_seguimiento_fecha: e.ultimo_seguimiento
          ? String(e.ultimo_seguimiento.fecha_contacto).slice(0, 10)
          : '',
        ultimo_seguimiento_resultado: e.ultimo_seguimiento?.resultado || '',
      }));

      await recordAudit(null, {
        idActor: user.id_usuario,
        nombreActor: user.nombre_completo,
        rolActor: user.rol_nombre,
        accion: 'GENERAR_REPORTE_CONSOLIDADO',
        entidad: 'reporte',
        entidadId: qs.programId || 'todos',
        detalle: `Matriz consolidada generada con ${rows.length} registros.`,
      });

      return jsonResponse(
        200,
        {
          reportType: 'MATRIZ_CONSOLIDADA',
          generatedAt: new Date().toISOString(),
          generatedBy: {
            nombre: user.nombre_completo,
            rol: user.rol_nombre,
          },
          kpis,
          totalRows: rows.length,
          rows,
        },
        renewedToken
      );
    }

    // ==================================================================
    // 5. REPORTE 3: INFORME DE TRAZABILIDAD Y AUDITORÍA (PDF / EXCEL)
    // ==================================================================
    if (method === 'GET' && path === '/api/reports/traceability') {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
      const { enrollments } = await loadScopedDataset(user, {
        enrollmentId: qs.enrollmentId,
        programId: qs.programId,
        courseId: qs.courseId,
        tutorId: qs.tutorId,
      });

      const timeline = await buildUnifiedTimeline(enrollments, 300);

      const followups = enrollments.flatMap((e) =>
        e.followups.map((f) => ({
          numero_seguimiento: f.numero_seguimiento,
          fecha_contacto: String(f.fecha_contacto).slice(0, 10),
          hora_contacto: String(f.hora_contacto).slice(0, 5),
          postulante_nombre: e.postulante_nombre,
          programa_nombre: e.programa_nombre,
          curso_nombre: e.curso_nombre,
          tutor_nombre: f.tutor_nombre,
          tipo_contacto: f.tipo_contacto,
          accion_realizada: f.accion_realizada,
          resultado: f.resultado,
          compromisos: f.compromisos,
          observaciones: f.observaciones,
          proxima_accion: f.proxima_accion,
          estado_caso: f.estado_caso,
        }))
      );

      const notifications = enrollments.flatMap((e) =>
        e.notifications.map((n) => ({
          enviado_en: n.enviado_en,
          postulante_nombre: e.postulante_nombre,
          postulante_correo: e.postulante_correo,
          curso_nombre: e.curso_nombre,
          tipo_evento: n.tipo_evento,
          dias_anticipacion: n.dias_anticipacion,
          asunto: n.asunto,
          canal: n.canal,
          estado_envio_ses: n.estado_envio_ses,
          leida: n.leida,
        }))
      );

      await recordAudit(null, {
        idActor: user.id_usuario,
        nombreActor: user.nombre_completo,
        rolActor: user.rol_nombre,
        accion: 'GENERAR_REPORTE_TRAZABILIDAD',
        entidad: 'reporte',
        entidadId: qs.enrollmentId || qs.programId || 'global',
        detalle: `Informe de trazabilidad generado (${timeline.length} eventos, ${followups.length} seguimientos, ${notifications.length} notificaciones).`,
      });

      return jsonResponse(
        200,
        {
          reportType: 'INFORME_TRAZABILIDAD',
          generatedAt: new Date().toISOString(),
          generatedBy: {
            nombre: user.nombre_completo,
            rol: user.rol_nombre,
          },
          summary: {
            totalEventos: timeline.length,
            totalSeguimientos: followups.length,
            totalNotificaciones: notifications.length,
            totalExpedientes: enrollments.length,
          },
          timeline,
          followups,
          notifications,
        },
        renewedToken
      );
    }

    // ==================================================================
    // 6. BITÁCORA DE AUDITORÍA GLOBAL (/api/audit-logs) — ADMIN Y COORDINADOR
    // ==================================================================
    if (method === 'GET' && path === '/api/audit-logs') {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const conditions = [];
      const params = [];

      if (qs.entity) {
        params.push(cleanText(qs.entity, 60));
        conditions.push(`b.entidad = $${params.length}`);
      }
      if (qs.action) {
        params.push(cleanText(qs.action, 80).toUpperCase());
        conditions.push(`b.accion = $${params.length}`);
      }
      if (qs.postulanteId) {
        params.push(assertUuid(qs.postulanteId, 'postulanteId'));
        conditions.push(`b.id_postulante_afectado = $${params.length}`);
      }

      const limit = Math.min(300, Math.max(10, Number(qs.limit || 120)));
      params.push(limit);

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT b.*,
                p.nombre_completo AS postulante_afectado_nombre
           FROM bitacora_auditoria b
           LEFT JOIN usuario p ON p.id_usuario = b.id_postulante_afectado
           ${whereSql}
          ORDER BY b.fecha_hora DESC
          LIMIT $${params.length}`,
        params
      );

      return jsonResponse(200, { logs: res.rows }, renewedToken);
    }

    throw new HttpError(404, `Ruta no encontrada: ${method} ${path}`);
  } catch (err) {
    return handleError(err);
  }
};
