-- ============================================================================
-- Plataforma de Gestión y Seguimiento de Cursos Preparatorios de Maestrías — UIDE
-- Proyecto: maestrias-uide-cloud
-- Archivo: infrastructure/rds/02_seed.sql (100% Idempotente)
--
-- NOTA DE SEGURIDAD:
-- Ninguna contraseña en texto plano se incluye en el repositorio. Las cuentas
-- sembradas inician con '__BOOTSTRAP_REQUIRED__' y requiere_cambio_clave = TRUE;
-- al primer acceso, la Lambda maestrias-auth-users-prod habilita el reclamo
-- inicial del Administrador con hash crypto.scrypt (sal aleatoria 128 bits).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. CATÁLOGO DE ROLES (CARGADOS DINÁMICAMENTE POR GET /api/catalogs)
-- ============================================================================
INSERT INTO rol (codigo, nombre, descripcion, activo) VALUES
  ('ADMIN',       'Administrador',           'Configuración general, gestión de usuarios/roles, criterios de riesgo y auditoría global.', TRUE),
  ('COORDINADOR', 'Coordinador de Programa', 'Gestión de programas de maestría, convocatorias, cursos, ponderaciones, evidencias e indicadores.', TRUE),
  ('TUTOR',       'Tutor',                   'Seguimiento individual de postulantes asignados, revisión de evidencias y registro de gestiones.', TRUE),
  ('POSTULANTE',  'Postulante',              'Autogestión de perfil, inscripción a cursos preparatorios, carga de evidencias y consulta de avance.', TRUE)
ON CONFLICT (codigo) DO NOTHING;

-- ============================================================================
-- 2. USUARIOS INICIALES (ADMIN + COORDINADOR + TUTORES + POSTULANTES UIDE)
-- ============================================================================
INSERT INTO usuario (id_usuario, id_rol, correo, nombre_completo, password_hash, sede, activo, requiere_cambio_clave)
VALUES
  (
    '10000000-0000-4000-8000-000000000001'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'ADMIN'),
    'admin@uide.edu.ec',
    'Administrador Posgrados UIDE',
    '__BOOTSTRAP_REQUIRED__',
    'Quito',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000002'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'COORDINADOR'),
    'cmendoza@uide.edu.ec',
    'Dra. Carolina Mendoza',
    '__BOOTSTRAP_REQUIRED__',
    'Quito',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000003'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'TUTOR'),
    'avillacis@uide.edu.ec',
    'Mgs. Andrés Villacís',
    '__BOOTSTRAP_REQUIRED__',
    'Quito',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000004'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'TUTOR'),
    'gparedes@uide.edu.ec',
    'Mgs. Gabriela Paredes',
    '__BOOTSTRAP_REQUIRED__',
    'Guayaquil',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000101'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'POSTULANTE'),
    'smorales@postulantes.uide.edu.ec',
    'Sebastián Morales Andrade',
    '__BOOTSTRAP_REQUIRED__',
    'Quito',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000102'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'POSTULANTE'),
    'vcevallos@postulantes.uide.edu.ec',
    'Valeria Cevallos Romero',
    '__BOOTSTRAP_REQUIRED__',
    'Guayaquil',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000103'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'POSTULANTE'),
    'mzambrano@postulantes.uide.edu.ec',
    'Mateo Zambrano León',
    '__BOOTSTRAP_REQUIRED__',
    'Loja',
    TRUE,
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000104'::uuid,
    (SELECT id_rol FROM rol WHERE codigo = 'POSTULANTE'),
    'cordonez@postulantes.uide.edu.ec',
    'Camila Ordóñez Benítez',
    '__BOOTSTRAP_REQUIRED__',
    'En línea',
    TRUE,
    TRUE
  )
ON CONFLICT (correo) DO NOTHING;

-- ============================================================================
-- 3. CONFIGURACIÓN DETERMINISTA DE RIESGO Y ALERTAS
-- ============================================================================
INSERT INTO config_riesgo (
  id_config,
  plazo_maximo_dias,
  dias_inactividad_riesgo_alto,
  seguimientos_sin_respuesta_alto,
  avance_minimo_riesgo_medio,
  dias_proximidad_riesgo_medio,
  dias_proximidad_riesgo_alto,
  porcentaje_aprobacion_default,
  dias_alertas_vencimiento,
  actualizado_por
) VALUES (
  1,
  45,
  7,
  2,
  60.00,
  10,
  5,
  80.00,
  ARRAY[15, 10, 5, 3, 1]::SMALLINT[],
  '10000000-0000-4000-8000-000000000001'::uuid
)
ON CONFLICT (id_config) DO NOTHING;

-- ============================================================================
-- 4. PERFILES DE POSTULANTES DE PRUEBA
-- ============================================================================
INSERT INTO postulante_perfil (
  id_usuario, documento_identidad, telefono, ciudad, titulo_pregrado,
  s3_key_documento_identidad, s3_key_titulo_pregrado, s3_key_hoja_vida,
  perfil_completo
) VALUES
  (
    '10000000-0000-4000-8000-000000000101'::uuid,
    '1723489104',
    '+593 99 812 4401',
    'Quito',
    'Ingeniero en Sistemas Computacionales',
    'personal/10000000-0000-4000-8000-000000000101/cedula.pdf',
    'personal/10000000-0000-4000-8000-000000000101/titulo_senescyt.pdf',
    'personal/10000000-0000-4000-8000-000000000101/hoja_vida.pdf',
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000102'::uuid,
    '0928471923',
    '+593 98 331 9082',
    'Guayaquil',
    'Economista',
    'personal/10000000-0000-4000-8000-000000000102/cedula.pdf',
    'personal/10000000-0000-4000-8000-000000000102/titulo_senescyt.pdf',
    'personal/10000000-0000-4000-8000-000000000102/hoja_vida.pdf',
    TRUE
  ),
  (
    '10000000-0000-4000-8000-000000000103'::uuid,
    '1104829173',
    '+593 97 992 1140',
    'Loja',
    'Ingeniero Industrial',
    'personal/10000000-0000-4000-8000-000000000103/cedula.pdf',
    NULL,
    NULL,
    FALSE
  ),
  (
    '10000000-0000-4000-8000-000000000104'::uuid,
    '1719283746',
    '+593 99 654 2218',
    'Cuenca',
    'Licenciada en Administración de Empresas',
    'personal/10000000-0000-4000-8000-000000000104/cedula.pdf',
    'personal/10000000-0000-4000-8000-000000000104/titulo_senescyt.pdf',
    'personal/10000000-0000-4000-8000-000000000104/hoja_vida.pdf',
    TRUE
  )
ON CONFLICT (id_usuario) DO NOTHING;

-- ============================================================================
-- 5. PROGRAMAS DE MAESTRÍA UIDE
-- ============================================================================
INSERT INTO programa_maestria (id_programa, codigo, nombre, facultad, id_coordinador, activo)
VALUES
  (
    '20000000-0000-4000-8000-000000000001'::uuid,
    'MCD-UIDE',
    'Maestría en Ciencia de Datos e Inteligencia de Negocios',
    'Facultad de Ciencias Técnicas',
    '10000000-0000-4000-8000-000000000002'::uuid,
    TRUE
  ),
  (
    '20000000-0000-4000-8000-000000000002'::uuid,
    'MBA-UIDE',
    'Maestría en Administración de Empresas (MBA)',
    'Escuela de Negocios UIDE',
    '10000000-0000-4000-8000-000000000002'::uuid,
    TRUE
  ),
  (
    '20000000-0000-4000-8000-000000000003'::uuid,
    'MGP-UIDE',
    'Maestría en Gestión de Proyectos',
    'Escuela de Posgrados y Educación Continua',
    '10000000-0000-4000-8000-000000000002'::uuid,
    TRUE
  )
ON CONFLICT (codigo) DO NOTHING;

-- ============================================================================
-- 6. CONVOCATORIAS VIGENTES
-- ============================================================================
INSERT INTO convocatoria (
  id_convocatoria, id_programa, codigo, nombre,
  fecha_inicio, fecha_cierre, porcentaje_minimo_aprobacion,
  requisitos_aprobacion, activa, creado_por
) VALUES
  (
    '30000000-0000-4000-8000-000000000001'::uuid,
    '20000000-0000-4000-8000-000000000001'::uuid,
    '2026-II',
    'Convocatoria 2026-II',
    CURRENT_DATE - INTERVAL '25 days',
    CURRENT_DATE + INTERVAL '35 days',
    80.00,
    'Alcanzar al menos 80% de ponderación en el curso propedéutico y aprobar el proyecto integrador obligatorio.',
    TRUE,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '30000000-0000-4000-8000-000000000002'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    '2026-II',
    'Convocatoria 2026-II',
    CURRENT_DATE - INTERVAL '20 days',
    CURRENT_DATE + INTERVAL '14 days',
    85.00,
    'Aprobar certificado de nivelación financiera y entregar el diagnóstico estratégico empresarial con mínimo 85%.',
    TRUE,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '30000000-0000-4000-8000-000000000003'::uuid,
    '20000000-0000-4000-8000-000000000003'::uuid,
    '2026-II',
    'Convocatoria 2026-II',
    CURRENT_DATE - INTERVAL '30 days',
    CURRENT_DATE + INTERVAL '5 days',
    80.00,
    'Presentar certificado de fundamentos PMBOK/Scrum y acta de constitución del proyecto preparatorio.',
    TRUE,
    '10000000-0000-4000-8000-000000000002'::uuid
  )
ON CONFLICT (id_programa, codigo) DO NOTHING;

-- ============================================================================
-- 7. CURSOS PREPARATORIOS
-- ============================================================================
INSERT INTO curso_preparatorio (
  id_curso, id_convocatoria, codigo, nombre, descripcion,
  fecha_limite, plazo_maximo_dias, activo, creado_por
) VALUES
  (
    '40000000-0000-4000-8000-000000000001'::uuid,
    '30000000-0000-4000-8000-000000000001'::uuid,
    'PREP-MCD-01',
    'Nivelación en Estadística Aplicada y Python',
    'Curso preparatorio estandarizado orientado a fundamentos estadísticos, manejo de datos en Python y proyecto diagnóstico.',
    CURRENT_DATE + INTERVAL '18 days',
    45,
    TRUE,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '40000000-0000-4000-8000-000000000002'::uuid,
    '30000000-0000-4000-8000-000000000002'::uuid,
    'PREP-MBA-01',
    'Fundamentos de Finanzas Corporativas y Estrategia',
    'Módulo propedéutico de lectura financiera, análisis de flujo de caja y caso práctico de dirección estratégica.',
    CURRENT_DATE + INTERVAL '9 days',
    40,
    TRUE,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '40000000-0000-4000-8000-000000000003'::uuid,
    '30000000-0000-4000-8000-000000000003'::uuid,
    'PREP-MGP-01',
    'Metodologías Ágiles y Formulación de Proyectos',
    'Preparación metodológica en alcance, cronograma, presupuesto y matriz de riesgos del proyecto.',
    CURRENT_DATE + INTERVAL '3 days',
    35,
    TRUE,
    '10000000-0000-4000-8000-000000000002'::uuid
  )
ON CONFLICT (id_convocatoria, codigo) DO NOTHING;

-- ============================================================================
-- 8. ACTIVIDADES Y PROYECTOS (SUMA EXACTA = 100.00% POR CURSO)
-- ============================================================================
INSERT INTO actividad (
  id_actividad, id_curso, titulo, descripcion, tipo,
  ponderacion_pct, fecha_limite, obligatoria, orden, creado_por
) VALUES
  -- Curso PREP-MCD-01: 30 + 30 + 40 = 100.00%
  (
    '50000000-0000-4000-8000-000000000001'::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    'Certificado de Estadística Descriptiva e Inferencial',
    'Cargar certificado PDF emitido por la plataforma de nivelación UIDE.',
    'Certificado PDF',
    30.00,
    CURRENT_DATE + INTERVAL '6 days',
    TRUE,
    1,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '50000000-0000-4000-8000-000000000002'::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    'Certificado de Fundamentos de Python para Datos',
    'Acreditar aprobación del módulo introductorio de Python en formato PDF.',
    'Certificado PDF',
    30.00,
    CURRENT_DATE + INTERVAL '12 days',
    TRUE,
    2,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '50000000-0000-4000-8000-000000000003'::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    'Proyecto Integrador: Análisis Exploratorio de Dataset',
    'Entregable técnico en PDF con limpieza de datos, hallazgos y visualizaciones.',
    'Proyecto',
    40.00,
    CURRENT_DATE + INTERVAL '18 days',
    TRUE,
    3,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  -- Curso PREP-MBA-01: 45 + 55 = 100.00%
  (
    '50000000-0000-4000-8000-000000000004'::uuid,
    '40000000-0000-4000-8000-000000000002'::uuid,
    'Certificado de Lectura de Estados Financieros',
    'Certificado PDF del taller de contabilidad y finanzas ejecutivas.',
    'Certificado PDF',
    45.00,
    CURRENT_DATE + INTERVAL '4 days',
    TRUE,
    1,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '50000000-0000-4000-8000-000000000005'::uuid,
    '40000000-0000-4000-8000-000000000002'::uuid,
    'Proyecto: Diagnóstico Estratégico Empresarial',
    'Documento ejecutivo en PDF con análisis FODA y proyección de flujo de caja a 3 años.',
    'Proyecto',
    55.00,
    CURRENT_DATE + INTERVAL '9 days',
    TRUE,
    2,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  -- Curso PREP-MGP-01: 50 + 50 = 100.00%
  (
    '50000000-0000-4000-8000-000000000006'::uuid,
    '40000000-0000-4000-8000-000000000003'::uuid,
    'Certificado de Fundamentos PMBOK / Scrum',
    'Constancia oficial en PDF de culminación de nivelación metodológica.',
    'Certificado PDF',
    50.00,
    CURRENT_DATE + INTERVAL '1 day',
    TRUE,
    1,
    '10000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    '50000000-0000-4000-8000-000000000007'::uuid,
    '40000000-0000-4000-8000-000000000003'::uuid,
    'Proyecto: Acta de Constitución y Matriz de Riesgos',
    'Entregable estructurado en PDF del caso práctico asignado.',
    'Proyecto',
    50.00,
    CURRENT_DATE + INTERVAL '3 days',
    TRUE,
    2,
    '10000000-0000-4000-8000-000000000002'::uuid
  )
ON CONFLICT (id_actividad) DO NOTHING;

-- ============================================================================
-- 9. INSCRIPCIONES (CUBREN RIESGO BAJO, MEDIO Y ALTO)
-- ============================================================================
INSERT INTO inscripcion (
  id_inscripcion, id_postulante, id_curso, id_tutor,
  fecha_inscripcion, estado, ultima_actividad_en
) VALUES
  (
    '60000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000101'::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid,
    CURRENT_DATE - INTERVAL '22 days',
    'Aprobado',
    NOW() - INTERVAL '1 day'
  ),
  (
    '60000000-0000-4000-8000-000000000002'::uuid,
    '10000000-0000-4000-8000-000000000102'::uuid,
    '40000000-0000-4000-8000-000000000002'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    CURRENT_DATE - INTERVAL '16 days',
    'En curso',
    NOW() - INTERVAL '2 days'
  ),
  (
    '60000000-0000-4000-8000-000000000003'::uuid,
    '10000000-0000-4000-8000-000000000103'::uuid,
    '40000000-0000-4000-8000-000000000003'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    CURRENT_DATE - INTERVAL '24 days',
    'En curso',
    NOW() - INTERVAL '14 days'
  ),
  (
    '60000000-0000-4000-8000-000000000004'::uuid,
    '10000000-0000-4000-8000-000000000104'::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid,
    CURRENT_DATE - INTERVAL '12 days',
    'En curso',
    NOW() - INTERVAL '1 day'
  )
ON CONFLICT (id_postulante, id_curso) DO NOTHING;

-- ============================================================================
-- 10. EVIDENCIAS (S3 PRIVADO)
-- ============================================================================
INSERT INTO evidencia (
  id_evidencia, id_inscripcion, id_actividad,
  s3_bucket, s3_key, nombre_archivo, mime_type, tamano_bytes,
  estado, observaciones_postulante, observaciones_revisor,
  revisado_por, revisado_en, version
) VALUES
  (
    '70000000-0000-4000-8000-000000000001'::uuid,
    '60000000-0000-4000-8000-000000000001'::uuid,
    '50000000-0000-4000-8000-000000000001'::uuid,
    'maestrias-uide-evidences-prod',
    'evidences/60000000-0000-4000-8000-000000000001/certificado_estadistica.pdf',
    'Certificado_Estadistica_SMorales.pdf',
    'application/pdf',
    248120,
    'Aprobada',
    'Certificado culminado con calificación 96/100.',
    'Validado correctamente conforme a los requisitos de la convocatoria.',
    '10000000-0000-4000-8000-000000000003'::uuid,
    NOW() - INTERVAL '10 days',
    1
  ),
  (
    '70000000-0000-4000-8000-000000000002'::uuid,
    '60000000-0000-4000-8000-000000000001'::uuid,
    '50000000-0000-4000-8000-000000000002'::uuid,
    'maestrias-uide-evidences-prod',
    'evidences/60000000-0000-4000-8000-000000000001/certificado_python.pdf',
    'Certificado_Python_SMorales.pdf',
    'application/pdf',
    196450,
    'Aprobada',
    'Adjunto constancia oficial del módulo de Python.',
    'Aprobado sin observaciones.',
    '10000000-0000-4000-8000-000000000003'::uuid,
    NOW() - INTERVAL '6 days',
    1
  ),
  (
    '70000000-0000-4000-8000-000000000003'::uuid,
    '60000000-0000-4000-8000-000000000001'::uuid,
    '50000000-0000-4000-8000-000000000003'::uuid,
    'maestrias-uide-evidences-prod',
    'evidences/60000000-0000-4000-8000-000000000001/proyecto_exploratorio.pdf',
    'Proyecto_Exploratorio_SMorales.pdf',
    'application/pdf',
    1420800,
    'Aprobada',
    'Informe completo con análisis exploratorio y conclusiones.',
    'Excelente rigor analítico. Curso preparatorio aprobado al 100%.',
    '10000000-0000-4000-8000-000000000003'::uuid,
    NOW() - INTERVAL '2 days',
    1
  ),
  (
    '70000000-0000-4000-8000-000000000004'::uuid,
    '60000000-0000-4000-8000-000000000002'::uuid,
    '50000000-0000-4000-8000-000000000004'::uuid,
    'maestrias-uide-evidences-prod',
    'evidences/60000000-0000-4000-8000-000000000002/certificado_finanzas.pdf',
    'Certificado_Finanzas_VCevallos.pdf',
    'application/pdf',
    210340,
    'Aprobada',
    'Certificado del taller financiero completado.',
    'Verificado y aprobado.',
    '10000000-0000-4000-8000-000000000004'::uuid,
    NOW() - INTERVAL '5 days',
    1
  ),
  (
    '70000000-0000-4000-8000-000000000005'::uuid,
    '60000000-0000-4000-8000-000000000002'::uuid,
    '50000000-0000-4000-8000-000000000005'::uuid,
    'maestrias-uide-evidences-prod',
    'evidences/60000000-0000-4000-8000-000000000002/borrador_diagnostico.pdf',
    'Borrador_Diagnostico_VCevallos.pdf',
    'application/pdf',
    984210,
    'Rechazada',
    'Primera entrega del diagnóstico estratégico.',
    'Falta proyectar el flujo de caja a 3 años y anexar conclusiones ejecutivas. Favor recargar.',
    '10000000-0000-4000-8000-000000000004'::uuid,
    NOW() - INTERVAL '2 days',
    1
  ),
  (
    '70000000-0000-4000-8000-000000000006'::uuid,
    '60000000-0000-4000-8000-000000000004'::uuid,
    '50000000-0000-4000-8000-000000000001'::uuid,
    'maestrias-uide-evidences-prod',
    'evidences/60000000-0000-4000-8000-000000000004/certificado_estadistica.pdf',
    'Certificado_Estadistica_COrdonez.pdf',
    'application/pdf',
    225600,
    'Aprobada',
    'Certificado de módulo 1 adjunto.',
    'Verificado y aprobado.',
    '10000000-0000-4000-8000-000000000003'::uuid,
    NOW() - INTERVAL '1 day',
    1
  )
ON CONFLICT (id_inscripcion, id_actividad) DO NOTHING;

-- ============================================================================
-- 11. SEGUIMIENTOS DE TUTORES (SEG-2026-NNNN)
-- ============================================================================
INSERT INTO seguimiento (
  id_seguimiento, numero_seguimiento, id_inscripcion, id_tutor, id_evidencia_asociada,
  fecha_contacto, hora_contacto, tipo_contacto, accion_realizada, resultado,
  compromisos, observaciones, recomendaciones, respuesta_postulante,
  proxima_accion, estado_caso
) VALUES
  (
    '80000000-0000-4000-8000-000000000001'::uuid,
    'SEG-2026-0001',
    '60000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid,
    '70000000-0000-4000-8000-000000000003'::uuid,
    CURRENT_DATE - INTERVAL '12 days',
    '10:30:00',
    'Videoconferencia',
    'Sesión de orientación inicial y validación del cronograma preparatorio.',
    'Caso regularizado',
    'Culminar certificados y proyecto integrador antes del cierre.',
    'Postulante altamente comprometido con dominio de herramientas de análisis.',
    'Avanzar al proceso formal de matrícula de la Maestría.',
    'Confirmó fechas y entregó todas las evidencias dentro del plazo.',
    'Cierre de expediente y emisión de reporte individual PDF.',
    'Cerrado — Aprobado'
  ),
  (
    '80000000-0000-4000-8000-000000000002'::uuid,
    'SEG-2026-0002',
    '60000000-0000-4000-8000-000000000002'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    '70000000-0000-4000-8000-000000000005'::uuid,
    CURRENT_DATE - INTERVAL '2 days',
    '15:15:00',
    'WhatsApp',
    'Notificación personalizada sobre observaciones del Diagnóstico Estratégico.',
    'Compromiso adquirido',
    'Recargar proyecto corregido con flujo de caja en máximo 72 horas.',
    'Se explicó la estructura financiera requerida para la aprobación.',
    'Revisar guía metodológica del módulo 2 antes de subir la versión final.',
    'Agradeció el feedback y confirmó envío corregido esta semana.',
    'Verificar nueva carga de evidencia en 3 días.',
    'En monitoreo'
  ),
  (
    '80000000-0000-4000-8000-000000000003'::uuid,
    'SEG-2026-0003',
    '60000000-0000-4000-8000-000000000003'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    NULL,
    CURRENT_DATE - INTERVAL '5 days',
    '09:45:00',
    'Llamada telefónica',
    'Llamada preventiva por ausencia total de cargas cerca del vencimiento.',
    'Sin respuesta',
    'Ninguno — buzón de voz.',
    'Se intentó contactar en dos horarios distintos sin éxito.',
    'Enviar correo formal de alerta y reiterar contacto por WhatsApp.',
    'Sin respuesta telefónica.',
    'Escalado preventivo a Coordinación si no responde en 48h.',
    'En riesgo'
  ),
  (
    '80000000-0000-4000-8000-000000000004'::uuid,
    'SEG-2026-0004',
    '60000000-0000-4000-8000-000000000003'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    NULL,
    CURRENT_DATE - INTERVAL '2 days',
    '16:20:00',
    'Correo electrónico',
    'Envío de alerta formal de riesgo alto por incumplimiento de plazos.',
    'Sin respuesta',
    'Pendiente de respuesta del postulante.',
    'Segundo seguimiento consecutivo sin respuesta. Semáforo en Riesgo Alto.',
    'Coordinar llamada directa desde Coordinación de Programa.',
    'Sin respuesta al correo enviado.',
    'Contacto directo por Coordinación antes del cierre del curso.',
    'En riesgo'
  )
ON CONFLICT (numero_seguimiento) DO NOTHING;

-- ============================================================================
-- 12. NOTIFICACIONES Y ALERTAS AUTOMÁTICAS (CERO DUPLICADOS)
-- ============================================================================
INSERT INTO notificacion_alerta (
  id_notificacion, id_destinatario, id_inscripcion, id_actividad,
  tipo_evento, dias_anticipacion, asunto, cuerpo, canal, estado_envio_ses, leida
) VALUES
  (
    '90000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000101'::uuid,
    '60000000-0000-4000-8000-000000000001'::uuid,
    '50000000-0000-4000-8000-000000000003'::uuid,
    'EVIDENCIA_APROBADA',
    0,
    'Evidencia aprobada: Proyecto Integrador — Maestría en Ciencia de Datos',
    'Estimado/a Sebastián Morales Andrade, su evidencia Proyecto_Exploratorio_SMorales.pdf fue aprobada. Ha alcanzado el 100% de cumplimiento del curso preparatorio.',
    'SES_Y_BANDEJA',
    'Registrado_Sin_SES',
    TRUE
  ),
  (
    '90000000-0000-4000-8000-000000000002'::uuid,
    '10000000-0000-4000-8000-000000000102'::uuid,
    '60000000-0000-4000-8000-000000000002'::uuid,
    '50000000-0000-4000-8000-000000000005'::uuid,
    'EVIDENCIA_RECHAZADA',
    0,
    'Observaciones en evidencia: Proyecto Diagnóstico Estratégico (MBA)',
    'Estimado/a Valeria Cevallos Romero, su evidencia requiere correcciones: Falta proyectar el flujo de caja a 3 años y anexar conclusiones ejecutivas.',
    'SES_Y_BANDEJA',
    'Registrado_Sin_SES',
    FALSE
  ),
  (
    '90000000-0000-4000-8000-000000000003'::uuid,
    '10000000-0000-4000-8000-000000000102'::uuid,
    '60000000-0000-4000-8000-000000000002'::uuid,
    NULL,
    'ALERTA_VENCIMIENTO',
    10,
    'Recordatorio automático (10 días): Cierre de curso preparatorio MBA',
    'Restan menos de 10 días para el cierre del curso Fundamentos de Finanzas Corporativas y Estrategia. Complete sus evidencias pendientes.',
    'SES_Y_BANDEJA',
    'Registrado_Sin_SES',
    FALSE
  ),
  (
    '90000000-0000-4000-8000-000000000004'::uuid,
    '10000000-0000-4000-8000-000000000103'::uuid,
    '60000000-0000-4000-8000-000000000003'::uuid,
    NULL,
    'ALERTA_VENCIMIENTO',
    3,
    'Alerta urgente (3 días): Vencimiento próximo — Maestría en Gestión de Proyectos',
    'Estimado/a Mateo Zambrano León, restan 3 días para el cierre del curso preparatorio y no registra evidencias aprobadas. Comuníquese con su tutor Mgs. Gabriela Paredes.',
    'SES_Y_BANDEJA',
    'Registrado_Sin_SES',
    FALSE
  )
ON CONFLICT DO NOTHING;

-- ============================================================================
-- 13. REGISTRO INICIAL EN BITÁCORA DE AUDITORÍA (SOLO INSERCIÓN)
-- ============================================================================
INSERT INTO bitacora_auditoria (
  id_actor, nombre_actor, rol_actor, id_postulante_afectado,
  accion, entidad, entidad_id, detalle, metadata_json
)
SELECT
  '10000000-0000-4000-8000-000000000001'::uuid,
  'Administrador Posgrados UIDE',
  'Administrador',
  NULL,
  'INICIALIZACION_BASE_DATOS',
  'sistema',
  'maestrias-uide-cloud',
  'Carga inicial idempotente de esquema 3FN, roles, criterios de riesgo y datos institucionales UIDE.',
  '{"version":"1.0.0","programas":3,"cursos":3,"actividades":7,"postulantes":4}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM bitacora_auditoria);

COMMIT;
