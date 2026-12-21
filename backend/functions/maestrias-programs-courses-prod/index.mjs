import {
  query,
  withTransaction,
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
  parseBody,
  jsonResponse,
  handleError,
  assertUuid,
  assertIsoDate,
  cleanText,
} from '/opt/nodejs/src/http.mjs';

const ALLOWED_ACTIVITY_TYPES = ['Certificado PDF', 'Proyecto'];

function parseWeight(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0 || num > 100) {
    throw new HttpError(400, 'La ponderación debe ser un número mayor a 0 y menor o igual a 100.');
  }
  return Math.round(num * 100) / 100;
}

async function getCourseWeightSummary(executor, courseId) {
  const res = await executor.query(
    `SELECT COALESCE(SUM(ponderacion_pct), 0)::numeric(6,2) AS suma_ponderaciones,
            COUNT(*)::int AS total_actividades
       FROM actividad
      WHERE id_curso = $1`,
    [courseId]
  );
  const sum = Number(res.rows[0]?.suma_ponderaciones || 0);
  return {
    suma_ponderaciones: sum,
    total_actividades: Number(res.rows[0]?.total_actividades || 0),
    ponderacion_completa: Math.abs(sum - 100) < 0.01,
    advertencia_ponderacion:
      Math.abs(sum - 100) < 0.01
        ? null
        : `La suma actual de ponderaciones del curso es ${sum}%. Se recomienda completar exactamente el 100% para el cálculo de aprobación.`,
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
    // 1. PROGRAMAS DE MAESTRÍA (/api/programs)
    // ==================================================================
    if (method === 'GET' && path === '/api/programs') {
      const onlyActive = qs.active === 'true' || user.rol_codigo === 'POSTULANTE';
      const res = await query(
        `SELECT p.id_programa, p.codigo, p.nombre, p.facultad, p.id_coordinador,
                p.activo, p.creado_en, p.actualizado_en,
                u.nombre_completo AS coordinador_nombre, u.correo AS coordinador_correo,
                (SELECT COUNT(*)::int FROM convocatoria c WHERE c.id_programa = p.id_programa) AS total_convocatorias
           FROM programa_maestria p
           JOIN usuario u ON u.id_usuario = p.id_coordinador
          ${onlyActive ? 'WHERE p.activo = TRUE' : ''}
          ORDER BY p.nombre ASC`
      );
      return jsonResponse(200, { programs: res.rows }, renewedToken);
    }

    if (method === 'POST' && path === '/api/programs') {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const body = parseBody(event);
      const codigo = cleanText(body.codigo, 30).toUpperCase();
      const nombre = cleanText(body.nombre, 180);
      const facultad = cleanText(body.facultad, 150);
      const idCoordinador = body.id_coordinador
        ? assertUuid(body.id_coordinador, 'id_coordinador')
        : user.id_usuario;

      if (codigo.length < 2 || nombre.length < 3 || facultad.length < 2) {
        throw new HttpError(400, 'Código, nombre y facultad del programa son obligatorios.');
      }

      const program = await withTransaction(async (client) => {
        const coordRes = await client.query(
          `SELECT u.id_usuario, r.codigo AS rol_codigo
             FROM usuario u
             JOIN rol r ON r.id_rol = u.id_rol
            WHERE u.id_usuario = $1 AND u.activo = TRUE`,
          [idCoordinador]
        );
        if (
          coordRes.rowCount === 0 ||
          !['ADMIN', 'COORDINADOR'].includes(coordRes.rows[0].rol_codigo)
        ) {
          throw new HttpError(400, 'El coordinador asignado debe ser un Coordinador o Administrador activo.');
        }

        const ins = await client.query(
          `INSERT INTO programa_maestria (codigo, nombre, facultad, id_coordinador, activo)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [codigo, nombre, facultad, idCoordinador, body.activo !== false]
        );

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'CREAR_PROGRAMA',
          entidad: 'programa_maestria',
          entidadId: ins.rows[0].id_programa,
          detalle: `Programa de maestría creado: ${codigo} — ${nombre}.`,
        });
        return ins.rows[0];
      });

      return jsonResponse(201, { program }, renewedToken);
    }

    const programMatch = path.match(/^\/api\/programs\/([^/]+)$/);
    if (method === 'PUT' && programMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const idPrograma = assertUuid(programMatch[1], 'id');
      const body = parseBody(event);

      const program = await withTransaction(async (client) => {
        const curRes = await client.query(`SELECT * FROM programa_maestria WHERE id_programa = $1`, [
          idPrograma,
        ]);
        if (curRes.rowCount === 0) {
          throw new HttpError(404, 'Programa de maestría no encontrado.');
        }
        const cur = curRes.rows[0];
        const codigo = body.codigo !== undefined ? cleanText(body.codigo, 30).toUpperCase() : cur.codigo;
        const nombre = body.nombre !== undefined ? cleanText(body.nombre, 180) : cur.nombre;
        const facultad = body.facultad !== undefined ? cleanText(body.facultad, 150) : cur.facultad;
        const idCoordinador = body.id_coordinador
          ? assertUuid(body.id_coordinador, 'id_coordinador')
          : cur.id_coordinador;
        const activo = body.activo !== undefined ? Boolean(body.activo) : cur.activo;

        const upd = await client.query(
          `UPDATE programa_maestria
              SET codigo = $1, nombre = $2, facultad = $3, id_coordinador = $4, activo = $5
            WHERE id_programa = $6
            RETURNING *`,
          [codigo, nombre, facultad, idCoordinador, activo, idPrograma]
        );

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'ACTUALIZAR_PROGRAMA',
          entidad: 'programa_maestria',
          entidadId: idPrograma,
          detalle: `Programa actualizado: ${codigo} — ${nombre} (activo: ${activo ? 'Sí' : 'No'}).`,
        });
        return upd.rows[0];
      });

      return jsonResponse(200, { program }, renewedToken);
    }

    // ==================================================================
    // 2. CONVOCATORIAS (/api/cohorts)
    // ==================================================================
    if (method === 'GET' && path === '/api/cohorts') {
      const conditions = [];
      const params = [];
      if (qs.programId) {
        params.push(assertUuid(qs.programId, 'programId'));
        conditions.push(`c.id_programa = $${params.length}`);
      }
      if (qs.active === 'true' || user.rol_codigo === 'POSTULANTE') {
        conditions.push(`c.activa = TRUE`);
      }
      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT c.*, p.codigo AS programa_codigo, p.nombre AS programa_nombre, p.facultad
           FROM convocatoria c
           JOIN programa_maestria p ON p.id_programa = c.id_programa
           ${whereSql}
          ORDER BY c.fecha_inicio DESC, c.nombre ASC`,
        params
      );
      return jsonResponse(200, { cohorts: res.rows }, renewedToken);
    }

    if (method === 'POST' && path === '/api/cohorts') {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const body = parseBody(event);
      const idPrograma = assertUuid(body.id_programa, 'id_programa');
      const codigo = cleanText(body.codigo, 40).toUpperCase();
      const nombre = cleanText(body.nombre, 120);
      const fechaInicio = assertIsoDate(body.fecha_inicio, 'fecha_inicio');
      const fechaCierre = assertIsoDate(body.fecha_cierre, 'fecha_cierre');
      if (fechaCierre <= fechaInicio) {
        throw new HttpError(400, 'La fecha de cierre debe ser posterior a la fecha de inicio.');
      }
      const pctAprob = Number(body.porcentaje_minimo_aprobacion ?? 80);
      if (!Number.isFinite(pctAprob) || pctAprob < 50 || pctAprob > 100) {
        throw new HttpError(400, 'El porcentaje mínimo de aprobación debe estar entre 50% y 100%.');
      }
      const requisitos = cleanText(body.requisitos_aprobacion, 2000);

      const cohort = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO convocatoria (
            id_programa, codigo, nombre, fecha_inicio, fecha_cierre,
            porcentaje_minimo_aprobacion, requisitos_aprobacion, activa, creado_por
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING *`,
          [
            idPrograma,
            codigo,
            nombre,
            fechaInicio,
            fechaCierre,
            pctAprob,
            requisitos,
            body.activa !== false,
            user.id_usuario,
          ]
        );
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'CREAR_CONVOCATORIA',
          entidad: 'convocatoria',
          entidadId: ins.rows[0].id_convocatoria,
          detalle: `Convocatoria creada: ${codigo} (${fechaInicio} al ${fechaCierre}, mínimo ${pctAprob}%).`,
        });
        return ins.rows[0];
      });

      return jsonResponse(201, { cohort }, renewedToken);
    }

    const cohortMatch = path.match(/^\/api\/cohorts\/([^/]+)$/);
    if (method === 'PUT' && cohortMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const idConvocatoria = assertUuid(cohortMatch[1], 'id');
      const body = parseBody(event);

      const cohort = await withTransaction(async (client) => {
        const curRes = await client.query(
          `SELECT * FROM convocatoria WHERE id_convocatoria = $1`,
          [idConvocatoria]
        );
        if (curRes.rowCount === 0) {
          throw new HttpError(404, 'Convocatoria no encontrada.');
        }
        const cur = curRes.rows[0];
        const codigo = body.codigo !== undefined ? cleanText(body.codigo, 40).toUpperCase() : cur.codigo;
        const nombre = body.nombre !== undefined ? cleanText(body.nombre, 120) : cur.nombre;
        const fechaInicio =
          body.fecha_inicio !== undefined
            ? assertIsoDate(body.fecha_inicio, 'fecha_inicio')
            : String(cur.fecha_inicio).slice(0, 10);
        const fechaCierre =
          body.fecha_cierre !== undefined
            ? assertIsoDate(body.fecha_cierre, 'fecha_cierre')
            : String(cur.fecha_cierre).slice(0, 10);
        if (fechaCierre <= fechaInicio) {
          throw new HttpError(400, 'La fecha de cierre debe ser posterior a la fecha de inicio.');
        }
        const pctAprob =
          body.porcentaje_minimo_aprobacion !== undefined
            ? Number(body.porcentaje_minimo_aprobacion)
            : Number(cur.porcentaje_minimo_aprobacion);
        if (!Number.isFinite(pctAprob) || pctAprob < 50 || pctAprob > 100) {
          throw new HttpError(400, 'El porcentaje mínimo de aprobación debe estar entre 50% y 100%.');
        }
        const requisitos =
          body.requisitos_aprobacion !== undefined
            ? cleanText(body.requisitos_aprobacion, 2000)
            : cur.requisitos_aprobacion;
        const activa = body.activa !== undefined ? Boolean(body.activa) : cur.activa;

        const upd = await client.query(
          `UPDATE convocatoria
              SET codigo = $1, nombre = $2, fecha_inicio = $3, fecha_cierre = $4,
                  porcentaje_minimo_aprobacion = $5, requisitos_aprobacion = $6, activa = $7
            WHERE id_convocatoria = $8
            RETURNING *`,
          [codigo, nombre, fechaInicio, fechaCierre, pctAprob, requisitos, activa, idConvocatoria]
        );

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'ACTUALIZAR_CONVOCATORIA',
          entidad: 'convocatoria',
          entidadId: idConvocatoria,
          detalle: `Convocatoria actualizada: ${codigo} (${fechaInicio} al ${fechaCierre}).`,
        });
        return upd.rows[0];
      });

      return jsonResponse(200, { cohort }, renewedToken);
    }

    // ==================================================================
    // 3. CURSOS PREPARATORIOS (/api/courses)
    // ==================================================================
    if (method === 'GET' && path === '/api/courses') {
      const conditions = [];
      const params = [];
      if (qs.cohortId) {
        params.push(assertUuid(qs.cohortId, 'cohortId'));
        conditions.push(`cp.id_convocatoria = $${params.length}`);
      }
      if (qs.programId) {
        params.push(assertUuid(qs.programId, 'programId'));
        conditions.push(`c.id_programa = $${params.length}`);
      }
      if (qs.active === 'true' || user.rol_codigo === 'POSTULANTE') {
        conditions.push(`cp.activo = TRUE AND c.activa = TRUE AND p.activo = TRUE`);
      }
      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT cp.*,
                c.codigo AS convocatoria_codigo, c.nombre AS convocatoria_nombre,
                c.fecha_inicio AS convocatoria_inicio, c.fecha_cierre AS convocatoria_cierre,
                c.porcentaje_minimo_aprobacion, c.requisitos_aprobacion,
                p.id_programa, p.codigo AS programa_codigo, p.nombre AS programa_nombre, p.facultad,
                COALESCE(act.suma_ponderaciones, 0)::numeric(6,2) AS suma_ponderaciones,
                COALESCE(act.total_actividades, 0)::int AS total_actividades,
                COALESCE(ins.total_inscritos, 0)::int AS total_inscritos
           FROM curso_preparatorio cp
           JOIN convocatoria c ON c.id_convocatoria = cp.id_convocatoria
           JOIN programa_maestria p ON p.id_programa = c.id_programa
           LEFT JOIN (
             SELECT id_curso, SUM(ponderacion_pct) AS suma_ponderaciones, COUNT(*) AS total_actividades
               FROM actividad
              GROUP BY id_curso
           ) act ON act.id_curso = cp.id_curso
           LEFT JOIN (
             SELECT id_curso, COUNT(*) AS total_inscritos
               FROM inscripcion
              GROUP BY id_curso
           ) ins ON ins.id_curso = cp.id_curso
           ${whereSql}
          ORDER BY cp.fecha_limite ASC, cp.nombre ASC`,
        params
      );

      const courses = res.rows.map((r) => {
        const sum = Number(r.suma_ponderaciones || 0);
        return {
          ...r,
          suma_ponderaciones: sum,
          ponderacion_completa: Math.abs(sum - 100) < 0.01,
          advertencia_ponderacion:
            Math.abs(sum - 100) < 0.01
              ? null
              : `La suma actual de ponderaciones es ${sum}% (pendiente ${Math.max(0, 100 - sum)}% para completar 100%).`,
        };
      });

      return jsonResponse(200, { courses }, renewedToken);
    }

    if (method === 'POST' && path === '/api/courses') {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const body = parseBody(event);
      const idConvocatoria = assertUuid(body.id_convocatoria, 'id_convocatoria');
      const codigo = cleanText(body.codigo, 30).toUpperCase();
      const nombre = cleanText(body.nombre, 180);
      const descripcion = cleanText(body.descripcion, 2000);
      const fechaLimite = assertIsoDate(body.fecha_limite, 'fecha_limite');
      const plazoMax = Number(body.plazo_maximo_dias ?? 45);
      if (!Number.isInteger(plazoMax) || plazoMax < 1 || plazoMax > 365) {
        throw new HttpError(400, 'El plazo máximo en días debe ser un entero entre 1 y 365.');
      }

      const course = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO curso_preparatorio (
            id_convocatoria, codigo, nombre, descripcion, fecha_limite, plazo_maximo_dias, activo, creado_por
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING *`,
          [
            idConvocatoria,
            codigo,
            nombre,
            descripcion,
            fechaLimite,
            plazoMax,
            body.activo !== false,
            user.id_usuario,
          ]
        );
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'CREAR_CURSO',
          entidad: 'curso_preparatorio',
          entidadId: ins.rows[0].id_curso,
          detalle: `Curso preparatorio creado: ${codigo} — ${nombre} (fecha límite ${fechaLimite}).`,
        });
        return ins.rows[0];
      });

      return jsonResponse(201, { course }, renewedToken);
    }

    const courseMatch = path.match(/^\/api\/courses\/([^/]+)$/);
    if (method === 'PUT' && courseMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const idCurso = assertUuid(courseMatch[1], 'id');
      const body = parseBody(event);

      const course = await withTransaction(async (client) => {
        const curRes = await client.query(
          `SELECT * FROM curso_preparatorio WHERE id_curso = $1`,
          [idCurso]
        );
        if (curRes.rowCount === 0) {
          throw new HttpError(404, 'Curso preparatorio no encontrado.');
        }
        const cur = curRes.rows[0];
        const codigo = body.codigo !== undefined ? cleanText(body.codigo, 30).toUpperCase() : cur.codigo;
        const nombre = body.nombre !== undefined ? cleanText(body.nombre, 180) : cur.nombre;
        const descripcion =
          body.descripcion !== undefined ? cleanText(body.descripcion, 2000) : cur.descripcion;
        const fechaLimite =
          body.fecha_limite !== undefined
            ? assertIsoDate(body.fecha_limite, 'fecha_limite')
            : String(cur.fecha_limite).slice(0, 10);
        const plazoMax =
          body.plazo_maximo_dias !== undefined
            ? Number(body.plazo_maximo_dias)
            : Number(cur.plazo_maximo_dias);
        if (!Number.isInteger(plazoMax) || plazoMax < 1 || plazoMax > 365) {
          throw new HttpError(400, 'El plazo máximo en días debe ser un entero entre 1 y 365.');
        }
        const activo = body.activo !== undefined ? Boolean(body.activo) : cur.activo;

        const upd = await client.query(
          `UPDATE curso_preparatorio
              SET codigo = $1, nombre = $2, descripcion = $3,
                  fecha_limite = $4, plazo_maximo_dias = $5, activo = $6
            WHERE id_curso = $7
            RETURNING *`,
          [codigo, nombre, descripcion, fechaLimite, plazoMax, activo, idCurso]
        );
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'ACTUALIZAR_CURSO',
          entidad: 'curso_preparatorio',
          entidadId: idCurso,
          detalle: `Curso actualizado: ${codigo} — ${nombre} (límite ${fechaLimite}).`,
        });
        return upd.rows[0];
      });

      return jsonResponse(200, { course }, renewedToken);
    }

    // ==================================================================
    // 4. ACTIVIDADES Y PONDERACIONES (/api/activities y /api/courses/{id}/activities)
    //    Valida suma <= 100% y advierte explícitamente si no cierra en 100%
    // ==================================================================
    if (method === 'GET' && path === '/api/activities') {
      const params = [];
      let whereSql = '';
      if (qs.courseId) {
        params.push(assertUuid(qs.courseId, 'courseId'));
        whereSql = `WHERE a.id_curso = $1`;
      }
      const res = await query(
        `SELECT a.*, cp.codigo AS curso_codigo, cp.nombre AS curso_nombre
           FROM actividad a
           JOIN curso_preparatorio cp ON cp.id_curso = a.id_curso
           ${whereSql}
          ORDER BY a.id_curso ASC, a.orden ASC, a.fecha_limite ASC`,
        params
      );

      let summary = null;
      if (qs.courseId) {
        summary = await getCourseWeightSummary({ query }, qs.courseId);
      }

      return jsonResponse(200, { activities: res.rows, summary }, renewedToken);
    }

    if (method === 'POST' && path === '/api/activities') {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const body = parseBody(event);
      const idCurso = assertUuid(body.id_curso, 'id_curso');
      const titulo = cleanText(body.titulo, 180);
      const descripcion = cleanText(body.descripcion, 2000);
      const tipo = cleanText(body.tipo, 30);
      if (titulo.length < 3) {
        throw new HttpError(400, 'El título de la actividad debe tener al menos 3 caracteres.');
      }
      if (!ALLOWED_ACTIVITY_TYPES.includes(tipo)) {
        throw new HttpError(400, `Tipo inválido. Permitidos: ${ALLOWED_ACTIVITY_TYPES.join(', ')}.`);
      }
      const ponderacion = parseWeight(body.ponderacion_pct);
      const fechaLimite = assertIsoDate(body.fecha_limite, 'fecha_limite');
      const obligatoria = body.obligatoria !== false;
      const orden = Number(body.orden ?? 1);

      const { activity, summary } = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO actividad (
            id_curso, titulo, descripcion, tipo, ponderacion_pct,
            fecha_limite, obligatoria, orden, creado_por
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING *`,
          [
            idCurso,
            titulo,
            descripcion,
            tipo,
            ponderacion,
            fechaLimite,
            obligatoria,
            Math.max(1, Math.min(100, Math.round(orden))),
            user.id_usuario,
          ]
        );
        const sumInfo = await getCourseWeightSummary(client, idCurso);
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'CREAR_ACTIVIDAD',
          entidad: 'actividad',
          entidadId: ins.rows[0].id_actividad,
          detalle: `Actividad "${titulo}" (${tipo}, ${ponderacion}%) creada. Suma curso: ${sumInfo.suma_ponderaciones}%.`,
        });
        return { activity: ins.rows[0], summary: sumInfo };
      });

      return jsonResponse(201, { activity, summary }, renewedToken);
    }

    const actMatch = path.match(/^\/api\/activities\/([^/]+)$/);
    if (method === 'PUT' && actMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const idActividad = assertUuid(actMatch[1], 'id');
      const body = parseBody(event);

      const { activity, summary } = await withTransaction(async (client) => {
        const curRes = await client.query(`SELECT * FROM actividad WHERE id_actividad = $1`, [
          idActividad,
        ]);
        if (curRes.rowCount === 0) {
          throw new HttpError(404, 'Actividad no encontrada.');
        }
        const cur = curRes.rows[0];
        const titulo = body.titulo !== undefined ? cleanText(body.titulo, 180) : cur.titulo;
        const descripcion =
          body.descripcion !== undefined ? cleanText(body.descripcion, 2000) : cur.descripcion;
        const tipo = body.tipo !== undefined ? cleanText(body.tipo, 30) : cur.tipo;
        if (!ALLOWED_ACTIVITY_TYPES.includes(tipo)) {
          throw new HttpError(400, `Tipo inválido. Permitidos: ${ALLOWED_ACTIVITY_TYPES.join(', ')}.`);
        }
        const ponderacion =
          body.ponderacion_pct !== undefined
            ? parseWeight(body.ponderacion_pct)
            : Number(cur.ponderacion_pct);
        const fechaLimite =
          body.fecha_limite !== undefined
            ? assertIsoDate(body.fecha_limite, 'fecha_limite')
            : String(cur.fecha_limite).slice(0, 10);
        const obligatoria =
          body.obligatoria !== undefined ? Boolean(body.obligatoria) : Boolean(cur.obligatoria);
        const orden = body.orden !== undefined ? Number(body.orden) : Number(cur.orden);

        const upd = await client.query(
          `UPDATE actividad
              SET titulo = $1, descripcion = $2, tipo = $3, ponderacion_pct = $4,
                  fecha_limite = $5, obligatoria = $6, orden = $7
            WHERE id_actividad = $8
            RETURNING *`,
          [
            titulo,
            descripcion,
            tipo,
            ponderacion,
            fechaLimite,
            obligatoria,
            Math.max(1, Math.min(100, Math.round(orden))),
            idActividad,
          ]
        );
        const sumInfo = await getCourseWeightSummary(client, cur.id_curso);
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'ACTUALIZAR_ACTIVIDAD',
          entidad: 'actividad',
          entidadId: idActividad,
          detalle: `Actividad "${titulo}" actualizada (${ponderacion}%). Suma curso: ${sumInfo.suma_ponderaciones}%.`,
        });
        return { activity: upd.rows[0], summary: sumInfo };
      });

      return jsonResponse(200, { activity, summary }, renewedToken);
    }

    if (method === 'DELETE' && actMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const idActividad = assertUuid(actMatch[1], 'id');

      const summary = await withTransaction(async (client) => {
        const curRes = await client.query(
          `SELECT id_curso, titulo FROM actividad WHERE id_actividad = $1`,
          [idActividad]
        );
        if (curRes.rowCount === 0) {
          throw new HttpError(404, 'Actividad no encontrada.');
        }
        const evRes = await client.query(
          `SELECT COUNT(*)::int AS total FROM evidencia WHERE id_actividad = $1`,
          [idActividad]
        );
        if (evRes.rows[0].total > 0) {
          throw new HttpError(
            409,
            'No se puede eliminar una actividad que ya tiene evidencias cargadas por postulantes.'
          );
        }

        await client.query(`DELETE FROM actividad WHERE id_actividad = $1`, [idActividad]);
        const sumInfo = await getCourseWeightSummary(client, curRes.rows[0].id_curso);

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'ELIMINAR_ACTIVIDAD',
          entidad: 'actividad',
          entidadId: idActividad,
          detalle: `Actividad "${curRes.rows[0].titulo}" eliminada. Suma curso: ${sumInfo.suma_ponderaciones}%.`,
        });
        return sumInfo;
      });

      return jsonResponse(200, { deleted: true, summary }, renewedToken);
    }

    // Reemplazo/actualización transaccional en bloque de actividades de un curso
    const batchMatch = path.match(/^\/api\/courses\/([^/]+)\/activities$/);
    if (method === 'PUT' && batchMatch) {
      requireRoles(user, ['ADMIN', 'COORDINADOR']);
      const idCurso = assertUuid(batchMatch[1], 'id');
      const body = parseBody(event);
      const items = Array.isArray(body.activities) ? body.activities : null;
      if (!items || items.length === 0) {
        throw new HttpError(400, 'Debe enviar al menos una actividad para el curso.');
      }

      let totalWeight = 0;
      const sanitized = items.map((item, idx) => {
        const titulo = cleanText(item.titulo, 180);
        const tipo = cleanText(item.tipo, 30);
        if (titulo.length < 3) {
          throw new HttpError(400, `Actividad #${idx + 1}: el título debe tener al menos 3 caracteres.`);
        }
        if (!ALLOWED_ACTIVITY_TYPES.includes(tipo)) {
          throw new HttpError(400, `Actividad #${idx + 1}: tipo inválido.`);
        }
        const w = parseWeight(item.ponderacion_pct);
        totalWeight = Math.round((totalWeight + w) * 100) / 100;
        return {
          id_actividad: item.id_actividad ? assertUuid(item.id_actividad, 'id_actividad') : null,
          titulo,
          descripcion: cleanText(item.descripcion, 2000),
          tipo,
          ponderacion_pct: w,
          fecha_limite: assertIsoDate(item.fecha_limite, 'fecha_limite'),
          obligatoria: item.obligatoria !== false,
          orden: Math.max(1, Math.min(100, Number(item.orden ?? idx + 1))),
        };
      });

      if (totalWeight > 100) {
        throw new HttpError(
          400,
          `La suma de ponderaciones (${totalWeight}%) excede el 100% permitido.`
        );
      }

      const result = await withTransaction(async (client) => {
        // Primero bajar temporalmente ponderaciones existentes a valores mínimos si reordenamos para no disparar tope en medio del loop
        const existingRes = await client.query(
          `SELECT id_actividad FROM actividad WHERE id_curso = $1`,
          [idCurso]
        );
        const keepIds = new Set(sanitized.filter((a) => a.id_actividad).map((a) => a.id_actividad));
        for (const row of existingRes.rows) {
          if (!keepIds.has(row.id_actividad)) {
            const evCheck = await client.query(
              `SELECT COUNT(*)::int AS total FROM evidencia WHERE id_actividad = $1`,
              [row.id_actividad]
            );
            if (evCheck.rows[0].total > 0) {
              throw new HttpError(
                409,
                'No es posible quitar una actividad que ya registra evidencias cargadas.'
              );
            }
            await client.query(`DELETE FROM actividad WHERE id_actividad = $1`, [row.id_actividad]);
          }
        }

        // Reducir temporalmente las existentes conservadas para evitar choque transitorio del trigger de 100%
        if (keepIds.size > 0) {
          await client.query(
            `UPDATE actividad SET ponderacion_pct = 0.01 WHERE id_curso = $1`,
            [idCurso]
          );
        }

        const saved = [];
        for (const act of sanitized) {
          if (act.id_actividad) {
            const upd = await client.query(
              `UPDATE actividad
                  SET titulo = $1, descripcion = $2, tipo = $3, ponderacion_pct = $4,
                      fecha_limite = $5, obligatoria = $6, orden = $7
                WHERE id_actividad = $8 AND id_curso = $9
                RETURNING *`,
              [
                act.titulo,
                act.descripcion,
                act.tipo,
                act.ponderacion_pct,
                act.fecha_limite,
                act.obligatoria,
                act.orden,
                act.id_actividad,
                idCurso,
              ]
            );
            if (upd.rowCount > 0) saved.push(upd.rows[0]);
          } else {
            const ins = await client.query(
              `INSERT INTO actividad (
                id_curso, titulo, descripcion, tipo, ponderacion_pct,
                fecha_limite, obligatoria, orden, creado_por
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
              RETURNING *`,
              [
                idCurso,
                act.titulo,
                act.descripcion,
                act.tipo,
                act.ponderacion_pct,
                act.fecha_limite,
                act.obligatoria,
                act.orden,
                user.id_usuario,
              ]
            );
            saved.push(ins.rows[0]);
          }
        }

        const summary = await getCourseWeightSummary(client, idCurso);
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'CONFIGURAR_ACTIVIDADES_CURSO',
          entidad: 'curso_preparatorio',
          entidadId: idCurso,
          detalle: `Se guardaron ${saved.length} actividades en el curso (suma ponderaciones: ${summary.suma_ponderaciones}%).`,
        });

        return { activities: saved, summary };
      });

      return jsonResponse(200, result, renewedToken);
    }

    throw new HttpError(404, `Ruta no encontrada: ${method} ${path}`);
  } catch (err) {
    return handleError(err);
  }
};
