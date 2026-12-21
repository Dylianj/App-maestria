import pg from 'pg';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const { Pool } = pg;

// Singleton pg.Pool inicializado fuera del handler para reutilización en invocaciones calientes.
// Amazon RDS PostgreSQL 16 exige SSL por defecto (rds.force_ssl = 1).
let pool = null;

export function getPool() {
  if (!pool) {
    pool = new Pool({
      host: process.env.RDS_HOST,
      port: Number(process.env.RDS_PORT || 5432),
      database: process.env.RDS_DB_NAME || 'maestrias_uide',
      user: process.env.RDS_USER,
      password: process.env.RDS_PASSWORD,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 8000,
    });

    pool.on('error', (err) => {
      console.error('Error inesperado en cliente inactivo del pool PostgreSQL:', err.message);
    });
  }
  return pool;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}

export async function withTransaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Registra una entrada inmutable en bitacora_auditoria (solo inserción).
 */
export async function recordAudit(executor, entry) {
  const runner = executor && typeof executor.query === 'function' ? executor : getPool();
  await runner.query(
    `INSERT INTO bitacora_auditoria (
      id_actor, nombre_actor, rol_actor, id_postulante_afectado,
      accion, entidad, entidad_id, detalle, metadata_json
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
    [
      entry.idActor || null,
      String(entry.nombreActor || 'Sistema UIDE').slice(0, 150),
      String(entry.rolActor || 'Sistema').slice(0, 60),
      entry.idPostulanteAfectado || null,
      String(entry.accion || 'ACCION').slice(0, 80),
      String(entry.entidad || 'sistema').slice(0, 60),
      String(entry.entidadId || '').slice(0, 128),
      String(entry.detalle || '').slice(0, 2000),
      JSON.stringify(entry.metadata || {}),
    ]
  );
}

// Cliente SES singleton inicializado fuera del handler
const sesClient = new SESClient({ region: process.env.AWS_REGION || 'us-east-1' });

/**
 * Registra la notificación en BD (con deduplicación garantizada) y envía correo
 * vía Amazon SES de forma estrictamente NO BLOQUEANTE.
 * Si SES está desactivado o falla (ej. Sandbox), guarda 'Registrado_Sin_SES' o 'Fallido'
 * sin interrumpir jamás la operación principal.
 */
export async function sendAndLogNotification(executor, payload) {
  const runner = executor && typeof executor.query === 'function' ? executor : getPool();
  const sesEnabled = String(process.env.SES_ENABLED || 'false').toLowerCase() === 'true';
  const fromEmail = process.env.SES_FROM_EMAIL || '';

  const diasAnticipacion = Number(payload.diasAnticipacion || 0);
  const canal = payload.canal || 'SES_Y_BANDEJA';

  // 1. Insertar primero con ON CONFLICT DO NOTHING para prevenir alertas duplicadas
  const insertRes = await runner.query(
    `INSERT INTO notificacion_alerta (
      id_destinatario, id_inscripcion, id_actividad,
      tipo_evento, dias_anticipacion, asunto, cuerpo,
      canal, estado_envio_ses, leida
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Registrado_Sin_SES', FALSE)
    ON CONFLICT DO NOTHING
    RETURNING id_notificacion`,
    [
      payload.idDestinatario,
      payload.idInscripcion || null,
      payload.idActividad || null,
      payload.tipoEvento,
      diasAnticipacion,
      String(payload.asunto || '').slice(0, 220),
      String(payload.cuerpo || '').slice(0, 4000),
      canal,
    ]
  );

  // Si ya existía el evento/alerta duplicada, no reenviar correo
  if (insertRes.rowCount === 0) {
    return { inserted: false, estadoEnvioSes: 'Duplicado_Omitido', idNotificacion: null };
  }

  const idNotificacion = insertRes.rows[0].id_notificacion;
  let estadoEnvioSes = 'Registrado_Sin_SES';
  let sesMessageId = null;

  // 2. Envío SES no bloqueante dentro de try/catch
  if (sesEnabled && canal === 'SES_Y_BANDEJA' && fromEmail && payload.correoDestinatario) {
    try {
      const cmd = new SendEmailCommand({
        Source: fromEmail,
        Destination: { ToAddresses: [payload.correoDestinatario] },
        Message: {
          Subject: { Charset: 'UTF-8', Data: String(payload.asunto || '').slice(0, 220) },
          Body: {
            Text: { Charset: 'UTF-8', Data: String(payload.cuerpo || '') },
          },
        },
      });
      const res = await sesClient.send(cmd);
      estadoEnvioSes = 'Enviado';
      sesMessageId = res?.MessageId || null;
    } catch (sesErr) {
      console.warn(
        `[SES no bloqueante] No se pudo enviar correo a ${payload.correoDestinatario}:`,
        sesErr instanceof Error ? sesErr.message : String(sesErr)
      );
      estadoEnvioSes = 'Fallido';
    }

    await runner.query(
      `UPDATE notificacion_alerta
          SET estado_envio_ses = $1,
              ses_message_id = $2
        WHERE id_notificacion = $3`,
      [estadoEnvioSes, sesMessageId, idNotificacion]
    );
  }

  return { inserted: true, estadoEnvioSes, sesMessageId, idNotificacion };
}
