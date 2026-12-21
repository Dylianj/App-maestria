#!/usr/bin/env node
/**
 * Smoke Test E2E (12 verificaciones) contra la API desplegada de maestrias-uide-cloud.
 * Usa exclusivamente fetch nativo de Node.js 20 (cero dependencias externas).
 *
 * Uso:
 *   API_BASE_URL="https://xxxx.execute-api.us-east-1.amazonaws.com/prod" \
 *   ADMIN_EMAIL="admin@uide.edu.ec" \
 *   ADMIN_PASSWORD="TuPasswordSegura2026" \
 *   node scripts/smoke-test.mjs
 */

const API_BASE_URL = String(process.env.API_BASE_URL || '').trim().replace(/\/+$/, '');
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || 'admin@uide.edu.ec').trim();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '').trim();

if (!API_BASE_URL || !ADMIN_PASSWORD) {
  console.error(
    'Uso requerido: API_BASE_URL="https://.../prod" ADMIN_PASSWORD="..." node scripts/smoke-test.mjs'
  );
  process.exit(1);
}

// PDF mínimo válido (%PDF-1.4) para pruebas reales de carga en S3
const SAMPLE_PDF_BASE64 = Buffer.from(
  '%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [] /Count 0 >>endobj\ntrailer<< /Root 1 0 R >>\n%%EOF\n',
  'utf8'
).toString('base64');

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Fallo de aserción: ${message}`);
  }
}

async function httpCall(path, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  return {
    status: res.status,
    ok: res.ok,
    json,
    renewedToken: res.headers.get('x-renewed-token'),
  };
}

const results = [];
async function runCheck(num, name, fn) {
  const start = Date.now();
  try {
    await fn();
    const ms = Date.now() - start;
    results.push({ num, name, passed: true, ms });
    console.log(`[PASS ${String(num).padStart(2, '0')}/12] ${name} (${ms} ms)`);
  } catch (err) {
    const ms = Date.now() - start;
    results.push({ num, name, passed: false, ms, error: err.message });
    console.error(`[FAIL ${String(num).padStart(2, '0')}/12] ${name}: ${err.message}`);
    throw err;
  }
}

let adminToken = '';
let applicantToken = '';
let courseId = '';
let activityId = '';
let enrollmentId = '';
let evidenceId = '';

try {
  // 1. Catálogos dinámicos (4 roles desde tabla rol)
  await runCheck(1, 'Catálogo dinámico GET /api/catalogs con 4 roles', async () => {
    const res = await httpCall('/api/catalogs');
    assert(res.status === 200, `Esperado 200, recibido ${res.status}`);
    const codes = (res.json?.roles || []).map((r) => r.codigo);
    for (const code of ['ADMIN', 'COORDINADOR', 'TUTOR', 'POSTULANTE']) {
      assert(codes.includes(code), `Falta el rol ${code} en /api/catalogs`);
    }
  });

  // 2. Bootstrap / Login Admin + renovación deslizante X-Renewed-Token
  await runCheck(2, 'Autenticación Admin (bootstrap/login) y X-Renewed-Token', async () => {
    const bs = await httpCall('/api/auth/bootstrap-status');
    assert(bs.status === 200, `bootstrap-status devolvió ${bs.status}`);

    if (bs.json?.bootstrapRequired) {
      const init = await httpCall('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: { correo: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      });
      assert(init.status === 200 && init.json?.token, 'Fallo en bootstrap-admin inicial');
      adminToken = init.json.token;
    } else {
      const login = await httpCall('/api/auth/login', {
        method: 'POST',
        body: { correo: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      });
      assert(login.status === 200 && login.json?.token, `Login admin falló (${login.status})`);
      adminToken = login.json.token;
    }

    const me = await httpCall('/api/auth/me', { token: adminToken });
    assert(me.status === 200, 'GET /api/auth/me falló');
    assert(Boolean(me.renewedToken), 'Cabecera X-Renewed-Token no presente en respuesta');
    adminToken = me.renewedToken;
  });

  // 3. Protección contra acceso no autenticado (401)
  await runCheck(3, 'Bloqueo 401 en rutas protegidas sin token Bearer', async () => {
    const res = await httpCall('/api/dashboard');
    assert(res.status === 401, `Esperado 401 sin token, recibido ${res.status}`);
  });

  // 4. Gestión Admin: usuarios y parámetros de riesgo
  await runCheck(4, 'Consulta Admin de /api/users y /api/config/risk', async () => {
    const usersRes = await httpCall('/api/users', { token: adminToken });
    assert(usersRes.status === 200 && Array.isArray(usersRes.json?.users), 'GET /api/users falló');

    const cfgRes = await httpCall('/api/config/risk', { token: adminToken });
    assert(
      cfgRes.status === 200 && Array.isArray(cfgRes.json?.config?.dias_alertas_vencimiento),
      'GET /api/config/risk falló'
    );
  });

  // 5. Programas, cursos, actividades y bloqueo de ponderación > 100%
  await runCheck(5, 'Programas/Cursos/Actividades y validación tope <= 100%', async () => {
    const coursesRes = await httpCall('/api/courses', { token: adminToken });
    assert(coursesRes.status === 200 && coursesRes.json?.courses?.length > 0, 'Sin cursos activos');
    const course = coursesRes.json.courses[0];
    courseId = course.id_curso;

    const actsRes = await httpCall(`/api/activities?courseId=${courseId}`, { token: adminToken });
    assert(actsRes.status === 200 && actsRes.json?.activities?.length > 0, 'Curso sin actividades');
    activityId = actsRes.json.activities[0].id_actividad;

    // Intento negativo: agregar actividad con peso 99% a un curso ya ponderado debe fallar (400)
    const exceedRes = await httpCall('/api/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        id_curso: courseId,
        titulo: 'Prueba exceso ponderación',
        descripcion: 'Debe ser rechazada por trigger <= 100%',
        tipo: 'Proyecto',
        ponderacion_pct: 99,
        fecha_limite: '2026-12-31',
        obligatoria: true,
        orden: 99,
      },
    });
    assert(
      exceedRes.status === 400,
      `Esperado 400 al exceder 100% de ponderación, recibido ${exceedRes.status}`
    );
  });

  // 6. Auto-registro de Postulante + verificación RBAC estricta (403 en rutas Admin)
  await runCheck(6, 'Registro público Postulante y aislamiento RBAC (403)', async () => {
    const uniqueEmail = `smoke.postulante.${Date.now()}@uide.edu.ec`;
    const reg = await httpCall('/api/auth/register', {
      method: 'POST',
      body: {
        correo: uniqueEmail,
        nombre_completo: 'Postulante Smoke Test UIDE',
        password: 'SmokePassword2026',
        sede: 'Quito',
        telefono: '+593990001122',
        titulo_pregrado: 'Ingeniería en Software',
      },
    });
    assert(reg.status === 201 && reg.json?.token, `Registro postulante falló (${reg.status})`);
    applicantToken = reg.json.token;

    const forbiddenUsers = await httpCall('/api/users', { token: applicantToken });
    assert(forbiddenUsers.status === 403, `Esperado 403 para Postulante en /api/users, recibido ${forbiddenUsers.status}`);

    const forbiddenSweep = await httpCall('/api/notifications/run-deadline-check', {
      method: 'POST',
      token: applicantToken,
    });
    assert(
      forbiddenSweep.status === 403,
      `Esperado 403 para Postulante en run-deadline-check, recibido ${forbiddenSweep.status}`
    );
  });

  // 7. Perfil + subida documento personal S3 + descarga prefirmada 300s
  await runCheck(7, 'Subida S3 documento personal (<=5MB) y URL prefirmada 300s', async () => {
    const up = await httpCall('/api/documents/upload', {
      method: 'POST',
      token: applicantToken,
      body: {
        document_type: 'hoja_vida',
        file_name: 'cv_smoke_test.pdf',
        mime_type: 'application/pdf',
        content_base64: SAMPLE_PDF_BASE64,
      },
    });
    assert(up.status === 201 && up.json?.s3_key?.startsWith('personal/'), 'Carga personal S3 falló');

    const dl = await httpCall('/api/documents/download-url', {
      method: 'POST',
      token: applicantToken,
      body: { document_type: 'hoja_vida' },
    });
    assert(
      dl.status === 200 &&
        typeof dl.json?.downloadUrl === 'string' &&
        dl.json?.expiresInSeconds === 300,
      'Generación URL prefirmada 300s documento personal falló'
    );
  });

  // 8. Inscripción + subida evidencia PDF a S3 + descarga prefirmada 300s
  await runCheck(8, 'Inscripción en curso, subida evidencia S3 y URL prefirmada 300s', async () => {
    const enr = await httpCall('/api/enrollments', {
      method: 'POST',
      token: applicantToken,
      body: { id_curso: courseId },
    });
    assert(enr.status === 201 && enr.json?.enrollment?.id_inscripcion, 'Inscripción falló');
    enrollmentId = enr.json.enrollment.id_inscripcion;

    const evUp = await httpCall('/api/evidences/upload', {
      method: 'POST',
      token: applicantToken,
      body: {
        id_inscripcion: enrollmentId,
        id_actividad: activityId,
        scope: 'activity',
        file_name: 'certificado_smoke.pdf',
        mime_type: 'application/pdf',
        content_base64: SAMPLE_PDF_BASE64,
        observaciones_postulante: 'Entrega de prueba E2E',
      },
    });
    assert(evUp.status === 201 && evUp.json?.evidence?.id_evidencia, 'Subida evidencia S3 falló');
    evidenceId = evUp.json.evidence.id_evidencia;

    const dl = await httpCall(`/api/evidences/${evidenceId}/download-url`, {
      token: applicantToken,
    });
    assert(
      dl.status === 200 &&
        typeof dl.json?.downloadUrl === 'string' &&
        dl.json?.expiresInSeconds === 300,
      'URL prefirmada 300s de evidencia falló'
    );
  });

  // 9. Revisión de evidencia: validación observación obligatoria en rechazo + aprobación
  await runCheck(9, 'Revisión académica de evidencia y recálculo ponderado', async () => {
    const badReject = await httpCall(`/api/evidences/${evidenceId}/review`, {
      method: 'PATCH',
      token: adminToken,
      body: { estado: 'Rechazada', observaciones_revisor: '' },
    });
    assert(badReject.status === 400, 'Debió rechazar estado Rechazada sin observaciones');

    const approve = await httpCall(`/api/evidences/${evidenceId}/review`, {
      method: 'PATCH',
      token: adminToken,
      body: { estado: 'Aprobada', observaciones_revisor: 'Validación smoke test E2E aprobada.' },
    });
    assert(
      approve.status === 200 && approve.json?.evidence?.estado === 'Aprobada',
      'Aprobación de evidencia falló'
    );
  });

  // 10. Registro de seguimiento tutorial con correlativo atómico SEG-AAAA-NNNN
  await runCheck(10, 'Seguimiento tutorial con correlativo SEG-AAAA-NNNN', async () => {
    const fup = await httpCall('/api/followups', {
      method: 'POST',
      token: adminToken,
      body: {
        id_inscripcion: enrollmentId,
        fecha_contacto: new Date().toISOString().slice(0, 10),
        hora_contacto: '10:15',
        tipo_contacto: 'Correo electrónico',
        accion_realizada: 'Seguimiento automático de validación E2E',
        resultado: 'Contactado efectivo',
        compromisos: 'Mantener cronograma de entregas.',
        observaciones: 'Verificación de correlativo atómico SEG-AAAA-NNNN.',
        recomendaciones: 'Continuar con la siguiente actividad.',
        respuesta_postulante: 'Confirmado.',
        proxima_accion: 'Revisión de avance en 7 días.',
        estado_caso: 'En monitoreo',
      },
    });
    assert(fup.status === 201, `POST /api/followups devolvió ${fup.status}`);
    assert(
      /^SEG-[0-9]{4}-[0-9]{4}$/.test(fup.json?.followup?.numero_seguimiento || ''),
      `Correlativo inválido: ${fup.json?.followup?.numero_seguimiento}`
    );
  });

  // 11. Doble ejecución consecutiva de run-deadline-check -> CERO alertas duplicadas
  await runCheck(11, 'Idempotencia de alertas: doble POST /api/notifications/run-deadline-check', async () => {
    const first = await httpCall('/api/notifications/run-deadline-check', {
      method: 'POST',
      token: adminToken,
    });
    assert(first.status === 200, `Primer barrido devolvió ${first.status}`);

    const second = await httpCall('/api/notifications/run-deadline-check', {
      method: 'POST',
      token: adminToken,
    });
    assert(second.status === 200, `Segundo barrido devolvió ${second.status}`);
    assert(
      second.json?.alertsCreated === 0,
      `Se esperaban 0 alertas nuevas en el segundo barrido, pero se crearon ${second.json?.alertsCreated}`
    );
  });

  // 12. Dashboard (8 KPIs + 6 gráficas), trazabilidad y 3 endpoints de reportes
  await runCheck(12, 'Dashboard (8 KPIs + 6 gráficas), trazabilidad y 3 reportes', async () => {
    const dash = await httpCall('/api/dashboard', { token: adminToken });
    assert(dash.status === 200, `GET /api/dashboard devolvió ${dash.status}`);
    assert(Object.keys(dash.json?.kpis || {}).length === 8, 'Dashboard debe devolver 8 KPIs');
    assert(Object.keys(dash.json?.charts || {}).length === 6, 'Dashboard debe devolver 6 gráficas');

    const trace = await httpCall(`/api/traceability/${enrollmentId}`, { token: adminToken });
    assert(trace.status === 200 && Array.isArray(trace.json?.timeline), 'GET /api/traceability falló');

    const repInd = await httpCall(`/api/reports/individual/${enrollmentId}`, { token: adminToken });
    assert(repInd.status === 200 && repInd.json?.reportType === 'REPORTE_INDIVIDUAL', 'Reporte Individual falló');

    const repCons = await httpCall('/api/reports/consolidated', { token: adminToken });
    assert(repCons.status === 200 && repCons.json?.reportType === 'MATRIZ_CONSOLIDADA', 'Reporte Consolidado falló');

    const repTr = await httpCall('/api/reports/traceability', { token: adminToken });
    assert(repTr.status === 200 && repTr.json?.reportType === 'INFORME_TRAZABILIDAD', 'Reporte Trazabilidad falló');
  });

  console.log(`\nSmoke Test E2E completado: ${results.length}/12 verificaciones exitosas.`);
} catch {
  console.error('\nSmoke Test E2E detenido por fallo en una verificación.');
  process.exit(1);
}
