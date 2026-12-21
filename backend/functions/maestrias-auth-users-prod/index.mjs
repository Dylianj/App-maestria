import {
  query,
  withTransaction,
  recordAudit,
  sendAndLogNotification,
} from '/opt/nodejs/src/db.mjs';
import {
  BOOTSTRAP_SENTINEL,
  SESSION_TTL_SECONDS,
  isBootstrapRequired,
  hashPassword,
  verifyPassword,
  signJwt,
  authenticateRequest,
  requireRoles,
  getBootstrapState,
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
  assertEmail,
  cleanText,
} from '/opt/nodejs/src/http.mjs';

const VALID_CAMPUSES = ['Quito', 'Guayaquil', 'Loja', 'En línea'];
const CONTACT_TYPES = [
  'Llamada telefónica',
  'Correo electrónico',
  'WhatsApp',
  'Videoconferencia',
  'Reunión presencial',
];
const FOLLOWUP_RESULTS = [
  'Contactado efectivo',
  'Compromiso adquirido',
  'Sin respuesta',
  'Caso regularizado',
  'Escalado a Coordinación',
];
const CASE_STATUSES = [
  'Abierto',
  'En monitoreo',
  'En riesgo',
  'Cerrado — Aprobado',
  'Cerrado — Desistimiento',
];
const ENROLLMENT_STATUSES = ['En curso', 'Aprobado', 'No aprobado', 'Retirado'];
const ACTIVITY_TYPES = ['Certificado PDF', 'Proyecto'];

function assertCampus(value) {
  const campus = cleanText(value || 'Quito', 30);
  if (!VALID_CAMPUSES.includes(campus)) {
    throw new HttpError(400, `Sede inválida. Opciones válidas: ${VALID_CAMPUSES.join(', ')}.`);
  }
  return campus;
}

async function fetchFullUserById(executor, userId) {
  const res = await executor.query(
    `SELECT u.id_usuario, u.correo, u.nombre_completo, u.sede, u.activo,
            u.requiere_cambio_clave, u.ultimo_acceso_en, u.creado_en,
            r.id_rol, r.codigo AS rol_codigo, r.nombre AS rol_nombre,
            p.documento_identidad, p.telefono, p.ciudad, p.titulo_pregrado,
            p.s3_key_documento_identidad, p.s3_key_titulo_pregrado,
            p.s3_key_hoja_vida, p.perfil_completo
       FROM usuario u
       JOIN rol r ON r.id_rol = u.id_rol
       LEFT JOIN postulante_perfil p ON p.id_usuario = u.id_usuario
      WHERE u.id_usuario = $1`,
    [userId]
  );
  return res.rows[0] || null;
}

function formatUserResponse(row) {
  if (!row) return null;
  return {
    id_usuario: row.id_usuario,
    correo: row.correo,
    nombre_completo: row.nombre_completo,
    sede: row.sede,
    activo: row.activo,
    requiere_cambio_clave: row.requiere_cambio_clave,
    ultimo_acceso_en: row.ultimo_acceso_en,
    creado_en: row.creado_en,
    id_rol: row.id_rol,
    rol_codigo: row.rol_codigo,
    rol_nombre: row.rol_nombre,
    perfil:
      row.rol_codigo === 'POSTULANTE' || row.documento_identidad !== null
        ? {
            documento_identidad: row.documento_identidad || '',
            telefono: row.telefono || '',
            ciudad: row.ciudad || 'Quito',
            titulo_pregrado: row.titulo_pregrado || '',
            s3_key_documento_identidad: row.s3_key_documento_identidad || null,
            s3_key_titulo_pregrado: row.s3_key_titulo_pregrado || null,
            s3_key_hoja_vida: row.s3_key_hoja_vida || null,
            perfil_completo: Boolean(row.perfil_completo),
          }
        : null,
  };
}

function computeProfileCompleteness(profile) {
  return Boolean(
    cleanText(profile.documento_identidad, 30).length >= 5 &&
      cleanText(profile.telefono, 30).length >= 7 &&
      cleanText(profile.ciudad, 80).length >= 2 &&
      cleanText(profile.titulo_pregrado, 180).length >= 3
  );
}

export const handler = async (event) => {
  const method = getMethod(event);
  const path = getPath(event);

  if (method === 'OPTIONS') {
    return jsonResponse(204, {});
  }

  try {
    // ------------------------------------------------------------------
    // 1. CATÁLOGOS DINÁMICOS (GET /api/catalogs) — Roles desde tabla rol
    // ------------------------------------------------------------------
    if (method === 'GET' && path === '/api/catalogs') {
      const rolesRes = await query(
        `SELECT id_rol, codigo, nombre, descripcion
           FROM rol
          WHERE activo = TRUE
          ORDER BY id_rol ASC`
      );
      const bootstrap = await getBootstrapState();
      return jsonResponse(200, {
        roles: rolesRes.rows,
        sedes: VALID_CAMPUSES,
        tiposContacto: CONTACT_TYPES,
        resultadosSeguimiento: FOLLOWUP_RESULTS,
        estadosCaso: CASE_STATUSES,
        estadosInscripcion: ENROLLMENT_STATUSES,
        tiposActividad: ACTIVITY_TYPES,
        bootstrapRequired: bootstrap.bootstrapRequired,
      });
    }

    // ------------------------------------------------------------------
    // 2. ESTADO DE BOOTSTRAP ÚNICO (GET /api/auth/bootstrap-status)
    // ------------------------------------------------------------------
    if (method === 'GET' && path === '/api/auth/bootstrap-status') {
      const state = await getBootstrapState();
      return jsonResponse(200, state);
    }

    // ------------------------------------------------------------------
    // 3. BOOTSTRAP INICIAL DEL ADMINISTRADOR (POST /api/auth/bootstrap-admin)
    //    Solo opera mientras ningún Administrador tenga contraseña inicializada.
    // ------------------------------------------------------------------
    if (method === 'POST' && path === '/api/auth/bootstrap-admin') {
      const body = parseBody(event);
      const password = String(body.password || '');
      const correoSolicitado = body.correo ? assertEmail(body.correo) : null;
      const nombreSolicitado = body.nombre_completo ? cleanText(body.nombre_completo, 150) : null;

      const result = await withTransaction(async (client) => {
        // Bloqueo transaccional para evitar carrera de doble bootstrap
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('uide_admin_bootstrap_lock'))`);

        const adminsRes = await client.query(
          `SELECT u.id_usuario, u.correo, u.nombre_completo, u.password_hash, u.sede,
                  r.id_rol, r.codigo AS rol_codigo, r.nombre AS rol_nombre
             FROM usuario u
             JOIN rol r ON r.id_rol = u.id_rol
            WHERE r.codigo = 'ADMIN' AND u.activo = TRUE
            ORDER BY u.creado_en ASC`
        );

        const alreadyInitialized = adminsRes.rows.some(
          (row) => !isBootstrapRequired(row.password_hash)
        );
        if (alreadyInitialized) {
          throw new HttpError(
            409,
            'El administrador inicial ya fue configurado. Inicie sesión con sus credenciales.'
          );
        }

        const passwordHash = hashPassword(password);
        let adminRow = adminsRes.rows.find((row) => isBootstrapRequired(row.password_hash));

        if (adminRow) {
          if (correoSolicitado && correoSolicitado !== adminRow.correo) {
            throw new HttpError(
              400,
              `El correo debe coincidir con el administrador sembrado (${adminRow.correo}).`
            );
          }
          const updateRes = await client.query(
            `UPDATE usuario
                SET password_hash = $1,
                    nombre_completo = COALESCE($2, nombre_completo),
                    requiere_cambio_clave = FALSE,
                    ultimo_acceso_en = NOW()
              WHERE id_usuario = $3
              RETURNING id_usuario`,
            [passwordHash, nombreSolicitado || null, adminRow.id_usuario]
          );
          adminRow = await fetchFullUserById(client, updateRes.rows[0].id_usuario);
        } else {
          if (!correoSolicitado || !nombreSolicitado) {
            throw new HttpError(
              400,
              'Debe indicar correo y nombre_completo para crear el administrador inicial.'
            );
          }
          const rolRes = await client.query(`SELECT id_rol FROM rol WHERE codigo = 'ADMIN'`);
          if (rolRes.rowCount === 0) {
            throw new HttpError(500, 'El catálogo de roles no está inicializado en PostgreSQL.');
          }
          const ins = await client.query(
            `INSERT INTO usuario (id_rol, correo, nombre_completo, password_hash, sede, activo)
             VALUES ($1, $2, $3, $4, 'Quito', TRUE)
             RETURNING id_usuario`,
            [rolRes.rows[0].id_rol, correoSolicitado, nombreSolicitado, passwordHash]
          );
          adminRow = await fetchFullUserById(client, ins.rows[0].id_usuario);
        }

        await recordAudit(client, {
          idActor: adminRow.id_usuario,
          nombreActor: adminRow.nombre_completo,
          rolActor: adminRow.rol_nombre,
          accion: 'BOOTSTRAP_ADMIN',
          entidad: 'usuario',
          entidadId: adminRow.id_usuario,
          detalle: `Contraseña inicial configurada para el administrador ${adminRow.correo}.`,
        });

        return adminRow;
      });

      const token = signJwt(result, SESSION_TTL_SECONDS);
      return jsonResponse(
        200,
        {
          token,
          expiresInSeconds: SESSION_TTL_SECONDS,
          user: formatUserResponse(result),
        },
        token
      );
    }

    // ------------------------------------------------------------------
    // 4. AUTO-REGISTRO PÚBLICO DE POSTULANTE (POST /api/auth/register)
    // ------------------------------------------------------------------
    if (method === 'POST' && path === '/api/auth/register') {
      const body = parseBody(event);
      const correo = assertEmail(body.correo);
      const nombreCompleto = cleanText(body.nombre_completo, 150);
      if (nombreCompleto.length < 3) {
        throw new HttpError(400, 'El nombre completo debe tener al menos 3 caracteres.');
      }
      const passwordHash = hashPassword(String(body.password || ''));
      const sede = assertCampus(body.sede || 'Quito');
      const documentoIdentidad = cleanText(body.documento_identidad, 30) || null;
      const telefono = cleanText(body.telefono, 30);
      const ciudad = cleanText(body.ciudad || sede, 80);
      const tituloPregrado = cleanText(body.titulo_pregrado, 180);

      const createdUser = await withTransaction(async (client) => {
        const dupRes = await client.query(
          `SELECT id_usuario FROM usuario WHERE lower(correo) = lower($1)`,
          [correo]
        );
        if (dupRes.rowCount > 0) {
          throw new HttpError(409, 'Ya existe una cuenta registrada con ese correo electrónico.');
        }

        const rolRes = await client.query(
          `SELECT id_rol, codigo, nombre FROM rol WHERE codigo = 'POSTULANTE' AND activo = TRUE`
        );
        if (rolRes.rowCount === 0) {
          throw new HttpError(500, 'El rol Postulante no está habilitado en el catálogo.');
        }

        const userIns = await client.query(
          `INSERT INTO usuario (id_rol, correo, nombre_completo, password_hash, sede, activo, ultimo_acceso_en)
           VALUES ($1, $2, $3, $4, $5, TRUE, NOW())
           RETURNING id_usuario`,
          [rolRes.rows[0].id_rol, correo, nombreCompleto, passwordHash, sede]
        );
        const idUsuario = userIns.rows[0].id_usuario;

        const perfilCompleto = computeProfileCompleteness({
          documento_identidad: documentoIdentidad || '',
          telefono,
          ciudad,
          titulo_pregrado: tituloPregrado,
        });

        await client.query(
          `INSERT INTO postulante_perfil (
            id_usuario, documento_identidad, telefono, ciudad, titulo_pregrado, perfil_completo
          ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [idUsuario, documentoIdentidad, telefono, ciudad, tituloPregrado, perfilCompleto]
        );

        const fullUser = await fetchFullUserById(client, idUsuario);

        await recordAudit(client, {
          idActor: idUsuario,
          nombreActor: nombreCompleto,
          rolActor: 'Postulante',
          idPostulanteAfectado: idUsuario,
          accion: 'REGISTRO_POSTULANTE',
          entidad: 'usuario',
          entidadId: idUsuario,
          detalle: `Nuevo postulante registrado (${correo}, sede ${sede}).`,
        });

        await sendAndLogNotification(client, {
          idDestinatario: idUsuario,
          correoDestinatario: correo,
          tipoEvento: 'REGISTRO',
          asunto: 'Bienvenido a Cursos Preparatorios de Maestrías — UIDE',
          cuerpo: `Estimado/a ${nombreCompleto},\n\nSu cuenta en la Plataforma de Cursos Preparatorios de Maestrías de la UIDE ha sido creada correctamente. Complete su perfil, cargue sus documentos personales e inscríbase en el curso preparatorio correspondiente.\n\nDirección de Posgrados — UIDE.`,
        });

        return fullUser;
      });

      const token = signJwt(createdUser, SESSION_TTL_SECONDS);
      return jsonResponse(
        201,
        {
          token,
          expiresInSeconds: SESSION_TTL_SECONDS,
          user: formatUserResponse(createdUser),
        },
        token
      );
    }

    // ------------------------------------------------------------------
    // 5. INICIO DE SESIÓN (POST /api/auth/login)
    // ------------------------------------------------------------------
    if (method === 'POST' && path === '/api/auth/login') {
      const body = parseBody(event);
      const correo = assertEmail(body.correo);
      const password = String(body.password || '');

      const res = await query(
        `SELECT u.id_usuario, u.correo, u.nombre_completo, u.password_hash, u.sede,
                u.activo, u.requiere_cambio_clave,
                r.id_rol, r.codigo AS rol_codigo, r.nombre AS rol_nombre
           FROM usuario u
           JOIN rol r ON r.id_rol = u.id_rol
          WHERE lower(u.correo) = lower($1)`,
        [correo]
      );

      if (res.rowCount === 0) {
        throw new HttpError(401, 'Credenciales incorrectas.');
      }

      const row = res.rows[0];
      if (!row.activo) {
        throw new HttpError(403, 'Su cuenta está desactivada. Contacte al Administrador.');
      }

      if (isBootstrapRequired(row.password_hash)) {
        if (row.rol_codigo === 'ADMIN') {
          throw new HttpError(
            403,
            'La cuenta administradora inicial requiere configurar su contraseña mediante el asistente de inicialización.',
            'BOOTSTRAP_REQUIRED'
          );
        }
        throw new HttpError(
          403,
          'Su cuenta aún no tiene una contraseña asignada. Solicite al Administrador asignar una contraseña inicial.',
          'PASSWORD_NOT_INITIALIZED'
        );
      }

      if (!verifyPassword(password, row.password_hash)) {
        throw new HttpError(401, 'Credenciales incorrectas.');
      }

      await query(`UPDATE usuario SET ultimo_acceso_en = NOW() WHERE id_usuario = $1`, [
        row.id_usuario,
      ]);

      const fullUser = await fetchFullUserById({ query }, row.id_usuario);
      const token = signJwt(fullUser, SESSION_TTL_SECONDS);

      await recordAudit(null, {
        idActor: fullUser.id_usuario,
        nombreActor: fullUser.nombre_completo,
        rolActor: fullUser.rol_nombre,
        accion: 'INICIO_SESION',
        entidad: 'usuario',
        entidadId: fullUser.id_usuario,
        detalle: `Inicio de sesión exitoso (${fullUser.rol_nombre}).`,
      });

      return jsonResponse(
        200,
        {
          token,
          expiresInSeconds: SESSION_TTL_SECONDS,
          user: formatUserResponse(fullUser),
        },
        token
      );
    }

    // ==================================================================
    // RUTAS AUTENTICADAS A PARTIR DE AQUÍ
    // ==================================================================
    const { user, renewedToken } = await authenticateRequest(event);

    // ------------------------------------------------------------------
    // 6. RENOVAR SESIÓN (POST /api/auth/refresh) Y PERFIL ACTUAL (GET /api/auth/me)
    // ------------------------------------------------------------------
    if (method === 'POST' && path === '/api/auth/refresh') {
      const fullUser = await fetchFullUserById({ query }, user.id_usuario);
      return jsonResponse(
        200,
        {
          token: renewedToken,
          expiresInSeconds: SESSION_TTL_SECONDS,
          user: formatUserResponse(fullUser),
        },
        renewedToken
      );
    }

    if (method === 'GET' && path === '/api/auth/me') {
      const fullUser = await fetchFullUserById({ query }, user.id_usuario);
      return jsonResponse(200, { user: formatUserResponse(fullUser) }, renewedToken);
    }

    // ------------------------------------------------------------------
    // 7. ACTUALIZAR PERFIL PROPIO (PUT /api/auth/profile)
    // ------------------------------------------------------------------
    if (method === 'PUT' && path === '/api/auth/profile') {
      const body = parseBody(event);
      const nombreCompleto =
        body.nombre_completo !== undefined
          ? cleanText(body.nombre_completo, 150)
          : user.nombre_completo;
      if (nombreCompleto.length < 3) {
        throw new HttpError(400, 'El nombre completo debe tener al menos 3 caracteres.');
      }
      const sede = body.sede !== undefined ? assertCampus(body.sede) : user.sede;

      const updated = await withTransaction(async (client) => {
        await client.query(
          `UPDATE usuario
              SET nombre_completo = $1,
                  sede = $2
            WHERE id_usuario = $3`,
          [nombreCompleto, sede, user.id_usuario]
        );

        if (user.rol_codigo === 'POSTULANTE') {
          const existingRes = await client.query(
            `SELECT documento_identidad, telefono, ciudad, titulo_pregrado
               FROM postulante_perfil
              WHERE id_usuario = $1`,
            [user.id_usuario]
          );
          const current = existingRes.rows[0] || {};
          const docId =
            body.documento_identidad !== undefined
              ? cleanText(body.documento_identidad, 30) || null
              : current.documento_identidad || null;
          const telefono =
            body.telefono !== undefined ? cleanText(body.telefono, 30) : current.telefono || '';
          const ciudad =
            body.ciudad !== undefined ? cleanText(body.ciudad, 80) : current.ciudad || sede;
          const tituloPregrado =
            body.titulo_pregrado !== undefined
              ? cleanText(body.titulo_pregrado, 180)
              : current.titulo_pregrado || '';

          const perfilCompleto = computeProfileCompleteness({
            documento_identidad: docId || '',
            telefono,
            ciudad,
            titulo_pregrado: tituloPregrado,
          });

          await client.query(
            `INSERT INTO postulante_perfil (
              id_usuario, documento_identidad, telefono, ciudad, titulo_pregrado, perfil_completo
            ) VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (id_usuario) DO UPDATE SET
              documento_identidad = EXCLUDED.documento_identidad,
              telefono = EXCLUDED.telefono,
              ciudad = EXCLUDED.ciudad,
              titulo_pregrado = EXCLUDED.titulo_pregrado,
              perfil_completo = EXCLUDED.perfil_completo`,
            [user.id_usuario, docId, telefono, ciudad, tituloPregrado, perfilCompleto]
          );
        }

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: nombreCompleto,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: user.rol_codigo === 'POSTULANTE' ? user.id_usuario : null,
          accion: 'ACTUALIZAR_PERFIL',
          entidad: 'usuario',
          entidadId: user.id_usuario,
          detalle: `Perfil actualizado por el propio usuario (${user.correo}).`,
        });

        return fetchFullUserById(client, user.id_usuario);
      });

      return jsonResponse(200, { user: formatUserResponse(updated) }, renewedToken);
    }

    // ------------------------------------------------------------------
    // 8. CAMBIO DE CONTRASEÑA PROPIA (PUT /api/auth/password)
    // ------------------------------------------------------------------
    if (method === 'PUT' && path === '/api/auth/password') {
      const body = parseBody(event);
      const currentPassword = String(body.current_password || '');
      const newPassword = String(body.new_password || '');

      const pwdRes = await query(`SELECT password_hash FROM usuario WHERE id_usuario = $1`, [
        user.id_usuario,
      ]);
      if (!verifyPassword(currentPassword, pwdRes.rows[0]?.password_hash)) {
        throw new HttpError(400, 'La contraseña actual ingresada no es correcta.');
      }

      const newHash = hashPassword(newPassword);
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE usuario
              SET password_hash = $1,
                  requiere_cambio_clave = FALSE
            WHERE id_usuario = $2`,
          [newHash, user.id_usuario]
        );
        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          accion: 'CAMBIAR_CONTRASENA',
          entidad: 'usuario',
          entidadId: user.id_usuario,
          detalle: 'El usuario actualizó su contraseña de acceso.',
        });
      });

      return jsonResponse(200, { message: 'Contraseña actualizada correctamente.' }, renewedToken);
    }

    // ------------------------------------------------------------------
    // 9. LISTAR USUARIOS (GET /api/users) — RBAC:
    //    - ADMIN: todos los usuarios
    //    - COORDINADOR: tutores, coordinadores y postulantes (para asignar tutores/programas)
    //    - TUTOR: solo postulantes asignados a su id_usuario
    // ------------------------------------------------------------------
    if (method === 'GET' && path === '/api/users') {
      requireRoles(user, ['ADMIN', 'COORDINADOR', 'TUTOR']);
      const qs = getQuery(event);
      const roleFilter = qs.role ? cleanText(qs.role, 30).toUpperCase() : null;
      const onlyActive = qs.active === 'true';

      const conditions = [];
      const params = [];

      if (user.rol_codigo === 'TUTOR') {
        params.push(user.id_usuario);
        conditions.push(
          `(u.id_usuario = $${params.length} OR u.id_usuario IN (SELECT i.id_postulante FROM inscripcion i WHERE i.id_tutor = $${params.length}))`
        );
      }

      if (roleFilter) {
        params.push(roleFilter);
        conditions.push(`r.codigo = $${params.length}`);
      }
      if (onlyActive) {
        conditions.push(`u.activo = TRUE`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await query(
        `SELECT u.id_usuario, u.correo, u.nombre_completo, u.sede, u.activo,
                u.requiere_cambio_clave, u.ultimo_acceso_en, u.creado_en,
                (u.password_hash = '${BOOTSTRAP_SENTINEL}') AS sin_contrasena_inicial,
                r.id_rol, r.codigo AS rol_codigo, r.nombre AS rol_nombre,
                p.documento_identidad, p.telefono, p.ciudad, p.titulo_pregrado,
                p.s3_key_documento_identidad, p.s3_key_titulo_pregrado,
                p.s3_key_hoja_vida, p.perfil_completo
           FROM usuario u
           JOIN rol r ON r.id_rol = u.id_rol
           LEFT JOIN postulante_perfil p ON p.id_usuario = u.id_usuario
           ${whereSql}
          ORDER BY r.id_rol ASC, u.nombre_completo ASC`,
        params
      );

      return jsonResponse(
        200,
        {
          users: res.rows.map((r) => ({
            ...formatUserResponse(r),
            sin_contrasena_inicial: Boolean(r.sin_contrasena_inicial),
          })),
        },
        renewedToken
      );
    }

    // ------------------------------------------------------------------
    // 10. CREAR USUARIO CON ROL DINÁMICO (POST /api/users) — SOLO ADMIN
    // ------------------------------------------------------------------
    if (method === 'POST' && path === '/api/users') {
      requireRoles(user, ['ADMIN']);
      const body = parseBody(event);
      const correo = assertEmail(body.correo);
      const nombreCompleto = cleanText(body.nombre_completo, 150);
      if (nombreCompleto.length < 3) {
        throw new HttpError(400, 'El nombre completo debe tener al menos 3 caracteres.');
      }
      const sede = assertCampus(body.sede || 'Quito');
      const passwordHash = hashPassword(String(body.password || ''));

      const created = await withTransaction(async (client) => {
        // Resolver rol dinámicamente desde BD (por id_rol o codigo)
        let roleRes;
        if (body.id_rol) {
          roleRes = await client.query(
            `SELECT id_rol, codigo, nombre FROM rol WHERE id_rol = $1 AND activo = TRUE`,
            [Number(body.id_rol)]
          );
        } else if (body.rol_codigo) {
          roleRes = await client.query(
            `SELECT id_rol, codigo, nombre FROM rol WHERE codigo = $1 AND activo = TRUE`,
            [cleanText(body.rol_codigo, 30).toUpperCase()]
          );
        } else {
          throw new HttpError(400, 'Debe especificar id_rol o rol_codigo válido.');
        }

        if (roleRes.rowCount === 0) {
          throw new HttpError(400, 'El rol especificado no existe o está inactivo.');
        }
        const targetRole = roleRes.rows[0];

        const ins = await client.query(
          `INSERT INTO usuario (
            id_rol, correo, nombre_completo, password_hash, sede, activo, requiere_cambio_clave
          ) VALUES ($1, $2, $3, $4, $5, TRUE, $6)
          RETURNING id_usuario`,
          [
            targetRole.id_rol,
            correo,
            nombreCompleto,
            passwordHash,
            sede,
            Boolean(body.requiere_cambio_clave ?? true),
          ]
        );
        const newId = ins.rows[0].id_usuario;

        if (targetRole.codigo === 'POSTULANTE') {
          const docId = cleanText(body.documento_identidad, 30) || null;
          const telefono = cleanText(body.telefono, 30);
          const ciudad = cleanText(body.ciudad || sede, 80);
          const tituloPregrado = cleanText(body.titulo_pregrado, 180);
          const perfilCompleto = computeProfileCompleteness({
            documento_identidad: docId || '',
            telefono,
            ciudad,
            titulo_pregrado: tituloPregrado,
          });
          await client.query(
            `INSERT INTO postulante_perfil (
              id_usuario, documento_identidad, telefono, ciudad, titulo_pregrado, perfil_completo
            ) VALUES ($1, $2, $3, $4, $5, $6)`,
            [newId, docId, telefono, ciudad, tituloPregrado, perfilCompleto]
          );
        }

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: targetRole.codigo === 'POSTULANTE' ? newId : null,
          accion: 'CREAR_USUARIO',
          entidad: 'usuario',
          entidadId: newId,
          detalle: `Usuario ${correo} creado con rol ${targetRole.nombre} en sede ${sede}.`,
        });

        return fetchFullUserById(client, newId);
      });

      return jsonResponse(201, { user: formatUserResponse(created) }, renewedToken);
    }

    // ------------------------------------------------------------------
    // 11. ACTUALIZAR USUARIO / ROL / ESTADO / RESET CLAVE (PUT|PATCH /api/users/{id})
    //     SOLO ADMIN
    // ------------------------------------------------------------------
    const userMatch = path.match(/^\/api\/users\/([^/]+)$/);
    if ((method === 'PUT' || method === 'PATCH') && userMatch) {
      requireRoles(user, ['ADMIN']);
      const targetUserId = assertUuid(userMatch[1], 'id');
      const body = parseBody(event);

      const updated = await withTransaction(async (client) => {
        const existing = await fetchFullUserById(client, targetUserId);
        if (!existing) {
          throw new HttpError(404, 'Usuario no encontrado.');
        }

        let newRoleId = existing.id_rol;
        let newRoleCode = existing.rol_codigo;
        let newRoleName = existing.rol_nombre;

        if (body.id_rol !== undefined || body.rol_codigo !== undefined) {
          const roleRes =
            body.id_rol !== undefined
              ? await client.query(
                  `SELECT id_rol, codigo, nombre FROM rol WHERE id_rol = $1 AND activo = TRUE`,
                  [Number(body.id_rol)]
                )
              : await client.query(
                  `SELECT id_rol, codigo, nombre FROM rol WHERE codigo = $1 AND activo = TRUE`,
                  [cleanText(body.rol_codigo, 30).toUpperCase()]
                );

          if (roleRes.rowCount === 0) {
            throw new HttpError(400, 'El rol indicado no existe o está inactivo.');
          }
          newRoleId = roleRes.rows[0].id_rol;
          newRoleCode = roleRes.rows[0].codigo;
          newRoleName = roleRes.rows[0].nombre;
        }

        // Proteger contra auto-desactivación o degradación del último administrador
        const newActivo = body.activo !== undefined ? Boolean(body.activo) : existing.activo;
        if (existing.rol_codigo === 'ADMIN' && (!newActivo || newRoleCode !== 'ADMIN')) {
          const adminCountRes = await client.query(
            `SELECT COUNT(*)::int AS total
               FROM usuario u
               JOIN rol r ON r.id_rol = u.id_rol
              WHERE r.codigo = 'ADMIN' AND u.activo = TRUE AND u.id_usuario <> $1`,
            [targetUserId]
          );
          if (adminCountRes.rows[0].total === 0) {
            throw new HttpError(
              400,
              'Debe existir al menos un Administrador activo en la plataforma.'
            );
          }
        }

        const newName =
          body.nombre_completo !== undefined
            ? cleanText(body.nombre_completo, 150)
            : existing.nombre_completo;
        if (newName.length < 3) {
          throw new HttpError(400, 'El nombre completo debe tener al menos 3 caracteres.');
        }
        const newSede = body.sede !== undefined ? assertCampus(body.sede) : existing.sede;

        let passwordHashSql = '';
        const params = [newRoleId, newName, newSede, newActivo, targetUserId];

        if (body.password && String(body.password).trim().length > 0) {
          const hashed = hashPassword(String(body.password));
          params.push(hashed);
          passwordHashSql = `, password_hash = $${params.length}, requiere_cambio_clave = FALSE`;
        }

        await client.query(
          `UPDATE usuario
              SET id_rol = $1,
                  nombre_completo = $2,
                  sede = $3,
                  activo = $4
                  ${passwordHashSql}
            WHERE id_usuario = $5`,
          params
        );

        if (newRoleCode === 'POSTULANTE') {
          await client.query(
            `INSERT INTO postulante_perfil (id_usuario, ciudad)
             VALUES ($1, $2)
             ON CONFLICT (id_usuario) DO NOTHING`,
            [targetUserId, newSede]
          );
        }

        await recordAudit(client, {
          idActor: user.id_usuario,
          nombreActor: user.nombre_completo,
          rolActor: user.rol_nombre,
          idPostulanteAfectado: newRoleCode === 'POSTULANTE' ? targetUserId : null,
          accion: 'ACTUALIZAR_USUARIO',
          entidad: 'usuario',
          entidadId: targetUserId,
          detalle: `Usuario ${existing.correo} actualizado (rol: ${newRoleName}, activo: ${newActivo ? 'Sí' : 'No'}${passwordHashSql ? ', contraseña reiniciada' : ''}).`,
        });

        return fetchFullUserById(client, targetUserId);
      });

      return jsonResponse(200, { user: formatUserResponse(updated) }, renewedToken);
    }

    throw new HttpError(404, `Ruta no encontrada: ${method} ${path}`);
  } catch (err) {
    return handleError(err);
  }
};
