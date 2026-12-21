import crypto from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  getSignedUrl,
} from '/opt/nodejs/src/s3.mjs';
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
  cleanText,
} from '/opt/nodejs/src/http.mjs';
import { computeWeightedProgress } from '/opt/nodejs/src/risk.mjs';

// Cliente S3 singleton inicializado fuera del handler (única Lambda con permisos S3)
const s3Client = new S3Client({ region: process.env.AWS_REGION || 'us-east-1' });

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB máximo por archivo
const PRESIGN_READ_TTL_SECONDS = 300; // 5 minutos estricto
const PRESIGN_WRITE_TTL_SECONDS = 300;

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/zip',
]);

const PERSONAL_DOC_COLUMNS = {
  documento_identidad: 's3_key_documento_identidad',
  titulo_pregrado: 's3_key_titulo_pregrado',
  hoja_vida: 's3_key_hoja_vida',
};

const VALID_ENROLLMENT_STATUSES = ['En curso', 'Aprobado', 'No aprobado', 'Retirado'];

function getBucketName() {
  const bucket = process.env.EVIDENCES_BUCKET_NAME;
  if (!bucket) {
    throw new HttpError(500, 'EVIDENCES_BUCKET_NAME no está configurado en el servidor.');
  }
  return bucket;
}

function sanitizeFileName(rawName) {
  const base = cleanText(rawName || 'archivo.pdf', 180)
    .replace(/[/\\]+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'documento.pdf';
}

function validateMimeAndMagicBytes(mimeType, buffer) {
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new HttpError(
      400,
      'Tipo de archivo no permitido. Formatos admitidos: PDF, PNG, JPG, WEBP o ZIP.'
    );
  }
  if (!buffer || buffer.length === 0) {
    throw new HttpError(400, 'El archivo cargado está vacío.');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, 'El archivo supera el límite máximo permitido de 5 MB.');
  }

  // Validación básica de firma binaria (magic bytes) para evitar suplantación de MIME
  if (mimeType === 'application/pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new HttpError(400, 'El archivo declarado como PDF no tiene una cabecera PDF válida.');
    }
  } else if (mimeType === 'image/png') {
    if (
      buffer.length < 8 ||
      buffer[0] !== 0x89 ||
      buffer[1] !== 0x50 ||
      buffer[2] !== 0x4e ||
      buffer[3] !== 0x47
    ) {
      throw new HttpError(400, 'El archivo declarado como PNG no tiene una cabecera válida.');
    }
  } else if (mimeType === 'image/jpeg') {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new HttpError(400, 'El archivo declarado como JPEG no tiene una cabecera válida.');
    }
  } else if (mimeType === 'image/webp') {
    const riff = buffer.subarray(0, 4).toString('ascii');
    const webp = buffer.subarray(8, 12).toString('ascii');
    if (buffer.length < 12 || riff !== 'RIFF' || webp !== 'WEBP') {
      throw new HttpError(400, 'El archivo declarado como WEBP no tiene una cabecera válida.');
    }
  } else if (mimeType === 'application/zip') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new HttpError(400, 'El archivo declarado como ZIP no tiene una cabecera válida.');
    }
  }
}

function decodeBase64Payload(rawBase64) {
  if (typeof rawBase64 !== 'string' || rawBase64.trim().length === 0) {
    throw new HttpError(400, 'Debe enviar el contenido del archivo en formato base64.');
  }
  const stripped = rawBase64.includes(',') ? rawBase64.split(',').pop() : rawBase64;
  const cleaned = String(stripped || '').replace(/\s+/g, '');
  // Verificación rápida de tamaño antes de decodificar
  const approxBytes = Math.ceil((cleaned.length * 3) / 4);
  if (approxBytes > MAX_UPLOAD_BYTES + 1024) {
    throw new HttpError(400, 'El archivo supera el límite máximo permitido de 5 MB.');
  }
  return Buffer.from(cleaned, 'base64');
}

async function fetchEnrollmentContext(executor, enrollmentId) {
  const res = await executor.query(
    `SELECT i.*,
            u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo, u.sede AS postulante_sede,
            t.nombre_completo AS tutor_nombre, t.correo AS tutor_correo,
            cp.codigo AS curso_codigo, cp.nombre AS curso_nombre, cp.fecha_limite AS curso_fecha_limite,
            c.id_convocatoria, c.codigo AS convocatoria_codigo, c.nombre AS convocatoria_nombre,
            c.porcentaje_minimo_aprobacion,
            p.id_programa, p.codigo AS programa_codigo, p.nombre AS programa_nombre
       FROM inscripcion i
       JOIN usuario u ON u.id_usuario = i.id_postulante
       LEFT JOIN usuario t ON t.id_usuario = i.id_tutor
       JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
       JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
       JOIN programa_maestria p ON p.id_programa = c.id_programa
      WHERE i.id_inscripcion = $1`,
    [enrollmentId]
  );
  return res.rows[0] || null;
}

function assertEnrollmentReadAccess(user, enrollment) {
  if (user.rol_codigo === 'ADMIN' || user.rol_codigo === 'COORDINADOR') return;
  if (user.rol_codigo === 'POSTULANTE' && enrollment.id_postulante === user.id_usuario) return;
  if (user.rol_codigo === 'TUTOR' && enrollment.id_tutor === user.id_usuario) return;
  throw new HttpError(403, 'No cuenta con permisos para acceder a este expediente.');
}

async function createPresignedDownload(s3Key, fileName = null) {
  const bucket = getBucketName();
  const cmd = new GetObjectCommand({
    Bucket: bucket,
    Key: s3Key,
    ...(fileName
      ? { ResponseContentDisposition: `inline; filename="${sanitizeFileName(fileName)}"` }
      : {}),
  });
  const url = await getSignedUrl(s3Client, cmd, { expiresIn: PRESIGN_READ_TTL_SECONDS });
  return {
    downloadUrl: url,
    expiresInSeconds: PRESIGN_READ_TTL_SECONDS,
    s3_key: s3Key,
  };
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
    // 1. INSCRIPCIONES (/api/enrollments) — RBAC ESTRICTO A NIVEL DE FILA
    // ==================================================================
    if (method === 'GET' && path === '/api/enrollments') {
      const conditions = [];
      const params = [];

      if (user.rol_codigo === 'POSTULANTE') {
        params.push(user.id_usuario);
        conditions.push(`i.id_postulante = $${params.length}`);
      } else if (user.rol_codigo === 'TUTOR') {
        params.push(user.id_usuario);
        conditions.push(`i.id_tutor = $${params.length}`);
      }

      if (qs.courseId) {
        params.push(assertUuid(qs.courseId, 'courseId'));
        conditions.push(`i.id_curso = $${params.length}`);
      }
      if (qs.programId) {
        params.push(assertUuid(qs.programId, 'programId'));
        conditions.push(`p.id_programa = $${params.length}`);
      }
      if (qs.status && VALID_ENROLLMENT_STATUSES.includes(qs.status)) {
        params.push(qs.status);
        conditions.push(`i.estado = $${params.length}`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT i.id_inscripcion, i.id_postulante, i.id_curso, i.id_tutor,
                i.fecha_inscripcion, COALESCE(i.fecha_limite_override, cp.fecha_limite) AS fecha_limite,
                i.estado, i.ultima_actividad_en, i.creado_en,
                u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo, u.sede AS postulante_sede,
                pp.documento_identidad, pp.telefono, pp.ciudad, pp.titulo_pregrado, pp.perfil_completo,
                t.nombre_completo AS tutor_nombre, t.correo AS tutor_correo,
                cp.codigo AS curso_codigo, cp.nombre AS curso_nombre,
                c.id_convocatoria, c.codigo AS convocatoria_codigo, c.nombre AS convocatoria_nombre,
                c.porcentaje_minimo_aprobacion,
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
      );

      return jsonResponse(200, { enrollments: res.rows }, renewedToken);
    }

    if (method === 'POST' && path === '/api/enrollments') {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'POSTULANTE']);
      const body = parseBody(event);
      const idCurso = assertUuid(body.id_curso, 'id_curso');
      const idPostulante =
        user.rol_codigo === 'POSTULANTE'
          ? user.id_usuario
          : assertUuid(body.id_postulante, 'id_postulante');
      const idTutor =
        user.rol_codigo !== 'POSTULANTE' && body.id_tutor
          ? assertUuid(body.id_tutor, 'id_tutor')
          : null;

      const created = await withTransaction(async (client) => {
        const courseRes = await client.query(
          `SELECT cp.id_curso, cp.nombre AS curso_nombre, cp.fecha_limite, cp.activo AS curso_activo,
                  c.activa AS conv_activa, p.nombre AS programa_nombre, p.activo AS prog_activo
             FROM curso_preparatorio cp
             JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
             JOIN programa_maestria p ON p.id_programa = c.id_programa
            WHERE cp.id_curso = $1`,
          [idCurso]
        );
        if (courseRes.rowCount === 0) {
          throw new HttpError(404, 'Curso preparatorio no encontrado.');
        }
        const course = courseRes.rows[0];
        if (!course.curso_activo || !course.conv_activa || !course.prog_activo) {
          throw new HttpError(400, 'El curso o convocatoria seleccionada no está activa.');
        }

        const studentRes = await client.query(
          `SELECT u.id_usuario, u.nombre_completo, u.correo, r.codigo AS rol_codigo
             FROM usuario u
             JOIN rol r ON r.id_rol = u.id_rol
            WHERE u.id_usuario = $1 AND u.activo = TRUE`,
          [idPostulante]
        );
        if (studentRes.rowCount === 0 || studentRes.rows[0].rol_codigo !== 'POSTULANTE') {
          throw new HttpError(400, 'El usuario indicado no corresponde a un Postulante activo.');
        }
        const student = studentRes.rows[0];

        if (idTutor) {
          const tutorRes = await client.query(
            `SELECT u.id_usuario, r.codigo AS rol_codigo
               FROM usuario u
               JOIN rol r ON r.id_rol = u.id_rol
              WHERE u.id_usuario = $1 AND u.activo = TRUE`,
            [idTutor]
          );
          if (tutorRes.rowCount === 0 || tutorRes.rows[0].rol_codigo !== 'TUTOR') {
            throw new HttpError(400, 'El tutor asignado debe ser un Tutor activo.');
          }
        }

        const ins = await client.query(
          `INSERT INTO inscripcion (id_postulante, id_curso, id_tutor, estado, ultima_actividad_en)
           VALUES ($1, $2, $3, 'En curso', NOW())
           RETURNING id_inscripcion`,
          [idPostulante, idCurso, idTutor]
        );
        const enrollmentId = ins.rows[0].id_inscripcion;

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: idPostulante,
          accion: 'INSCRIPCION_CURSO',
          entidad: 'inscripcion',
          entidadId: enrollmentId,
          detalle: `Inscripción registrada para ${student.nombre_completo} en "${course.curso_nombre}" (${course.programa_nombre}).`,
        });

        await sendAndLogNotification(client, {
          idDestinatario: idPostulante,
          correoDestinatario: student.correo,
          idInscripcion: enrollmentId,
          tipoEvento: 'INSCRIPCION',
          asunto: `Inscripción confirmada — ${course.curso_nombre}`,
          cuerpo: `Estimado/a ${student.nombre_completo},\n\nSe ha confirmado su inscripción en el curso preparatorio "${course.curso_nombre}" del programa ${course.programa_nombre}. La fecha límite de cumplimiento es ${String(course.fecha_limite).slice(0, 10)}.\n\nDirección de Posgrados — UIDE.`,
        });

        return fetchEnrollmentContext(client, enrollmentId);
      });

      return jsonResponse(201, { enrollment: created }, renewedToken);
    }

    const tutorAssignMatch = path.match(/^\/api\/enrollments\/([^/]+)\/tutor$/);
    if (method === 'PATCH' && tutorAssignMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const enrollmentId = assertUuid(tutorAssignMatch[1], 'id');
      const body = parseBody(event);
      const idTutor = body.id_tutor ? assertUuid(body.id_tutor, 'id_tutor') : null;

      const updated = await withTransaction(async (client) => {
        const cur = await fetchEnrollmentContext(client, enrollmentId);
        if (!cur) throw new HttpError(404, 'Inscripción no encontrada.');

        let tutorName = 'Sin asignar';
        if (idTutor) {
          const tutorRes = await client.query(
            `SELECT u.id_usuario, u.nombre_completo, r.codigo AS rol_codigo
               FROM usuario u
               JOIN rol r ON r.id_rol = u.id_rol
              WHERE u.id_usuario = $1 AND u.activo = TRUE`,
            [idTutor]
          );
          if (tutorRes.rowCount === 0 || tutorRes.rows[0].rol_codigo !== 'TUTOR') {
            throw new HttpError(400, 'El usuario seleccionado no es un Tutor activo.');
          }
          tutorName = tutorRes.rows[0].nombre_completo;
        }

        await client.query(`UPDATE inscripcion SET id_tutor = $1 WHERE id_inscripcion = $2`, [
          idTutor,
          enrollmentId,
        ]);

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: cur.id_postulante,
          accion: 'ASIGNAR_TUTOR',
          entidad: 'inscripcion',
          entidadId: enrollmentId,
          detalle: `Tutor asignado para ${cur.postulante_nombre} en ${cur.curso_nombre}: ${tutorName}.`,
        });

        return fetchEnrollmentContext(client, enrollmentId);
      });

      return jsonResponse(200, { enrollment: updated }, renewedToken);
    }

    const statusMatch = path.match(/^\/api\/enrollments\/([^/]+)\/status$/);
    if (method === 'PATCH' && statusMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
      const enrollmentId = assertUuid(statusMatch[1], 'id');
      const body = parseBody(event);
      const newStatus = cleanText(body.estado, 25);
      if (!VALID_ENROLLMENT_STATUSES.includes(newStatus)) {
        throw new HttpError(
          400,
          `Estado inválido. Permitidos: ${VALID_ENROLLMENT_STATUSES.join(', ')}.`
        );
      }

      const updated = await withTransaction(async (client) => {
        const cur = await fetchEnrollmentContext(client, enrollmentId);
        if (!cur) throw new HttpError(404, 'Inscripción no encontrada.');
        if (user.rol_codigo === 'TUTOR' && cur.id_tutor !== user.id_usuario) {
          throw new HttpError(403, 'Solo puede actualizar inscripciones asignadas a su tutoría.');
        }

        await client.query(`UPDATE inscripcion SET estado = $1 WHERE id_inscripcion = $2`, [
          newStatus,
          enrollmentId,
        ]);

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: cur.id_postulante,
          accion: 'ACTUALIZAR_ESTADO_INSCRIPCION',
          entidad: 'inscripcion',
          entidadId: enrollmentId,
          detalle: `Estado de inscripción cambiado de "${cur.estado}" a "${newStatus}".`,
        });

        return fetchEnrollmentContext(client, enrollmentId);
      });

      return jsonResponse(200, { enrollment: updated }, renewedToken);
    }

    // ==================================================================
    // 2. DOCUMENTOS PERSONALES EN S3 PRIVADO (/api/documents/*)
    //    PutObject directo con base64 <= 5 MB + lectura vía URL prefirmada 300s
    // ==================================================================
    if (method === 'POST' && path === '/api/documents/upload') {
      requireRoles(user, ['POSTULANTE', 'ADMIN']);
      const body = parseBody(event);
      const docType = cleanText(body.document_type, 40);
      const column = PERSONAL_DOC_COLUMNS[docType];
      if (!column) {
        throw new HttpError(
          400,
          'Tipo de documento inválido. Opciones: documento_identidad, titulo_pregrado, hoja_vida.'
        );
      }

      const targetUserId =
        user.rol_codigo === 'POSTULANTE'
          ? user.id_usuario
          : assertUuid(body.id_postulante || user.id_usuario, 'id_postulante');
      const mimeType = cleanText(body.mime_type, 100);
      const fileName = sanitizeFileName(body.file_name || `${docType}.pdf`);
      const buffer = decodeBase64Payload(body.content_base64);
      validateMimeAndMagicBytes(mimeType, buffer);

      const bucket = getBucketName();
      const s3Key = `personal/${targetUserId}/${docType}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;

      await s3Client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: s3Key,
          Body: buffer,
          ContentType: mimeType,
          ServerSideEncryption: 'AES256',
          Metadata: {
            uploaded_by: user.id_usuario,
            doc_type: docType,
          },
        })
      );

      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO postulante_perfil (id_usuario)
           VALUES ($1)
           ON CONFLICT (id_usuario) DO NOTHING`,
          [targetUserId]
        );
        await client.query(
          `UPDATE postulante_perfil SET ${column} = $1 WHERE id_usuario = $2`,
          [s3Key, targetUserId]
        );

        const uRes = await client.query(
          `SELECT nombre_completo, correo FROM usuario WHERE id_usuario = $1`,
          [targetUserId]
        );
        const target = uRes.rows[0];

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: targetUserId,
          accion: 'CARGA_DOCUMENTO_PERSONAL',
          entidad: 'postulante_perfil',
          entidadId: targetUserId,
          detalle: `Documento personal "${docType}" cargado en S3 (${fileName}, ${buffer.length} bytes).`,
          metadata: { docType, s3Key, mimeType, bytes: buffer.length },
        });

        if (target) {
          await sendAndLogNotification(client, {
            idDestinatario: targetUserId,
            correoDestinatario: target.correo,
            tipoEvento: 'CARGA_DOCUMENTO',
            asunto: `Documento personal registrado — ${docType.replace('_', ' ')}`,
            cuerpo: `Estimado/a ${target.nombre_completo},\n\nSe ha recibido correctamente su documento personal (${fileName}) en el repositorio seguro de la UIDE.\n\nDirección de Posgrados — UIDE.`,
          });
        }
      });

      return jsonResponse(
        201,
        {
          document_type: docType,
          s3_key: s3Key,
          file_name: fileName,
          mime_type: mimeType,
          tamano_bytes: buffer.length,
        },
        renewedToken
      );
    }

    if (
      method === 'POST' &&
      (path === '/api/documents/download-url' || path === '/api/documents/presign-download')
    ) {
      const body = parseBody(event);
      const docType = cleanText(body.document_type, 40);
      const column = PERSONAL_DOC_COLUMNS[docType];
      if (!column) {
        throw new HttpError(400, 'Tipo de documento personal inválido.');
      }

      const targetUserId =
        user.rol_codigo === 'POSTULANTE'
          ? user.id_usuario
          : assertUuid(body.id_postulante || user.id_usuario, 'id_postulante');

      // RBAC: Tutor solo puede descargar documentos personales de sus postulantes asignados
      if (user.rol_codigo === 'TUTOR' && targetUserId !== user.id_usuario) {
        const assignRes = await query(
          `SELECT 1 FROM inscripcion WHERE id_postulante = $1 AND id_tutor = $2 LIMIT 1`,
          [targetUserId, user.id_usuario]
        );
        if (assignRes.rowCount === 0) {
          throw new HttpError(
            403,
            'Solo puede acceder a documentos de postulantes asignados a su tutoría.'
          );
        }
      }

      const profRes = await query(
        `SELECT ${column} AS s3_key FROM postulante_perfil WHERE id_usuario = $1`,
        [targetUserId]
      );
      const s3Key = profRes.rows[0]?.s3_key;
      if (!s3Key || !s3Key.startsWith(`personal/${targetUserId}/`)) {
        throw new HttpError(404, 'El documento personal solicitado aún no ha sido cargado.');
      }

      const signed = await createPresignedDownload(s3Key);
      return jsonResponse(200, signed, renewedToken);
    }

    if (method === 'POST' && path === '/api/documents/presign-upload') {
      requireRoles(user, ['POSTULANTE', 'ADMIN']);
      const body = parseBody(event);
      const docType = cleanText(body.document_type, 40);
      if (!PERSONAL_DOC_COLUMNS[docType]) {
        throw new HttpError(400, 'Tipo de documento personal inválido.');
      }
      const mimeType = cleanText(body.mime_type, 100);
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        throw new HttpError(400, 'Tipo MIME no permitido.');
      }
      const targetUserId =
        user.rol_codigo === 'POSTULANTE'
          ? user.id_usuario
          : assertUuid(body.id_postulante || user.id_usuario, 'id_postulante');
      const fileName = sanitizeFileName(body.file_name || `${docType}.pdf`);
      const bucket = getBucketName();
      const s3Key = `personal/${targetUserId}/${docType}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;

      const uploadUrl = await getSignedUrl(
        s3Client,
        new PutObjectCommand({ Bucket: bucket, Key: s3Key, ContentType: mimeType }),
        { expiresIn: PRESIGN_WRITE_TTL_SECONDS }
      );
      return jsonResponse(
        200,
        { uploadUrl, s3_key: s3Key, bucket, expiresInSeconds: PRESIGN_WRITE_TTL_SECONDS },
        renewedToken
      );
    }

    // ==================================================================
    // 3. EVIDENCIAS ACADÉMICAS Y ADJUNTOS DE SEGUIMIENTO (/api/evidences/*)
    // ==================================================================
    if (method === 'GET' && path === '/api/evidences') {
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
        conditions.push(`e.id_inscripcion = $${params.length}`);
      }
      if (qs.status && ['Pendiente', 'Aprobada', 'Rechazada'].includes(qs.status)) {
        params.push(qs.status);
        conditions.push(`e.estado = $${params.length}`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT e.id_evidencia, e.id_inscripcion, e.id_actividad, e.s3_bucket, e.s3_key,
                e.nombre_archivo, e.mime_type, e.tamano_bytes, e.estado,
                e.observaciones_postulante, e.observaciones_revisor,
                e.revisado_por, e.revisado_en, e.version, e.cargado_en, e.actualizado_en,
                a.titulo AS actividad_titulo, a.tipo AS actividad_tipo,
                a.ponderacion_pct, a.fecha_limite AS actividad_fecha_limite, a.obligatoria,
                i.id_postulante, i.id_tutor, i.id_curso,
                u.nombre_completo AS postulante_nombre, u.correo AS postulante_correo,
                rev.nombre_completo AS revisor_nombre,
                cp.nombre AS curso_nombre, p.nombre AS programa_nombre
           FROM evidencia e
           JOIN actividad a ON a.id_actividad = e.id_actividad
           JOIN inscripcion i ON i.id_inscripcion = e.id_inscripcion
           JOIN usuario u ON u.id_usuario = i.id_postulante
           LEFT JOIN usuario rev ON rev.id_usuario = e.revisado_por
           JOIN curso_preparatorio cp ON cp.id_curso = i.id_curso
           JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
           JOIN programa_maestria p ON p.id_programa = c.id_programa
           ${whereSql}
          ORDER BY e.cargado_en DESC`,
        params
      );

      return jsonResponse(200, { evidences: res.rows }, renewedToken);
    }

    // Subida unificada por base64 (<= 5 MB):
    // - scope === 'followup': adjunto opcional de seguimiento subido por Tutor/Coord/Admin -> retorna s3_key
    // - por defecto (actividad): evidencia del Postulante (o Admin) -> sube a S3 + registra/actualiza evidencia en RDS
    if (method === 'POST' && path === '/api/evidences/upload') {
      const body = parseBody(event);
      const idInscripcion = assertUuid(body.id_inscripcion, 'id_inscripcion');
      const scope = cleanText(body.scope || 'activity', 20);
      const mimeType = cleanText(body.mime_type, 100);
      const fileName = sanitizeFileName(body.file_name || 'evidencia.pdf');
      const buffer = decodeBase64Payload(body.content_base64);
      validateMimeAndMagicBytes(mimeType, buffer);

      const enrollment = await fetchEnrollmentContext({ query }, idInscripcion);
      if (!enrollment) {
        throw new HttpError(404, 'Inscripción no encontrada.');
      }

      const bucket = getBucketName();

      // Caso A: Adjunto opcional de seguimiento de Tutor/Coord/Admin
      if (scope === 'followup') {
        requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
        if (user.rol_codigo === 'TUTOR' && enrollment.id_tutor !== user.id_usuario) {
          throw new HttpError(
            403,
            'Solo puede adjuntar soportes en seguimientos de sus postulantes asignados.'
          );
        }

        const s3Key = `evidences/${idInscripcion}/seguimientos/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;
        await s3Client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: s3Key,
            Body: buffer,
            ContentType: mimeType,
            ServerSideEncryption: 'AES256',
            Metadata: {
              uploaded_by: user.id_usuario,
              enrollment_id: idInscripcion,
              scope: 'followup',
            },
          })
        );

        await recordAudit(null, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: enrollment.id_postulante,
          accion: 'CARGA_ADJUNTO_SEGUIMIENTO',
          entidad: 'seguimiento',
          entidadId: idInscripcion,
          detalle: `Adjunto de seguimiento cargado en S3 (${fileName}, ${buffer.length} bytes).`,
          metadata: { s3Key, mimeType, bytes: buffer.length },
        });

        return jsonResponse(
          201,
          {
            scope: 'followup',
            s3_bucket: bucket,
            s3_key: s3Key,
            nombre_archivo: fileName,
            mime_type: mimeType,
            tamano_bytes: buffer.length,
          },
          renewedToken
        );
      }

      // Caso B: Evidencia de actividad académica del Postulante (o Admin)
      requireRoles(user, ['POSTULANTE', 'ADMIN']);
      if (user.rol_codigo === 'POSTULANTE' && enrollment.id_postulante !== user.id_usuario) {
        throw new HttpError(403, 'Solo puede cargar evidencias en sus propias inscripciones.');
      }

      const idActividad = assertUuid(body.id_actividad, 'id_actividad');
      const obsPostulante = cleanText(body.observaciones_postulante, 1500);

      const actRes = await query(
        `SELECT id_actividad, titulo, tipo, id_curso
           FROM actividad
          WHERE id_actividad = $1 AND id_curso = $2`,
        [idActividad, enrollment.id_curso]
      );
      if (actRes.rowCount === 0) {
        throw new HttpError(400, 'La actividad indicada no pertenece al curso de esta inscripción.');
      }
      const activity = actRes.rows[0];

      const s3Key = `evidences/${idInscripcion}/${idActividad}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;
      await s3Client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: s3Key,
          Body: buffer,
          ContentType: mimeType,
          ServerSideEncryption: 'AES256',
          Metadata: {
            uploaded_by: user.id_usuario,
            enrollment_id: idInscripcion,
            activity_id: idActividad,
          },
        })
      );

      const savedEvidence = await withTransaction(async (client) => {
        const up = await client.query(
          `INSERT INTO evidencia (
            id_inscripcion, id_actividad, s3_bucket, s3_key, nombre_archivo,
            mime_type, tamano_bytes, estado, observaciones_postulante, observaciones_revisor,
            revisado_por, revisado_en, version, cargado_en
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Pendiente', $8, '', NULL, NULL, 1, NOW())
          ON CONFLICT (id_inscripcion, id_actividad) DO UPDATE SET
            s3_bucket = EXCLUDED.s3_bucket,
            s3_key = EXCLUDED.s3_key,
            nombre_archivo = EXCLUDED.nombre_archivo,
            mime_type = EXCLUDED.mime_type,
            tamano_bytes = EXCLUDED.tamano_bytes,
            estado = 'Pendiente',
            observaciones_postulante = EXCLUDED.observaciones_postulante,
            observaciones_revisor = '',
            revisado_por = NULL,
            revisado_en = NULL,
            version = evidencia.version + 1,
            cargado_en = NOW()
          RETURNING *`,
          [
            idInscripcion,
            idActividad,
            bucket,
            s3Key,
            fileName,
            mimeType,
            buffer.length,
            obsPostulante,
          ]
        );

        await client.query(
          `UPDATE inscripcion SET ultima_actividad_en = NOW() WHERE id_inscripcion = $1`,
          [idInscripcion]
        );

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: enrollment.id_postulante,
          accion: 'CARGA_EVIDENCIA',
          entidad: 'evidencia',
          entidadId: up.rows[0].id_evidencia,
          detalle: `Evidencia v${up.rows[0].version} cargada para "${activity.titulo}" (${fileName}).`,
          metadata: { s3Key, mimeType, bytes: buffer.length, version: up.rows[0].version },
        });

        await sendAndLogNotification(client, {
          idDestinatario: enrollment.id_postulante,
          correoDestinatario: enrollment.postulante_correo,
          idInscripcion,
          idActividad,
          tipoEvento: 'CARGA_DOCUMENTO',
          asunto: `Evidencia recibida — ${activity.titulo}`,
          cuerpo: `Estimado/a ${enrollment.postulante_nombre},\n\nSe ha cargado correctamente su evidencia (${fileName}, versión ${up.rows[0].version}) para la actividad "${activity.titulo}" del curso ${enrollment.curso_nombre}. Queda en estado Pendiente de revisión académica.\n\nDirección de Posgrados — UIDE.`,
        });

        return up.rows[0];
      });

      return jsonResponse(201, { evidence: savedEvidence }, renewedToken);
    }

    // Registro de metadatos tras subida prefirmada (flujo alternativo si el cliente usa presign-upload)
    if (method === 'POST' && path === '/api/evidences/presign-upload') {
      requireRoles(user, ['POSTULANTE', 'ADMIN', 'TUTOR', 'COORDINADOR']);
      const body = parseBody(event);
      const idInscripcion = assertUuid(body.id_inscripcion, 'id_inscripcion');
      const idActividad = body.id_actividad
        ? assertUuid(body.id_actividad, 'id_actividad')
        : 'seguimientos';
      const mimeType = cleanText(body.mime_type, 100);
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        throw new HttpError(400, 'Tipo MIME no permitido.');
      }
      const enrollment = await fetchEnrollmentContext({ query }, idInscripcion);
      if (!enrollment) throw new HttpError(404, 'Inscripción no encontrada.');
      assertEnrollmentReadAccess(user, enrollment);

      const fileName = sanitizeFileName(body.file_name || 'evidencia.pdf');
      const bucket = getBucketName();
      const s3Key = `evidences/${idInscripcion}/${idActividad}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;

      const uploadUrl = await getSignedUrl(
        s3Client,
        new PutObjectCommand({ Bucket: bucket, Key: s3Key, ContentType: mimeType }),
        { expiresIn: PRESIGN_WRITE_TTL_SECONDS }
      );
      return jsonResponse(
        200,
        { uploadUrl, s3_key: s3Key, bucket, expiresInSeconds: PRESIGN_WRITE_TTL_SECONDS },
        renewedToken
      );
    }

    if (method === 'POST' && path === '/api/evidences') {
      requireRoles(user, ['POSTULANTE', 'ADMIN']);
      const body = parseBody(event);
      const idInscripcion = assertUuid(body.id_inscripcion, 'id_inscripcion');
      const idActividad = assertUuid(body.id_actividad, 'id_actividad');
      const s3Key = cleanText(body.s3_key, 500);
      const mimeType = cleanText(body.mime_type, 100);
      const fileName = sanitizeFileName(body.nombre_archivo || 'evidencia.pdf');
      const sizeBytes = Number(body.tamano_bytes || 0);

      if (!s3Key.startsWith(`evidences/${idInscripcion}/${idActividad}/`)) {
        throw new HttpError(400, 'La clave S3 no corresponde al prefijo autorizado del expediente.');
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        throw new HttpError(400, 'Tipo MIME no permitido.');
      }
      if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) {
        throw new HttpError(400, 'El tamaño del archivo debe ser entre 1 byte y 5 MB.');
      }

      const enrollment = await fetchEnrollmentContext({ query }, idInscripcion);
      if (!enrollment) throw new HttpError(404, 'Inscripción no encontrada.');
      if (user.rol_codigo === 'POSTULANTE' && enrollment.id_postulante !== user.id_usuario) {
        throw new HttpError(403, 'Solo puede registrar evidencias en sus propias inscripciones.');
      }

      const bucket = getBucketName();
      const saved = await withTransaction(async (client) => {
        const up = await client.query(
          `INSERT INTO evidencia (
            id_inscripcion, id_actividad, s3_bucket, s3_key, nombre_archivo,
            mime_type, tamano_bytes, estado, observaciones_postulante, version, cargado_en
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Pendiente', $8, 1, NOW())
          ON CONFLICT (id_inscripcion, id_actividad) DO UPDATE SET
            s3_bucket = EXCLUDED.s3_bucket,
            s3_key = EXCLUDED.s3_key,
            nombre_archivo = EXCLUDED.nombre_archivo,
            mime_type = EXCLUDED.mime_type,
            tamano_bytes = EXCLUDED.tamano_bytes,
            estado = 'Pendiente',
            observaciones_postulante = EXCLUDED.observaciones_postulante,
            observaciones_revisor = '',
            revisado_por = NULL,
            revisado_en = NULL,
            version = evidencia.version + 1,
            cargado_en = NOW()
          RETURNING *`,
          [
            idInscripcion,
            idActividad,
            bucket,
            s3Key,
            fileName,
            mimeType,
            sizeBytes,
            cleanText(body.observaciones_postulante, 1500),
          ]
        );
        await client.query(
          `UPDATE inscripcion SET ultima_actividad_en = NOW() WHERE id_inscripcion = $1`,
          [idInscripcion]
        );
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: enrollment.id_postulante,
          accion: 'CARGA_EVIDENCIA',
          entidad: 'evidencia',
          entidadId: up.rows[0].id_evidencia,
          detalle: `Evidencia registrada (${fileName}, versión ${up.rows[0].version}).`,
        });
        return up.rows[0];
      });

      return jsonResponse(201, { evidence: saved }, renewedToken);
    }

    // ------------------------------------------------------------------
    // 4. REVISIÓN ACADÉMICA DE EVIDENCIA (PATCH /api/evidences/{id}/review)
    //    RBAC: ADMIN, COORDINADOR o TUTOR asignado
    // ------------------------------------------------------------------
    const reviewMatch = path.match(/^\/api\/evidences\/([^/]+)\/review$/);
    if (method === 'PATCH' && reviewMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
      const idEvidencia = assertUuid(reviewMatch[1], 'id');
      const body = parseBody(event);
      const decision = cleanText(body.estado, 20);
      const obsRevisor = cleanText(body.observaciones_revisor, 2000);

      if (!['Aprobada', 'Rechazada'].includes(decision)) {
        throw new HttpError(400, 'El estado de revisión debe ser "Aprobada" o "Rechazada".');
      }
      if (decision === 'Rechazada' && obsRevisor.length < 5) {
        throw new HttpError(
          400,
          'Las observaciones del revisor son obligatorias (mínimo 5 caracteres) al rechazar una evidencia.'
        );
      }

      const result = await withTransaction(async (client) => {
        const evRes = await client.query(
          `SELECT e.*, a.titulo AS actividad_titulo
             FROM evidencia e
             JOIN actividad a ON a.id_actividad = e.id_actividad
            WHERE e.id_evidencia = $1`,
          [idEvidencia]
        );
        if (evRes.rowCount === 0) {
          throw new HttpError(404, 'Evidencia no encontrada.');
        }
        const ev = evRes.rows[0];
        const enrollment = await fetchEnrollmentContext(client, ev.id_inscripcion);
        if (!enrollment) throw new HttpError(404, 'Inscripción asociada no encontrada.');

        if (user.rol_codigo === 'TUTOR' && enrollment.id_tutor !== user.id_usuario) {
          throw new HttpError(
            403,
            'Solo puede revisar evidencias de los postulantes asignados a su tutoría.'
          );
        }

        const updRes = await client.query(
          `UPDATE evidencia
              SET estado = $1,
                  observaciones_revisor = $2,
                  revisado_por = $3,
                  revisado_en = NOW()
            WHERE id_evidencia = $4
            RETURNING *`,
          [decision, obsRevisor, user.id_usuario, idEvidencia]
        );

        await client.query(
          `UPDATE inscripcion SET ultima_actividad_en = NOW() WHERE id_inscripcion = $1`,
          [enrollment.id_inscripcion]
        );

        // Recalcular avance ponderado y verificar aprobación automática
        const actsRes = await client.query(
          `SELECT id_actividad, ponderacion_pct, obligatoria
             FROM actividad
            WHERE id_curso = $1`,
          [enrollment.id_curso]
        );
        const allEvsRes = await client.query(
          `SELECT id_actividad, estado FROM evidencia WHERE id_inscripcion = $1`,
          [enrollment.id_inscripcion]
        );

        const progress = computeWeightedProgress(
          actsRes.rows,
          allEvsRes.rows,
          Number(enrollment.porcentaje_minimo_aprobacion || 80)
        );

        let enrollmentStatus = enrollment.estado;
        if (progress.meetsApproval && enrollment.estado === 'En curso') {
          enrollmentStatus = 'Aprobado';
          await client.query(
            `UPDATE inscripcion SET estado = 'Aprobado' WHERE id_inscripcion = $1`,
            [enrollment.id_inscripcion]
          );
        }

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: enrollment.id_postulante,
          accion: decision === 'Aprobada' ? 'APROBAR_EVIDENCIA' : 'RECHAZAR_EVIDENCIA',
          entidad: 'evidencia',
          entidadId: idEvidencia,
          detalle: `Evidencia "${ev.actividad_titulo}" marcada como ${decision}. Avance ponderado actual: ${progress.progressPct}%.${obsRevisor ? ` Observaciones: ${obsRevisor}` : ''}`,
          metadata: { decision, progressPct: progress.progressPct, enrollmentStatus },
        });

        await sendAndLogNotification(client, {
          idDestinatario: enrollment.id_postulante,
          correoDestinatario: enrollment.postulante_correo,
          idInscripcion: enrollment.id_inscripcion,
          idActividad: ev.id_actividad,
          tipoEvento: decision === 'Aprobada' ? 'EVIDENCIA_APROBADA' : 'EVIDENCIA_RECHAZADA',
          asunto:
            decision === 'Aprobada'
              ? `Evidencia aprobada — ${ev.actividad_titulo}`
              : `Evidencia requiere corrección — ${ev.actividad_titulo}`,
          cuerpo:
            decision === 'Aprobada'
              ? `Estimado/a ${enrollment.postulante_nombre},\n\nSu evidencia para "${ev.actividad_titulo}" ha sido APROBADA por ${user.nombre_completo}. Su avance ponderado actual es del ${progress.progressPct}%${enrollmentStatus === 'Aprobado' ? ' y ha cumplido los requisitos de aprobación del curso preparatorio.' : '.'}\n\nDirección de Posgrados — UIDE.`
              : `Estimado/a ${enrollment.postulante_nombre},\n\nSu evidencia para "${ev.actividad_titulo}" fue observada y marcada como RECHAZADA por ${user.nombre_completo}.\nObservaciones: ${obsRevisor}\n\nPor favor cargue una nueva versión corregida desde la plataforma.\n\nDirección de Posgrados — UIDE.`,
        });

        return {
          evidence: updRes.rows[0],
          progress,
          enrollmentStatus,
        };
      });

      return jsonResponse(200, result, renewedToken);
    }

    // ------------------------------------------------------------------
    // 5. DESCARGA SEGURA POR URL PREFIRMADA DE 300s
    //    - GET /api/evidences/{id}/download-url
    //    - POST /api/evidences/download-url (para adjuntos de seguimiento o claves autorizadas)
    // ------------------------------------------------------------------
    const dlMatch = path.match(/^\/api\/evidences\/([^/]+)\/download-url$/);
    if (method === 'GET' && dlMatch) {
      const idEvidencia = assertUuid(dlMatch[1], 'id');
      const evRes = await query(
        `SELECT e.id_evidencia, e.id_inscripcion, e.s3_key, e.nombre_archivo,
                i.id_postulante, i.id_tutor
           FROM evidencia e
           JOIN inscripcion i ON i.id_inscripcion = e.id_inscripcion
          WHERE e.id_evidencia = $1`,
        [idEvidencia]
      );
      if (evRes.rowCount === 0) {
        throw new HttpError(404, 'Evidencia no encontrada.');
      }
      const ev = evRes.rows[0];
      assertEnrollmentReadAccess(user, ev);

      const signed = await createPresignedDownload(ev.s3_key, ev.nombre_archivo);
      return jsonResponse(200, signed, renewedToken);
    }

    if (method === 'POST' && path === '/api/evidences/download-url') {
      const body = parseBody(event);
      const s3Key = cleanText(body.s3_key, 500);
      if (!s3Key || s3Key.includes('..')) {
        throw new HttpError(400, 'Clave S3 inválida.');
      }

      if (s3Key.startsWith('evidences/')) {
        const parts = s3Key.split('/');
        const enrollmentId = assertUuid(parts[1], 'enrollmentId');
        const enrollment = await fetchEnrollmentContext({ query }, enrollmentId);
        if (!enrollment) throw new HttpError(404, 'Expediente no encontrado.');
        assertEnrollmentReadAccess(user, enrollment);
        const signed = await createPresignedDownload(s3Key, body.file_name || null);
        return jsonResponse(200, signed, renewedToken);
      }

      if (s3Key.startsWith('personal/')) {
        const parts = s3Key.split('/');
        const ownerId = assertUuid(parts[1], 'id_postulante');
        if (user.rol_codigo === 'POSTULANTE' && ownerId !== user.id_usuario) {
          throw new HttpError(403, 'No cuenta con permisos para descargar este documento.');
        }
        if (user.rol_codigo === 'TUTOR' && ownerId !== user.id_usuario) {
          const check = await query(
            `SELECT 1 FROM inscripcion WHERE id_postulante = $1 AND id_tutor = $2 LIMIT 1`,
            [ownerId, user.id_usuario]
          );
          if (check.rowCount === 0) {
            throw new HttpError(403, 'Solo puede descargar documentos de sus postulantes asignados.');
          }
        }
        const signed = await createPresignedDownload(s3Key, body.file_name || null);
        return jsonResponse(200, signed, renewedToken);
      }

      throw new HttpError(403, 'Prefijo de objeto S3 no autorizado.');
    }

    throw new HttpError(404, `Ruta no encontrada: ${method} ${path}`);
  } catch (err) {
    return handleError(err);
  }
};
