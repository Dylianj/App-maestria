import {
  query,
  withTransaction,
  recordAudit,
  sendAndLogNotification,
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
  parseBody,
  jsonResponse,
  handleError,
  assertUuid,
  assertIsoDate,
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

const VALID_CONTACT_TYPES = [
  'Llamada telefónica',
  'Correo electrónico',
  'WhatsApp',
  'Videoconferencia',
  'Reunión presencial',
];

const VALID_RESULTS = [
  'Contactado efectivo',
  'Compromiso adquirido',
  'Sin respuesta',
  'Caso regularizado',
  'Escalado a Coordinación',
];

const VALID_CASE_STATUSES = [
  'Abierto',
  'En monitoreo',
  'En riesgo',
  'Cerrado — Aprobado',
  'Cerrado — Desistimiento',
];

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

async function loadRiskConfig(executor) {
  const res = await executor.query(`SELECT * FROM config_riesgo WHERE id_config = 1`);
  return res.rows[0] || DEFAULT_RISK_CONFIG;
}

async function loadEnrichedEnrollments(user, filters = {}) {
  const conditions = [];
  const params = [];

  if (user.rol_codigo === 'POSTULANTE') {
    params.push(user.id_usuario);
    conditions.push(`i.id_postulante = $${params.length}`);
  } else if (user.rol_codigo === 'TUTOR') {
    params.push(user.id_usuario);
    conditions.push(`i.id_tutor = $${params.length}`);
  }

  if (filters.enrollmentId) {
    params.push(assertUuid(filters.enrollmentId, 'id'));
    conditions.push(`i.id_inscripcion = $${params.length}`);
  }
  if (filters.programId) {
    params.push(assertUuid(filters.programId, 'programId'));
    conditions.push(`p.id_programa = $${params.length}`);
  }
  if (filters.courseId) {
    params.push(assertUuid(filters.courseId, 'courseId'));
    conditions.push(`i.id_curso = $${params.length}`);
  }
  if (filters.tutorId && ['ADMIN', 'COORDINADOR'].includes(user.rol_codigo)) {
    params.push(assertUuid(filters.tutorId, 'tutorId'));
    conditions.push(`i.id_tutor = $${params.length}`);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [riskCfg, enrRes] = await Promise.all([
    loadRiskConfig({ query }),
    query(
      `SELECT i.id_inscripcion, i.id_postulante, i.id_curso, i.id_tutor,
              i.fecha_inscripcion, COALESCE(i.fecha_limite_override, cp.fecha_limite) AS fecha_limite,
              i.estado, i.ultima_actividad_en, i.creado_en,
              u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo, u.sede AS postulante_sede,
              pp.documento_identidad, pp.telefono, pp.ciudad, pp.titulo_pregrado,
              pp.s3_key_documento_identidad, pp.s3_key_titulo_pregrado, pp.s3_key_hoja_vida,
              pp.perfil_completo,
              t.nombre_completo AS tutor_nombre, t.correo AS tutor_correo,
              cp.codigo AS curso_codigo, cp.nombre AS curso_nombre, cp.plazo_maximo_dias,
              c.id_convocatoria, c.codigo AS convocatoria_codigo, c.nombre AS convocatoria_nombre,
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
        ORDER BY i.creado_en DESC`,
      params
    ),
  ]);

  if (enrRes.rowCount === 0) {
    return { items: [], riskConfig: riskCfg };
  }

  const enrollmentIds = enrRes.rows.map((r) => r.id_inscripcion);
  const courseIds = [...new Set(enrRes.rows.map((r) => r.id_curso))];

  const [actsRes, evsRes, fupsRes] = await Promise.all([
    query(
      `SELECT * FROM actividad WHERE id_curso = ANY($1::uuid[]) ORDER BY orden ASC, fecha_limite ASC`,
      [courseIds]
    ),
    query(
      `SELECT e.*, rev.nombre_completo AS revisor_nombre
         FROM evidencia e
         LEFT JOIN usuario rev ON rev.id_usuario = e.revisado_por
        WHERE e.id_inscripcion = ANY($1::uuid[])`,
      [enrollmentIds]
    ),
    query(
      `SELECT s.*, t.nombre_completo AS tutor_nombre,
              ba.metadata_json->>'adjunto_s3_key' AS adjunto_s3_key,
              ba.metadata_json->>'adjunto_nombre' AS adjunto_nombre
         FROM seguimiento s
         JOIN usuario t ON t.id_usuario = s.id_tutor
         LEFT JOIN LATERAL (
           SELECT metadata_json
             FROM bitacora_auditoria
            WHERE entidad = 'seguimiento'
              AND entidad_id = s.id_seguimiento::text
            ORDER BY id_auditoria DESC
            LIMIT 1
         ) ba ON TRUE
        WHERE s.id_inscripcion = ANY($1::uuid[])
        ORDER BY s.fecha_contacto DESC, s.hora_contacto DESC, s.creado_en DESC`,
      [enrollmentIds]
    ),
  ]);

  const actsByCourse = new Map();
  for (const act of actsRes.rows) {
    if (!actsByCourse.has(act.id_curso)) actsByCourse.set(act.id_curso, []);
    actsByCourse.get(act.id_curso).push(act);
  }

  const evsByEnrollment = new Map();
  for (const ev of evsRes.rows) {
    if (!evsByEnrollment.has(ev.id_inscripcion)) evsByEnrollment.set(ev.id_inscripcion, []);
    evsByEnrollment.get(ev.id_inscripcion).push(ev);
  }

  const fupsByEnrollment = new Map();
  for (const f of fupsRes.rows) {
    if (!fupsByEnrollment.has(f.id_inscripcion)) fupsByEnrollment.set(f.id_inscripcion, []);
    fupsByEnrollment.get(f.id_inscripcion).push(f);
  }

  let items = enrRes.rows.map((row) => {
    const activities = actsByCourse.get(row.id_curso) || [];
    const evidences = evsByEnrollment.get(row.id_inscripcion) || [];
    const followups = fupsByEnrollment.get(row.id_inscripcion) || [];

    const progress = computeWeightedProgress(
      activities,
      evidences,
      Number(row.porcentaje_minimo_aprobacion || riskCfg.porcentaje_aprobacion_default || 80)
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
      riskCfg
    );

    const lastFollowup = followups[0] || null;

    return {
      ...row,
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
      seguimientos_sin_respuesta_consecutivos: consecutiveNoResp,
      ultimo_seguimiento: lastFollowup,
      riesgo_nivel: risk.nivel,
      riesgo_motivos: risk.motivos,
      activities,
      evidences,
      followups,
    };
  });

  if (filters.risk && ['Alto', 'Medio', 'Bajo'].includes(filters.risk)) {
    items = items.filter((item) => item.riesgo_nivel === filters.risk);
  }

  return { items, riskConfig: riskCfg };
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
    // 1. SEGUIMIENTO DE INSCRIPCIONES CON RIESGO DETERMINISTA EN TIEMPO REAL
    // ==================================================================
    if (method === 'GET' && path === '/api/tracking/enrollments') {
      const { items, riskConfig } = await loadEnrichedEnrollments(user, {
        programId: qs.programId,
        courseId: qs.courseId,
        tutorId: qs.tutorId,
        risk: qs.risk,
      });

      // Omitir arreglos extensos en el listado resumen si se pide modo compacto
      const enrollments =
        qs.includeDetails === 'true'
          ? items
          : items.map(({ activities, evidences, followups, ...summary }) => summary);

      return jsonResponse(200, { enrollments, riskConfig }, renewedToken);
    }

    const detailMatch = path.match(/^\/api\/tracking\/enrollments\/([^/]+)$/);
    if (method === 'GET' && detailMatch) {
      const enrollmentId = assertUuid(detailMatch[1], 'id');
      const { items, riskConfig } = await loadEnrichedEnrollments(user, { enrollmentId });
      if (items.length === 0) {
        throw new HttpError(404, 'Inscripción no encontrada o sin permisos de acceso.');
      }
      return jsonResponse(200, { enrollment: items[0], riskConfig }, renewedToken);
    }

    // ==================================================================
    // 2. BITÁCORA DE SEGUIMIENTOS TUTORIALES (/api/followups)
    // ==================================================================
    if (method === 'GET' && path === '/api/followups') {
      const conditions = [];
      const params = [];

      if (user.rol_codigo === 'POSTULANTE') {
        params.push(user.id_usuario);
        conditions.push(`i.id_postulante = $${params.length}`);
      } else if (user.rol_codigo === 'TUTOR') {
        params.push(user.id_usuario);
        conditions.push(`i.id_tutor = $${params.length}`);
      }

      if (qs.enrollmentId) {
        params.push(assertUuid(qs.enrollmentId, 'enrollmentId'));
        conditions.push(`s.id_inscripcion = $${params.length}`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT s.*,
                t.nombre_completo AS tutor_nombre, t.correo AS tutor_correo,
                u.id_usuario AS id_postulante, u.nombre_completo AS postulante_nombre,
                u.correo AS postulante_correo,
                cp.nombre AS curso_nombre, p.nombre AS programa_nombre,
                ba.metadata_json->>'adjunto_s3_key' AS adjunto_s3_key,
                ba.metadata_json->>'adjunto_nombre' AS adjunto_nombre
           FROM seguimiento s
           JOIN inscripcion i ON i.id_inscripcion = s.id_inscripcion
           JOIN usuario t ON t.id_usuario = s.id_tutor
           JOIN usuario u ON u.id_usuario = i.id_postulante
           JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
           JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
           JOIN programa_maestria p ON p.id_programa = c.id_programa
           LEFT JOIN LATERAL (
             SELECT metadata_json
               FROM bitacora_auditoria
              WHERE entidad = 'seguimiento'
                AND entidad_id = s.id_seguimiento::text
              ORDER BY id_auditoria DESC
              LIMIT 1
           ) ba ON TRUE
           ${whereSql}
          ORDER BY s.fecha_contacto DESC, s.hora_contacto DESC, s.creado_en DESC`,
        params
      );

      return jsonResponse(200, { followups: res.rows }, renewedToken);
    }

    if (method === 'POST' && path === '/api/followups') {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
      const body = parseBody(event);
      const idInscripcion = assertUuid(body.id_inscripcion, 'id_inscripcion');
      const fechaContacto = assertIsoDate(body.fecha_contacto, 'fecha_contacto');
      const horaContacto = cleanText(body.hora_contacto, 10);
      if (!TIME_REGEX.test(horaContacto)) {
        throw new HttpError(400, 'Formato de hora inválido (esperado HH:MM).');
      }

      const tipoContacto = cleanText(body.tipo_contacto, 30);
      if (!VALID_CONTACT_TYPES.includes(tipoContacto)) {
        throw new HttpError(
          400,
          `Tipo de contacto inválido. Opciones: ${VALID_CONTACT_TYPES.join(', ')}.`
        );
      }

      const resultado = cleanText(body.resultado, 40);
      if (!VALID_RESULTS.includes(resultado)) {
        throw new HttpError(
          400,
          `Resultado inválido. Opciones: ${VALID_RESULTS.join(', ')}.`
        );
      }

      const estadoCaso = cleanText(body.estado_caso, 35);
      if (!VALID_CASE_STATUSES.includes(estadoCaso)) {
        throw new HttpError(
          400,
          `Estado del caso inválido. Opciones: ${VALID_CASE_STATUSES.join(', ')}.`
        );
      }

      const accionRealizada = cleanText(body.accion_realizada, 400);
      const observaciones = cleanText(body.observaciones, 2000);
      if (accionRealizada.length < 3 || observaciones.length < 3) {
        throw new HttpError(
          400,
          'La acción realizada y las observaciones deben tener al menos 3 caracteres.'
        );
      }

      const compromisos = cleanText(body.compromisos, 2000);
      const recomendaciones = cleanText(body.recomendaciones, 2000);
      const respuestaPostulante = cleanText(body.respuesta_postulante, 2000);
      const proximaAccion = cleanText(body.proxima_accion, 500);
      const idEvidenciaAsociada = body.id_evidencia_asociada
        ? assertUuid(body.id_evidencia_asociada, 'id_evidencia_asociada')
        : null;

      // Adjunto opcional subido previamente vía maestrias-evidences-s3-prod
      const adjuntoS3Key = body.adjunto_s3_key ? cleanText(body.adjunto_s3_key, 500) : null;
      const adjuntoNombre = body.adjunto_nombre ? cleanText(body.adjunto_nombre, 200) : null;
      if (adjuntoS3Key && !adjuntoS3Key.startsWith(`evidences/${idInscripcion}/`)) {
        throw new HttpError(
          400,
          'La clave S3 del adjunto no corresponde al expediente de esta inscripción.'
        );
      }

      const created = await withTransaction(async (client) => {
        const enrRes = await client.query(
          `SELECT i.id_inscripcion, i.id_postulante, i.id_tutor, i.estado,
                  u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo,
                  cp.nombre AS curso_nombre
             FROM inscripcion i
             JOIN usuario u ON u.id_usuario = i.id_postulante
             JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
            WHERE i.id_inscripcion = $1`,
          [idInscripcion]
        );
        if (enrRes.rowCount === 0) {
          throw new HttpError(404, 'Inscripción no encontrada.');
        }
        const enr = enrRes.rows[0];
        if (user.rol_codigo === 'TUTOR' && enr.id_tutor !== user.id_usuario) {
          throw new HttpError(
            403,
            'Solo puede registrar seguimientos a los postulantes asignados a su tutoría.'
          );
        }

        if (idEvidenciaAsociada) {
          const evCheck = await client.query(
            `SELECT 1 FROM evidencia WHERE id_evidencia = $1 AND id_inscripcion = $2`,
            [idEvidenciaAsociada, idInscripcion]
          );
          if (evCheck.rowCount === 0) {
            throw new HttpError(400, 'La evidencia asociada no pertenece a esta inscripción.');
          }
        }

        const year = Number(fechaContacto.slice(0, 4)) || new Date().getUTCFullYear();
        const numRes = await client.query(
          `SELECT fn_generar_numero_seguimiento($1) AS numero_seguimiento`,
          [year]
        );
        const numeroSeguimiento = numRes.rows[0].numero_seguimiento;

        const insRes = await client.query(
          `INSERT INTO seguimiento (
            numero_seguimiento, id_inscripcion, id_tutor, id_evidencia_asociada,
            fecha_contacto, hora_contacto, tipo_contacto, accion_realizada,
            resultado, compromisos, observaciones, recomendaciones,
            respuesta_postulante, proxima_accion, estado_caso
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
          ) RETURNING *`,
          [
            numeroSeguimiento,
            idInscripcion,
            user.id_usuario,
            idEvidenciaAsociada,
            fechaContacto,
            horaContacto,
            tipoContacto,
            accionRealizada,
            resultado,
            compromisos,
            observaciones,
            recomendaciones,
            respuestaPostulante,
            proximaAccion,
            estadoCaso,
          ]
        );

        // Si el seguimiento cierra el expediente, sincronizar estado de inscripción
        if (estadoCaso === 'Cerrado — Aprobado' && enr.estado !== 'Aprobado') {
          await client.query(`UPDATE inscripcion SET estado = 'Aprobado' WHERE id_inscripcion = $1`, [
            idInscripcion,
          ]);
        } else if (estadoCaso === 'Cerrado — Desistimiento' && enr.estado !== 'Retirado') {
          await client.query(`UPDATE inscripcion SET estado = 'Retirado' WHERE id_inscripcion = $1`, [
            idInscripcion,
          ]);
        }

        const followup = insRes.rows[0];

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: enr.id_postulante,
          accion: 'REGISTRAR_SEGUIMIENTO',
          entidad: 'seguimiento',
          entidadId: followup.id_seguimiento,
          detalle: `Seguimiento ${numeroSeguimiento} (${tipoContacto} — ${resultado}, caso: ${estadoCaso}) registrado para ${enr.postulante_nombre}.`,
          metadata: {
            numero_seguimiento: numeroSeguimiento,
            tipo_contacto: tipoContacto,
            resultado,
            estado_caso: estadoCaso,
            ...(adjuntoS3Key ? { adjunto_s3_key: adjuntoS3Key, adjunto_nombre: adjuntoNombre } : {}),
          },
        });

        await sendAndLogNotification(client, {
          idDestinatario: enr.id_postulante,
          correoDestinatario: enr.postulante_correo,
          idInscripcion,
          tipoEvento: 'SEGUIMIENTO_REGISTRADO',
          asunto: `Registro de seguimiento académico ${numeroSeguimiento} — ${enr.curso_nombre}`,
          cuerpo: `Estimado/a ${enr.postulante_nombre},\n\nSu tutor ${user.nombre_completo} registró el seguimiento ${numeroSeguimiento} (${tipoContacto}, resultado: ${resultado}).\nAcción: ${accionRealizada}\n${compromisos ? `Compromisos: ${compromisos}\n` : ''}${proximaAccion ? `Próxima acción: ${proximaAccion}\n` : ''}\nDirección de Posgrados — UIDE.`,
        });

        return {
          ...followup,
          tutor_nombre: user.nombre_completo,
          adjunto_s3_key: adjuntoS3Key,
          adjunto_nombre: adjuntoNombre,
        };
      });

      return jsonResponse(201, { followup: created }, renewedToken);
    }

    // ==================================================================
    // 3. PARÁMETROS DEL MOTOR DETERMINISTA DE RIESGO (/api/config/risk)
    // ==================================================================
    if (method === 'GET' && path === '/api/config/risk') {
      const config = await loadRiskConfig({ query });
      return jsonResponse(200, { config }, renewedToken);
    }

    if (method === 'PUT' && path === '/api/config/risk') {
      requireRoles(user, ['ADMIN']);
      const body = parseBody(event);

      const cur = await loadRiskConfig({ query });
      const plazoMax = Number(body.plazo_maximo_dias ?? cur.plazo_maximo_dias);
      const diasInact = Number(
        body.dias_inactividad_riesgo_alto ?? cur.dias_inactividad_riesgo_alto
      );
      const segSinResp = Number(
        body.seguimientos_sin_respuesta_alto ?? cur.seguimientos_sin_respuesta_alto
      );
      const avanceMinMedio = Number(
        body.avance_minimo_riesgo_medio ?? cur.avance_minimo_riesgo_medio
      );
      const proxMedio = Number(
        body.dias_proximidad_riesgo_medio ?? cur.dias_proximidad_riesgo_medio
      );
      const proxAlto = Number(body.dias_proximidad_riesgo_alto ?? cur.dias_proximidad_riesgo_alto);
      const pctAprob = Number(
        body.porcentaje_aprobacion_default ?? cur.porcentaje_aprobacion_default
      );
      const diasAlertasRaw = Array.isArray(body.dias_alertas_vencimiento)
        ? body.dias_alertas_vencimiento
        : cur.dias_alertas_vencimiento;

      const diasAlertas = [...new Set(diasAlertasRaw.map((n) => Number(n)))]
        .filter((n) => Number.isInteger(n) && [1, 3, 5, 10, 15].includes(n))
        .sort((a, b) => b - a);

      if (diasAlertas.length === 0) {
        throw new HttpError(
          400,
          'dias_alertas_vencimiento debe incluir al menos un valor válido entre 15, 10, 5, 3 y 1.'
        );
      }
      if (proxAlto > proxMedio) {
        throw new HttpError(
          400,
          'Los días de proximidad para riesgo Alto no pueden superar los días de riesgo Medio.'
        );
      }

      const updated = await withTransaction(async (client) => {
        const res = await client.query(
          `UPDATE config_riesgo
              SET plazo_maximo_dias = $1,
                  dias_inactividad_riesgo_alto = $2,
                  seguimientos_sin_respuesta_alto = $3,
                  avance_minimo_riesgo_medio = $4,
                  dias_proximidad_riesgo_medio = $5,
                  dias_proximidad_riesgo_alto = $6,
                  porcentaje_aprobacion_default = $7,
                  dias_alertas_vencimiento = $8::smallint[],
                  actualizado_por = $9,
                  actualizado_en = NOW()
            WHERE id_config = 1
            RETURNING *`,
          [
            plazoMax,
            diasInact,
            segSinResp,
            avanceMinMedio,
            proxMedio,
            proxAlto,
            pctAprob,
            diasAlertas,
            user.id_usuario,
          ]
        );

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'ACTUALIZAR_CONFIG_RIESGO',
          entidad: 'config_riesgo',
          entidadId: '1',
          detalle: `Parámetros de riesgo actualizados (inactividad Alto: ${diasInact}d, sin respuesta Alto: ${segSinResp}, avance Medio: ${avanceMinMedio}%, alertas: ${diasAlertas.join(',')}d).`,
          metadata: { plazoMax, diasInact, segSinResp, avanceMinMedio, proxMedio, proxAlto, pctAprob, diasAlertas },
        });

        return res.rows[0];
      });

      return jsonResponse(200, { config: updated }, renewedToken);
    }

    throw new HttpError(404, `Ruta no encontrada: ${method} ${path}`);
  } catch (err) {
    return handleError(err);
  }
};
