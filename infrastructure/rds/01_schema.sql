-- ============================================================================
-- Plataforma de Gestión y Seguimiento de Cursos Preparatorios de Maestrías — UIDE
-- Proyecto: maestrias-uide-cloud
-- Motor: Amazon RDS PostgreSQL 16 (Estricto 3FN)
-- Archivo: infrastructure/rds/01_schema.sql
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. ROLES, USUARIOS Y PERFIL DEL POSTULANTE
-- ============================================================================

CREATE TABLE IF NOT EXISTS rol (
  id_rol       SMALLSERIAL  PRIMARY KEY,
  codigo       VARCHAR(30)  NOT NULL UNIQUE
               CHECK (codigo IN ('ADMIN', 'COORDINADOR', 'TUTOR', 'POSTULANTE')),
  nombre       VARCHAR(60)  NOT NULL UNIQUE,
  descripcion  TEXT         NOT NULL DEFAULT '',
  activo       BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_en    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS usuario (
  id_usuario            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_rol                SMALLINT     NOT NULL REFERENCES rol(id_rol)
                        ON UPDATE RESTRICT ON DELETE RESTRICT,
  correo                VARCHAR(160) NOT NULL UNIQUE
                        CHECK (correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  nombre_completo       VARCHAR(150) NOT NULL
                        CHECK (char_length(trim(nombre_completo)) >= 2),
  -- Hash nativo Node.js crypto.scrypt: scrypt$<salt_hex>$<dk_hex>
  -- Las cuentas sembradas usan '__BOOTSTRAP_REQUIRED__' hasta configurar contraseña.
  password_hash         TEXT         NOT NULL
                        CHECK (
                          password_hash = '__BOOTSTRAP_REQUIRED__'
                          OR password_hash ~ '^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$'
                        ),
  sede                  VARCHAR(30)  NOT NULL DEFAULT 'Quito'
                        CHECK (sede IN ('Quito', 'Guayaquil', 'Loja', 'En línea')),
  activo                BOOLEAN      NOT NULL DEFAULT TRUE,
  requiere_cambio_clave BOOLEAN      NOT NULL DEFAULT FALSE,
  ultimo_acceso_en      TIMESTAMPTZ,
  creado_en             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS postulante_perfil (
  id_usuario                    UUID         PRIMARY KEY
                                REFERENCES usuario(id_usuario) ON DELETE CASCADE,
  documento_identidad           VARCHAR(30)  UNIQUE,
  telefono                      VARCHAR(30)  NOT NULL DEFAULT '',
  ciudad                        VARCHAR(80)  NOT NULL DEFAULT 'Quito',
  titulo_pregrado               VARCHAR(180) NOT NULL DEFAULT '',
  -- Claves S3 privadas (acceso exclusivo vía URL prefirmada 300s)
  s3_key_documento_identidad    TEXT,
  s3_key_titulo_pregrado        TEXT,
  s3_key_hoja_vida              TEXT,
  perfil_completo               BOOLEAN      NOT NULL DEFAULT FALSE,
  creado_en                     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en                TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. CONFIGURACIÓN DETERMINISTA DE RIESGO Y PLAZOS (SINGLETON)
-- ============================================================================

CREATE TABLE IF NOT EXISTS config_riesgo (
  id_config                       SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (id_config = 1),
  plazo_maximo_dias               SMALLINT     NOT NULL DEFAULT 45
                                  CHECK (plazo_maximo_dias BETWEEN 1 AND 365),
  dias_inactividad_riesgo_alto    SMALLINT     NOT NULL DEFAULT 7
                                  CHECK (dias_inactividad_riesgo_alto BETWEEN 1 AND 90),
  seguimientos_sin_respuesta_alto SMALLINT     NOT NULL DEFAULT 2
                                  CHECK (seguimientos_sin_respuesta_alto BETWEEN 1 AND 20),
  avance_minimo_riesgo_medio      NUMERIC(5,2) NOT NULL DEFAULT 60.00
                                  CHECK (avance_minimo_riesgo_medio BETWEEN 10.00 AND 95.00),
  dias_proximidad_riesgo_medio    SMALLINT     NOT NULL DEFAULT 10
                                  CHECK (dias_proximidad_riesgo_medio BETWEEN 1 AND 60),
  dias_proximidad_riesgo_alto     SMALLINT     NOT NULL DEFAULT 5
                                  CHECK (dias_proximidad_riesgo_alto BETWEEN 1 AND 30),
  porcentaje_aprobacion_default   NUMERIC(5,2) NOT NULL DEFAULT 80.00
                                  CHECK (porcentaje_aprobacion_default BETWEEN 50.00 AND 100.00),
  dias_alertas_vencimiento        SMALLINT[]   NOT NULL DEFAULT ARRAY[15, 10, 5, 3, 1]::SMALLINT[]
                                  CHECK (cardinality(dias_alertas_vencimiento) BETWEEN 1 AND 10),
  actualizado_por                 UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  actualizado_en                  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_proximidad_riesgo CHECK (dias_proximidad_riesgo_alto <= dias_proximidad_riesgo_medio)
);

-- ============================================================================
-- 3. PROGRAMAS DE MAESTRÍA, CONVOCATORIAS, CURSOS Y ACTIVIDADES (3FN)
-- ============================================================================

CREATE TABLE IF NOT EXISTS programa_maestria (
  id_programa     UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo          VARCHAR(30)  NOT NULL UNIQUE
                  CHECK (char_length(trim(codigo)) >= 2),
  nombre          VARCHAR(180) NOT NULL
                  CHECK (char_length(trim(nombre)) >= 3),
  facultad        VARCHAR(150) NOT NULL
                  CHECK (char_length(trim(facultad)) >= 2),
  id_coordinador  UUID         NOT NULL REFERENCES usuario(id_usuario)
                  ON UPDATE RESTRICT ON DELETE RESTRICT,
  activo          BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_en       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS convocatoria (
  id_convocatoria              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_programa                  UUID         NOT NULL REFERENCES programa_maestria(id_programa)
                               ON UPDATE RESTRICT ON DELETE RESTRICT,
  codigo                       VARCHAR(40)  NOT NULL
                               CHECK (char_length(trim(codigo)) >= 2),
  nombre                       VARCHAR(120) NOT NULL
                               CHECK (char_length(trim(nombre)) >= 2),
  fecha_inicio                 DATE         NOT NULL,
  fecha_cierre                 DATE         NOT NULL,
  porcentaje_minimo_aprobacion NUMERIC(5,2) NOT NULL DEFAULT 80.00
                               CHECK (porcentaje_minimo_aprobacion BETWEEN 50.00 AND 100.00),
  requisitos_aprobacion        TEXT         NOT NULL DEFAULT '',
  activa                       BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_por                   UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  creado_en                    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_convocatoria_programa_codigo UNIQUE (id_programa, codigo),
  CONSTRAINT chk_convocatoria_fechas CHECK (fecha_cierre > fecha_inicio)
);

CREATE TABLE IF NOT EXISTS curso_preparatorio (
  id_curso           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_convocatoria    UUID         NOT NULL REFERENCES convocatoria(id_convocatoria)
                     ON UPDATE RESTRICT ON DELETE RESTRICT,
  codigo             VARCHAR(30)  NOT NULL
                     CHECK (char_length(trim(codigo)) >= 2),
  nombre             VARCHAR(180) NOT NULL
                     CHECK (char_length(trim(nombre)) >= 3),
  descripcion        TEXT         NOT NULL DEFAULT '',
  fecha_limite       DATE         NOT NULL,
  plazo_maximo_dias  SMALLINT     NOT NULL DEFAULT 45
                     CHECK (plazo_maximo_dias BETWEEN 1 AND 365),
  activo             BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_por         UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  creado_en          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_curso_convocatoria_codigo UNIQUE (id_convocatoria, codigo)
);

CREATE TABLE IF NOT EXISTS actividad (
  id_actividad     UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_curso         UUID         NOT NULL REFERENCES curso_preparatorio(id_curso)
                   ON UPDATE RESTRICT ON DELETE CASCADE,
  titulo           VARCHAR(180) NOT NULL
                   CHECK (char_length(trim(titulo)) >= 3),
  descripcion      TEXT         NOT NULL DEFAULT '',
  tipo             VARCHAR(30)  NOT NULL
                   CHECK (tipo IN ('Certificado PDF', 'Proyecto')),
  ponderacion_pct  NUMERIC(5,2) NOT NULL
                   CHECK (ponderacion_pct > 0.00 AND ponderacion_pct <= 100.00),
  fecha_limite     DATE         NOT NULL,
  obligatoria      BOOLEAN      NOT NULL DEFAULT TRUE,
  orden            SMALLINT     NOT NULL DEFAULT 1
                   CHECK (orden BETWEEN 1 AND 100),
  creado_por       UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  creado_en        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. INSCRIPCIONES, EVIDENCIAS EN S3 PRIVADO Y SEGUIMIENTOS
-- ============================================================================

CREATE TABLE IF NOT EXISTS inscripcion (
  id_inscripcion         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  id_postulante          UUID        NOT NULL REFERENCES usuario(id_usuario)
                         ON UPDATE RESTRICT ON DELETE RESTRICT,
  id_curso               UUID        NOT NULL REFERENCES curso_preparatorio(id_curso)
                         ON UPDATE RESTRICT ON DELETE RESTRICT,
  id_tutor               UUID        REFERENCES usuario(id_usuario)
                         ON UPDATE RESTRICT ON DELETE SET NULL,
  fecha_inscripcion      DATE        NOT NULL DEFAULT CURRENT_DATE,
  fecha_limite_override  DATE,
  estado                 VARCHAR(20) NOT NULL DEFAULT 'En curso'
                         CHECK (estado IN ('En curso', 'Aprobado', 'No aprobado', 'Retirado')),
  ultima_actividad_en    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  creado_en              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_inscripcion_postulante_curso UNIQUE (id_postulante, id_curso)
);

CREATE TABLE IF NOT EXISTS evidencia (
  id_evidencia             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_inscripcion           UUID         NOT NULL REFERENCES inscripcion(id_inscripcion)
                           ON UPDATE RESTRICT ON DELETE CASCADE,
  id_actividad             UUID         NOT NULL REFERENCES actividad(id_actividad)
                           ON UPDATE RESTRICT ON DELETE RESTRICT,
  s3_bucket                VARCHAR(120) NOT NULL,
  s3_key                   TEXT         NOT NULL UNIQUE,
  nombre_archivo           VARCHAR(220) NOT NULL
                           CHECK (char_length(trim(nombre_archivo)) >= 1),
  mime_type                VARCHAR(100) NOT NULL
                           CHECK (mime_type IN (
                             'application/pdf',
                             'image/webp',
                             'image/png',
                             'image/jpeg',
                             'application/zip'
                           )),
  tamano_bytes             INTEGER      NOT NULL
                           CHECK (tamano_bytes > 0 AND tamano_bytes <= 15728640),
  estado                   VARCHAR(20)  NOT NULL DEFAULT 'Pendiente'
                           CHECK (estado IN ('Pendiente', 'Aprobada', 'Rechazada')),
  observaciones_postulante TEXT         NOT NULL DEFAULT '',
  observaciones_revisor    TEXT         NOT NULL DEFAULT '',
  revisado_por             UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  revisado_en              TIMESTAMPTZ,
  version                  SMALLINT     NOT NULL DEFAULT 1 CHECK (version >= 1),
  cargado_en               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  actualizado_en           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_evidencia_inscripcion_actividad UNIQUE (id_inscripcion, id_actividad),
  CONSTRAINT chk_evidencia_observacion_rechazo CHECK (
    estado <> 'Rechazada' OR char_length(trim(observaciones_revisor)) >= 5
  )
);

CREATE TABLE IF NOT EXISTS seguimiento (
  id_seguimiento         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  numero_seguimiento     VARCHAR(20)  NOT NULL UNIQUE
                         CHECK (numero_seguimiento ~ '^SEG-[0-9]{4}-[0-9]{4}$'),
  id_inscripcion         UUID         NOT NULL REFERENCES inscripcion(id_inscripcion)
                         ON UPDATE RESTRICT ON DELETE CASCADE,
  id_tutor               UUID         NOT NULL REFERENCES usuario(id_usuario)
                         ON UPDATE RESTRICT ON DELETE RESTRICT,
  id_evidencia_asociada  UUID         REFERENCES evidencia(id_evidencia) ON DELETE SET NULL,
  fecha_contacto         DATE         NOT NULL,
  hora_contacto          TIME         NOT NULL,
  tipo_contacto          VARCHAR(30)  NOT NULL
                         CHECK (tipo_contacto IN (
                           'Llamada telefónica',
                           'Correo electrónico',
                           'WhatsApp',
                           'Videoconferencia',
                           'Reunión presencial'
                         )),
  accion_realizada       VARCHAR(400) NOT NULL
                         CHECK (char_length(trim(accion_realizada)) >= 3),
  resultado              VARCHAR(40)  NOT NULL
                         CHECK (resultado IN (
                           'Contactado efectivo',
                           'Compromiso adquirido',
                           'Sin respuesta',
                           'Caso regularizado',
                           'Escalado a Coordinación'
                         )),
  compromisos            TEXT         NOT NULL DEFAULT '',
  observaciones          TEXT         NOT NULL
                         CHECK (char_length(trim(observaciones)) >= 3),
  recomendaciones        TEXT         NOT NULL DEFAULT '',
  respuesta_postulante   TEXT         NOT NULL DEFAULT '',
  proxima_accion         VARCHAR(500) NOT NULL DEFAULT '',
  estado_caso            VARCHAR(35)  NOT NULL
                         CHECK (estado_caso IN (
                           'Abierto',
                           'En monitoreo',
                           'En riesgo',
                           'Cerrado — Aprobado',
                           'Cerrado — Desistimiento'
                         )),
  creado_en              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. NOTIFICACIONES, ALERTAS AUTOMÁTICAS Y BITÁCORA DE AUDITORÍA (SOLO INSERCIÓN)
-- ============================================================================

CREATE TABLE IF NOT EXISTS notificacion_alerta (
  id_notificacion    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_destinatario    UUID         NOT NULL REFERENCES usuario(id_usuario) ON DELETE CASCADE,
  id_inscripcion     UUID         REFERENCES inscripcion(id_inscripcion) ON DELETE CASCADE,
  id_actividad       UUID         REFERENCES actividad(id_actividad) ON DELETE CASCADE,
  tipo_evento        VARCHAR(40)  NOT NULL
                     CHECK (tipo_evento IN (
                       'REGISTRO',
                       'INSCRIPCION',
                       'CARGA_DOCUMENTO',
                       'EVIDENCIA_APROBADA',
                       'EVIDENCIA_RECHAZADA',
                       'ALERTA_VENCIMIENTO',
                       'SEGUIMIENTO_REGISTRADO'
                     )),
  dias_anticipacion  SMALLINT     NOT NULL DEFAULT 0
                     CHECK (dias_anticipacion IN (0, 1, 3, 5, 10, 15)),
  asunto             VARCHAR(220) NOT NULL,
  cuerpo             TEXT         NOT NULL,
  canal              VARCHAR(20)  NOT NULL DEFAULT 'SES_Y_BANDEJA'
                     CHECK (canal IN ('SES_Y_BANDEJA', 'SOLO_BANDEJA')),
  estado_envio_ses   VARCHAR(25)  NOT NULL DEFAULT 'Registrado_Sin_SES'
                     CHECK (estado_envio_ses IN ('Enviado', 'Registrado_Sin_SES', 'Fallido')),
  ses_message_id     VARCHAR(180),
  leida              BOOLEAN      NOT NULL DEFAULT FALSE,
  enviado_en         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_notificacion_alerta_dedupe
    UNIQUE (id_inscripcion, id_actividad, tipo_evento, dias_anticipacion)
);

-- Garantiza cero alertas duplicadas a nivel de curso (cuando id_actividad IS NULL)
CREATE UNIQUE INDEX IF NOT EXISTS uq_notificacion_vencimiento_curso
  ON notificacion_alerta (id_inscripcion, tipo_evento, dias_anticipacion)
  WHERE tipo_evento = 'ALERTA_VENCIMIENTO' AND id_actividad IS NULL;

CREATE TABLE IF NOT EXISTS bitacora_auditoria (
  id_auditoria            BIGSERIAL    PRIMARY KEY,
  fecha_hora              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  id_actor                UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  nombre_actor            VARCHAR(150) NOT NULL,
  rol_actor               VARCHAR(60)  NOT NULL,
  id_postulante_afectado  UUID         REFERENCES usuario(id_usuario) ON DELETE SET NULL,
  accion                  VARCHAR(80)  NOT NULL,
  entidad                 VARCHAR(60)  NOT NULL,
  entidad_id              VARCHAR(128) NOT NULL DEFAULT '',
  detalle                 TEXT         NOT NULL,
  metadata_json           JSONB        NOT NULL DEFAULT '{}'::jsonb
);

-- ============================================================================
-- 6. TRIGGERS Y FUNCIONES TRANSACCIONALES DE INTEGRIDAD
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_set_actualizado_en()
RETURNS TRIGGER AS $$
BEGIN
  NEW.actualizado_en := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_usuario_actualizado ON usuario;
CREATE TRIGGER trg_usuario_actualizado
  BEFORE UPDATE ON usuario FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_postulante_perfil_actualizado ON postulante_perfil;
CREATE TRIGGER trg_postulante_perfil_actualizado
  BEFORE UPDATE ON postulante_perfil FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_programa_actualizado ON programa_maestria;
CREATE TRIGGER trg_programa_actualizado
  BEFORE UPDATE ON programa_maestria FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_convocatoria_actualizado ON convocatoria;
CREATE TRIGGER trg_convocatoria_actualizado
  BEFORE UPDATE ON convocatoria FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_curso_actualizado ON curso_preparatorio;
CREATE TRIGGER trg_curso_actualizado
  BEFORE UPDATE ON curso_preparatorio FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_actividad_actualizado ON actividad;
CREATE TRIGGER trg_actividad_actualizado
  BEFORE UPDATE ON actividad FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_inscripcion_actualizado ON inscripcion;
CREATE TRIGGER trg_inscripcion_actualizado
  BEFORE UPDATE ON inscripcion FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

DROP TRIGGER IF EXISTS trg_evidencia_actualizado ON evidencia;
CREATE TRIGGER trg_evidencia_actualizado
  BEFORE UPDATE ON evidencia FOR EACH ROW EXECUTE FUNCTION fn_set_actualizado_en();

-- Impide que la suma de ponderaciones de un curso supere el 100.00%
CREATE OR REPLACE FUNCTION fn_validar_tope_ponderacion()
RETURNS TRIGGER AS $$
DECLARE
  v_total NUMERIC(6,2);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('actividad_peso_' || NEW.id_curso::text));
  SELECT COALESCE(SUM(ponderacion_pct), 0)
    INTO v_total
    FROM actividad
   WHERE id_curso = NEW.id_curso
     AND id_actividad <> COALESCE(NEW.id_actividad, '00000000-0000-0000-0000-000000000000'::uuid);

  IF (v_total + NEW.ponderacion_pct) > 100.00 THEN
    RAISE EXCEPTION 'La suma de ponderaciones del curso (%) excede el 100%% permitido.',
      (v_total + NEW.ponderacion_pct);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_actividad_tope_ponderacion ON actividad;
CREATE TRIGGER trg_actividad_tope_ponderacion
  BEFORE INSERT OR UPDATE OF ponderacion_pct, id_curso ON actividad
  FOR EACH ROW EXECUTE FUNCTION fn_validar_tope_ponderacion();

-- Solo inserción en bitacora_auditoria (bloquea UPDATE y DELETE)
CREATE OR REPLACE FUNCTION fn_bloquear_mutacion_auditoria()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'bitacora_auditoria es de solo inserción: no se permiten operaciones UPDATE ni DELETE.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bitacora_solo_insercion ON bitacora_auditoria;
CREATE TRIGGER trg_bitacora_solo_insercion
  BEFORE UPDATE OR DELETE ON bitacora_auditoria
  FOR EACH ROW EXECUTE FUNCTION fn_bloquear_mutacion_auditoria();

-- Generador transaccional de correlativo SEG-AAAA-NNNN con pg_advisory_xact_lock
CREATE OR REPLACE FUNCTION fn_generar_numero_seguimiento(p_anio INTEGER DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::INTEGER)
RETURNS VARCHAR(20) AS $$
DECLARE
  v_max_num INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('seguimiento_correlativo_' || p_anio::text));
  SELECT COALESCE(MAX(RIGHT(numero_seguimiento, 4)::INTEGER), 0)
    INTO v_max_num
    FROM seguimiento
   WHERE numero_seguimiento LIKE ('SEG-' || p_anio::text || '-%');

  RETURN 'SEG-' || p_anio::text || '-' || LPAD((v_max_num + 1)::text, 4, '0');
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 7. ÍNDICES DE RENDIMIENTO
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_usuario_rol            ON usuario (id_rol) WHERE activo = TRUE;
CREATE INDEX IF NOT EXISTS idx_programa_coordinador   ON programa_maestria (id_coordinador);
CREATE INDEX IF NOT EXISTS idx_convocatoria_programa  ON convocatoria (id_programa, activa);
CREATE INDEX IF NOT EXISTS idx_curso_convocatoria     ON curso_preparatorio (id_convocatoria, fecha_limite);
CREATE INDEX IF NOT EXISTS idx_actividad_curso_orden  ON actividad (id_curso, orden);
CREATE INDEX IF NOT EXISTS idx_inscripcion_postulante ON inscripcion (id_postulante);
CREATE INDEX IF NOT EXISTS idx_inscripcion_tutor      ON inscripcion (id_tutor, estado);
CREATE INDEX IF NOT EXISTS idx_inscripcion_curso      ON inscripcion (id_curso, estado);
CREATE INDEX IF NOT EXISTS idx_evidencia_inscripcion  ON evidencia (id_inscripcion, estado);
CREATE INDEX IF NOT EXISTS idx_evidencia_actividad    ON evidencia (id_actividad);
CREATE INDEX IF NOT EXISTS idx_seguimiento_inscripc   ON seguimiento (id_inscripcion, fecha_contacto DESC, hora_contacto DESC);
CREATE INDEX IF NOT EXISTS idx_seguimiento_tutor      ON seguimiento (id_tutor, resultado);
CREATE INDEX IF NOT EXISTS idx_notif_destinatario     ON notificacion_alerta (id_destinatario, leida, enviado_en DESC);
CREATE INDEX IF NOT EXISTS idx_notif_inscripcion      ON notificacion_alerta (id_inscripcion, enviado_en DESC);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha        ON bitacora_auditoria (fecha_hora DESC);
CREATE INDEX IF NOT EXISTS idx_auditoria_postulante   ON bitacora_auditoria (id_postulante_afectado, fecha_hora DESC);
CREATE INDEX IF NOT EXISTS idx_auditoria_actor        ON bitacora_auditoria (id_actor, fecha_hora DESC);
