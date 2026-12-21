import {
  query,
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
  jsonResponse,
  handleError,
  assertUuid,
} from '/opt/nodejs/src/http.mjs';
import {
  DEFAULT_RISK_CONFIG,
  daysRemaining,
  computeWeightedProgress,
} from '/opt/nodejs/src/risk.mjs';

/**
 * Ejecuta el barrido determinista de alertas de vencimiento (15, 10, 5, 3 y 1 días)
 * tanto para la fecha límite del curso preparatorio como para actividades pendientes.
 * Garantiza cero duplicados gracias al índice único de notificacion_alerta y envío SES no bloqueante.
 */
async function runDeadlineSweep(actor = null) {
  const cfgRes = await query(`SELECT dias_alertas_vencimiento FROM config_riesgo WHERE id_config = 1`);
  const configuredDays = (
    cfgRes.rows[0]?.dias_alertas_vencimiento || DEFAULT_RISK_CONFIG.dias_alertas_vencimiento
  )
    .map(Number)
    .filter((d) => [1, 3, 5, 10, 15].includes(d));

  const alertDaysSet = new Set(configuredDays.length > 0 ? configuredDays : [15, 10, 5, 3, 1]);

  const enrRes = await query(
    `SELECT i.id_inscripcion, i.id_postulante, i.id_curso,
            COALESCE(i.fecha_limite_override, cp.fecha_limite) AS fecha_limite_curso,
            u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo,
            cp.nombre AS curso_nombre, c.porcentaje_minimo_aprobacion,
            p.nombre AS programa_nombre
       FROM inscripcion i
       JOIN usuario u ON u.id_usuario = i.id_postulante AND u.activo = TRUE
       JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
       JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
       JOIN programa_maestria p ON p.id_programa = c.id_programa
      WHERE i.estado = 'En curso'`
  );

  const stats = {
    evaluatedEnrollments: enrRes.rowCount,
    configuredAlertDays: [...alertDaysSet].sort((a, b) => b - a),
    alertsCreated: 0,
    duplicatesSkipped: 0,
    sesSent: 0,
    sesLoggedOnly: 0,
    sesFailed: 0,
    details: [],
  };

  if (enrRes.rowCount === 0) {
    return stats;
  }

  const enrollmentIds = enrRes.rows.map((r) => r.id_inscripcion);
  const courseIds = [...new Set(enrRes.rows.map((r) => r.id_curso))];

  const [actsRes, evsRes] = await Promise.all([
    query(`SELECT * FROM actividad WHERE id_curso = ANY($1::uuid[])`, [courseIds]),
    query(`SELECT id_inscripcion, id_actividad, estado FROM evidencia WHERE id_inscripcion = ANY($1::uuid[])`, [
      enrollmentIds,
    ]),
  ]);

  const actsByCourse = new Map();
  for (const a of actsRes.rows) {
    if (!actsByCourse.has(a.id_curso)) actsByCourse.set(a.id_curso, []);
    actsByCourse.get(a.id_curso).push(a);
  }

  const evsByEnrollment = new Map();
  for (const e of evsRes.rows) {
    if (!evsByEnrollment.has(e.id_inscripcion)) evsByEnrollment.set(e.id_inscripcion, []);
    evsByEnrollment.get(e.id_inscripcion).push(e);
  }

  const trackOutcome = (res, meta) => {
    if (!res.inserted) {
      stats.duplicatesSkipped += 1;
      return;
    }
    stats.alertsCreated += 1;
    if (res.estadoEnvioSes === 'Enviado') stats.sesSent += 1;
    else if (res.estadoEnvioSes === 'Fallido') stats.sesFailed += 1;
    else stats.sesLoggedOnly += 1;
    stats.details.push({ ...meta, estadoEnvioSes: res.estadoEnvioSes });
  };

  for (const enr of enrRes.rows) {
    const activities = actsByCourse.get(enr.id_curso) || [];
    const evidences = evsByEnrollment.get(enr.id_inscripcion) || [];
    const progress = computeWeightedProgress(
      activities,
      evidences,
      Number(enr.porcentaje_minimo_aprobacion || 80)
    );

    // 1. Alerta de vencimiento a nivel de curso preparatorio (si aún tiene pendientes)
    const courseDaysLeft = daysRemaining(enr.fecha_limite_curso);
    if (progress.pendingActivities > 0 && alertDaysSet.has(courseDaysLeft)) {
      const res = await sendAndLogNotification(null, {
        idDestinatario: enr.id_postulante,
        correoDestinatario: enr.postulante_correo,
        idInscripcion: enr.id_inscripcion,
        idActividad: null,
        tipoEvento: 'ALERTA_VENCIMIENTO',
        diasAnticipacion: courseDaysLeft,
        asunto: `Alerta de vencimiento (${courseDaysLeft} día${courseDaysLeft === 1 ? '' : 's'}) — ${enr.curso_nombre}`,
        cuerpo: `Estimado/a ${enr.postulante_nombre},\n\nLe recordamos que restan ${courseDaysLeft} día${courseDaysLeft === 1 ? '' : 's'} para el cierre del curso preparatorio "${enr.curso_nombre}" (${enr.programa_nombre}, fecha límite ${String(enr.fecha_limite_curso).slice(0, 10)}). Actualmente registra un avance ponderado del ${progress.progressPct}% con ${progress.pendingActivities} actividad(es) pendiente(s).\n\nDirección de Posgrados — UIDE.`,
      });
      trackOutcome(res, {
        scope: 'curso',
        idInscripcion: enr.id_inscripcion,
        postulante: enr.postulante_nombre,
        diasAnticipacion: courseDaysLeft,
      });
    }

    // 2. Alertas de vencimiento por cada actividad pendiente
    for (const act of activities) {
      const ev = evidences.find((item) => item.id_actividad === act.id_actividad);
      if (ev?.estado === 'Aprobada') continue;

      const actDaysLeft = daysRemaining(act.fecha_limite);
      if (!alertDaysSet.has(actDaysLeft)) continue;

      const res = await sendAndLogNotification(null, {
        idDestinatario: enr.id_postulante,
        correoDestinatario: enr.postulante_correo,
        idInscripcion: enr.id_inscripcion,
        idActividad: act.id_actividad,
        tipoEvento: 'ALERTA_VENCIMIENTO',
        diasAnticipacion: actDaysLeft,
        asunto: `Recordatorio (${actDaysLeft} día${actDaysLeft === 1 ? '' : 's'}): ${act.titulo}`,
        cuerpo: `Estimado/a ${enr.postulante_nombre},\n\nLa actividad "${act.titulo}" (${act.tipo}, ponderación ${act.ponderacion_pct}%) del curso "${enr.curso_nombre}" vence en ${actDaysLeft} día${actDaysLeft === 1 ? '' : 's'} (${String(act.fecha_limite).slice(0, 10)}). Por favor cargue su evidencia en la plataforma.\n\nDirección de Posgrados — UIDE.`,
      });
      trackOutcome(res, {
        scope: 'actividad',
        idInscripcion: enr.id_inscripcion,
        idActividad: act.id_actividad,
        postulante: enr.postulante_nombre,
        actividad: act.titulo,
        diasAnticipacion: actDaysLeft,
      });
    }
  }

  await recordAudit(null, {
    idActor: actor?.id_usuario || null,
    nombreActor: actor?.nombre_completo || 'EventBridge Scheduler UIDE',
    rolActor: actor?.rol_nombre || 'Sistema',
    accion: 'BARRIDO_ALERTAS_VENCIMIENTO',
    entidad: 'notificacion_alerta',
    entidadId: new Date().toISOString().slice(0, 10),
    detalle: `Barrido ejecutado (${actor ? 'manual' : 'programado'}): ${stats.evaluatedEnrollments} inscripciones evaluadas, ${stats.alertsCreated} alertas generadas, ${stats.duplicatesSkipped} duplicadas omitidas.`,
    metadata: {
      evaluatedEnrollments: stats.evaluatedEnrollments,
      alertsCreated: stats.alertsCreated,
      duplicatesSkipped: stats.duplicatesSkipped,
      sesSent: stats.sesSent,
      sesLoggedOnly: stats.sesLoggedOnly,
      sesFailed: stats.sesFailed,
    },
  });

  return stats;
}

export const handler = async (event) => {
  // ------------------------------------------------------------------
  // 1. DISPARADOR EVENTBRIDGE (SIN requestContext.http / source === 'aws.events')
  // ------------------------------------------------------------------
  const isScheduledEvent =
    event?.source === 'aws.events' ||
    event?.['detail-type'] === 'Scheduled Event' ||
    (!event?.requestContext?.http && !event?.httpMethod);

  if (isScheduledEvent) {
    try {
      const stats = await runDeadlineSweep(null);
      return { ok: true, trigger: 'eventbridge', ...stats };
    } catch (err) {
      console.error('Error en ejecución programada de alertas de vencimiento:', err);
      throw err;
    }
  }

  // ------------------------------------------------------------------
  // 2. DISPARADOR HTTP API v2.0
  // ------------------------------------------------------------------
  const method = getMethod(event);
  const path = getPath(event);

  if (method === 'OPTIONS') {
    return jsonResponse(204, {});
  }

  try {
    const { user, renewedToken } = await authenticateRequest(event);
    const qs = getQuery(event);

    // Listar notificaciones y bitácora de correos con RBAC estricto a nivel de fila
    if (method === 'GET' && path === '/api/notifications') {
      const conditions = [];
      const params = [];

      if (user.rol_codigo === 'POSTULANTE') {
        params.push(user.id_usuario);
        conditions.push(`n.id_destinatario = $${params.length}`);
      } else if (user.rol_codigo === 'TUTOR') {
        params.push(user.id_usuario);
        conditions.push(
          `(n.id_destinatario = $${params.length} OR i.id_tutor = $${params.length})`
        );
      }

      if (qs.unreadOnly === 'true') {
        conditions.push(`n.leida = FALSE`);
      }
      if (qs.eventType) {
        params.push(String(qs.eventType).trim().toUpperCase());
        conditions.push(`n.tipo_evento = $${params.length}`);
      }

      const limit = Math.min(200, Math.max(1, Number(qs.limit || 100)));
      params.push(limit);

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT n.*,
                dest.nombre_completo AS destinatario_nombre, dest.correo AS destinatario_correo,
                cp.nombre AS curso_nombre,
                a.titulo AS actividad_titulo
           FROM notificacion_alerta n
           JOIN usuario dest ON dest.id_usuario = n.id_destinatario
           LEFT JOIN inscripcion i ON i.id_inscripcion = n.id_inscripcion
           LEFT JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
           LEFT JOIN actividad a ON a.id_actividad = n.id_actividad
           ${whereSql}
          ORDER BY n.enviado_en DESC
          LIMIT $${params.length}`,
        params
      );

      const unreadCount = res.rows.filter(
        (n) => !n.leida && n.id_destinatario === user.id_usuario
      ).length;

      return jsonResponse(
        200,
        {
          notifications: res.rows,
          unreadCount,
        },
        renewedToken
      );
    }

    // Marcar notificación como leída (solo destinatario o Administrador)
    const readMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (method === 'PATCH' && readMatch) {
      const idNotificacion = assertUuid(readMatch[1], 'id');
      const curRes = await query(
        `SELECT id_notificacion, id_destinatario FROM notificacion_alerta WHERE id_notificacion = $1`,
        [idNotificacion]
      );
      if (curRes.rowCount === 0) {
        throw new HttpError(404, 'Notificación no encontrada.');
      }
      if (
        user.rol_codigo !== 'ADMIN' &&
        curRes.rows[0].id_destinatario !== user.id_usuario
      ) {
        throw new HttpError(403, 'Solo puede marcar como leídas sus propias notificaciones.');
      }

      const upd = await query(
        `UPDATE notificacion_alerta
            SET leida = TRUE
          WHERE id_notificacion = $1
          RETURNING *`,
        [idNotificacion]
      );
      return jsonResponse(200, { notification: upd.rows[0] }, renewedToken);
    }

    // Ejecución bajo demanda del barrido de alertas (Administrador y Coordinador)
    if (
      method === 'POST' &&
      (path === '/api/notifications/run-deadline-check' || path === '/api/alerts/run')
    ) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const stats = await runDeadlineSweep(user);
      return jsonResponse(200, { trigger: 'manual', ...stats }, renewedToken);
    }

    throw new HttpError(404, `Ruta no encontrada: ${method} ${path}`);
  } catch (err) {
    return handleError(err);
  }
};
