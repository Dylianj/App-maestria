# Manual Técnico, Modelo de Datos y Guía de Uso — `maestrias-uide-cloud`

**Plataforma de Gestión y Seguimiento de Cursos Preparatorios de Maestrías — Universidad Internacional del Ecuador (UIDE)**

---

## 1. Arquitectura AWS Serverless

### 1.1 Componentes del Sistema

```text
[Navegador Web — React 19 / Vite / Tailwind]
   │  HTTPS (SPA estática)                 │  HTTPS + Bearer JWT (30 min deslizante)
   ▼                                       ▼
[Amazon CloudFront (OAC)]          [Amazon API Gateway HTTP API v2.0]
   │                                       │  CORS estricto a FrontendOrigin
   ▼                                       ▼
[S3 Frontend Privado]              [6 Lambdas Node.js 20 ESM + SharedLayer (/opt/nodejs/src/*)]
                                      ├── maestrias-auth-users-prod
                                      ├── maestrias-programs-courses-prod
                                      ├── maestrias-evidences-s3-prod ──► [S3 Evidencias Privado (VPC Gateway Endpoint)]
                                      ├── maestrias-tracking-risk-prod
                                      ├── maestrias-alerts-notifications-prod ◄── [EventBridge cron(0 12 * * ? *)]
                                      └── maestrias-dashboard-reports-prod
                                           │
                                           ├──► [Amazon RDS PostgreSQL 16 (Privado VPC, SSL, TCP 5432)]
                                           └──► [Amazon SES (Envío de correo no bloqueante)]
```

### 1.2 Flujo de Peticiones
1. El usuario accede a la SPA servida por **CloudFront + OAC** desde un bucket S3 completamente privado.
2. El cliente REST (`src/api.ts`) envía solicitudes HTTPS a `VITE_API_BASE_URL` adjuntando `Authorization: Bearer <JWT>` (guardado en `sessionStorage`).
3. Cada Lambda importa `/opt/nodejs/src/{db,auth,http,risk}.mjs` desde `SharedLayer`:
   - `auth.mjs` verifica firma `HMAC-SHA256` en tiempo constante (`crypto.timingSafeEqual`), consulta el usuario activo y rol vigente en PostgreSQL, y emite un nuevo JWT de 30 minutos devuelto en la cabecera `X-Renewed-Token`.
   - `src/api.ts` intercepta `X-Renewed-Token` en cada respuesta exitosa y renueva silenciosamente la sesión; ante cualquier `401`, limpia `sessionStorage` y retorna al login.
4. Para archivos (documentos personales y evidencias hasta **5 MB**), `maestrias-evidences-s3-prod` valida tipo MIME y firma binaria (*magic bytes*), ejecuta `PutObject` en S3 privado con cifrado `AES256`, y entrega lecturas únicamente mediante **URLs prefirmadas de 300 segundos** tras validar rol y propiedad del expediente.

### 1.3 Decisiones Técnicas Clave
- **Arquitectura Serverless por dominio (6 Lambdas + 6 roles IAM):** aislamiento de privilegios (solo `EvidencesS3Role` tiene permisos sobre los prefijos `personal/*` y `evidences/*` del bucket S3) y escalado automático con costo cercano a cero en baja demanda.
- **Amazon RDS PostgreSQL 16 privado sin NAT Gateway:** `template.yaml` crea `LambdaSecurityGroup` y la regla `RdsIngressFromLambdas` (TCP `5432` exclusivamente desde las Lambdas), combinada con un **VPC Gateway Endpoint para S3** (sin costo por hora).
- **Cero librerías externas de autenticación y cero IA:** hashing nativo `crypto.scryptSync` + JWT `HS256` nativo y motor de riesgo 100 % determinista desde `config_riesgo`.
- **Amazon SES estrictamente no bloqueante:** `sendAndLogNotification()` inserta primero el registro en `notificacion_alerta` con `ON CONFLICT DO NOTHING` y encapsula `SendEmailCommand` en `try/catch`; si `SES_ENABLED=false` o la cuenta está en Sandbox, registra `Registrado_Sin_SES` o `Fallido` sin interrumpir jamás la operación académica.
- **Despliegue OIDC sin llaves estáticas:** `.github/workflows/deploy-frontend.yml` asume `AWS_DEPLOY_ROLE_ARN` mediante `id-token: write`, eliminando `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`.

---

## 2. Matriz RBAC de los 4 Roles

Los roles se almacenan en la tabla `rol` y se cargan dinámicamente en la interfaz mediante `GET /api/catalogs` (nunca codificados en `<select>`). El control de acceso se aplica en el servidor **a nivel de ruta y a nivel de fila**.

| Funcionalidad / Recurso | Administrador (`ADMIN`) | Coordinador de Programa (`COORDINADOR`) | Tutor (`TUTOR`) | Postulante (`POSTULANTE`) |
|---|:---:|:---:|:---:|:---:|
| Gestión de usuarios, roles y reset de contraseñas (`/api/users`) | Total | Lectura (staff/postulantes) | Lectura (solo asignados) | Denegado (`403`) |
| Configurar `config_riesgo` (`/api/config/risk` PUT) | Total | Solo lectura | Solo lectura | Solo lectura |
| Crear/editar programas, convocatorias, cursos y actividades (`<=100%`) | Total | Total | Solo lectura | Solo lectura (activos) |
| Asignar tutor a inscripciones (`PATCH /api/enrollments/{id}/tutor`) | Total | Total | Denegado (`403`) | Denegado (`403`) |
| Auto-registro, perfil propio, documentos personales S3 e inscripción | Total | — | — | Propio únicamente |
| Cargar evidencias de actividades (`POST /api/evidences/upload`) | Total | Denegado | Denegado | Solo propias inscripciones |
| Subir adjunto opcional de seguimiento (`scope: "followup"`) | Total | Total | Solo asignados | Denegado (`403`) |
| Descargar/previsualizar archivos S3 (URL prefirmada 300 s) | Todos | Todos | Solo asignados | Solo propios |
| Revisar evidencias (`Aprobada` / `Rechazada` con observación) | Todas | Todas | Solo asignados | Denegado (`403`) |
| Registrar seguimientos (`SEG-AAAA-NNNN`) | Todos | Todos | Solo asignados | Solo lectura propios |
| Ejecutar barrido manual `POST /api/notifications/run-deadline-check` | Permitido | Permitido | Denegado (`403`) | Denegado (`403`) |
| Dashboard (8 KPIs + 6 gráficas) | Global | Global | Filtrado a asignados | No aplica (usa Portal) |
| Reporte Individual PDF | Todos | Todos | Solo asignados | Solo propios |
| Matriz Consolidada y Trazabilidad (PDF / Excel `.xlsx`) | Global | Global | Solo asignados | Denegado (`403`) |
| Bitácora global de auditoría (`GET /api/audit-logs`) | Permitido | Permitido | Denegado (`403`) | Denegado (`403`) |

---

## 3. Modelo de Datos (PostgreSQL 16 — Estricto 3FN)

### 3.1 Resumen de las 13 Tablas (`infrastructure/rds/01_schema.sql`)

| # | Tabla | Propósito y Relaciones Clave |
|---:|---|---|
| 1 | `rol` | Catálogo dinámico de roles (`ADMIN`, `COORDINADOR`, `TUTOR`, `POSTULANTE`). |
| 2 | `usuario` | Cuentas del sistema (`id_rol -> rol`), `password_hash` con validación `scrypt$...` o `__BOOTSTRAP_REQUIRED__`, sede y estado `activo`. |
| 3 | `postulante_perfil` | Extensión 1:1 de `usuario` para postulantes: cédula/pasaporte (`UNIQUE`), teléfono, ciudad, título de pregrado y claves S3 privadas (`s3_key_documento_identidad`, `s3_key_titulo_pregrado`, `s3_key_hoja_vida`). |
| 4 | `config_riesgo` | Tabla singleton (`id_config = 1`) con umbrales deterministas de riesgo y arreglo `dias_alertas_vencimiento` (`ARRAY[15, 10, 5, 3, 1]`). |
| 5 | `programa_maestria` | Programas de posgrado UIDE (`codigo UNIQUE`, `facultad`, `id_coordinador -> usuario`). |
| 6 | `convocatoria` | Cohortes por programa (`id_programa -> programa_maestria`), restricción `fecha_cierre > fecha_inicio`, `porcentaje_minimo_aprobacion` y requisitos. |
| 7 | `curso_preparatorio` | Cursos asociados a una convocatoria (`id_convocatoria -> convocatoria`), `fecha_limite` y `plazo_maximo_dias`. |
| 8 | `actividad` | Entregables (`Certificado PDF` o `Proyecto`) por curso (`id_curso -> curso_preparatorio`). El trigger `trg_actividad_tope_ponderacion` usa `pg_advisory_xact_lock` para impedir que la suma exceda `100.00%`. |
| 9 | `inscripcion` | Relación `UNIQUE (id_postulante, id_curso)` con `id_tutor -> usuario`, estado (`En curso`, `Aprobado`, `No aprobado`, `Retirado`) y `ultima_actividad_en`. |
| 10 | `evidencia` | Metadatos S3 privados `UNIQUE (id_inscripcion, id_actividad)`, control de versiones, estado (`Pendiente`, `Aprobada`, `Rechazada`) y `CHECK` que exige `observaciones_revisor` (>= 5 caracteres) al rechazar. |
| 11 | `seguimiento` | Gestiones tutoriales con correlativo atómico `SEG-AAAA-NNNN` generado por `fn_generar_numero_seguimiento` (`pg_advisory_xact_lock`), 5 tipos de contacto, 5 resultados y 5 estados de caso. |
| 12 | `notificacion_alerta` | Bandeja institucional + registro de envío SES (`Enviado`, `Registrado_Sin_SES`, `Fallido`). |
| 13 | `bitacora_auditoria` | Registro cronológico **de solo inserción**: el trigger `trg_bitacora_solo_insercion` bloquea cualquier `UPDATE` o `DELETE`. |

### 3.2 Candado de Unicidad en `notificacion_alerta` (Cero Alertas Duplicadas)
Para evitar reenvíos repetidos ante ejecuciones diarias de EventBridge o disparadores manuales consecutivos:
- Restricción `uq_notificacion_alerta_dedupe`: `UNIQUE (id_inscripcion, id_actividad, tipo_evento, dias_anticipacion)` cubre alertas a nivel de actividad.
- Índice único parcial `uq_notificacion_vencimiento_curso`: `ON notificacion_alerta (id_inscripcion, tipo_evento, dias_anticipacion) WHERE tipo_evento = 'ALERTA_VENCIMIENTO' AND id_actividad IS NULL` cubre alertas a nivel de curso preparatorio.
- `sendAndLogNotification()` ejecuta `INSERT ... ON CONFLICT DO NOTHING RETURNING id_notificacion`; si `rowCount === 0`, omite el correo SES y retorna `Duplicado_Omitido`.

### 3.3 Motor Determinista de Riesgo y Alertas (`backend/layers/shared/nodejs/src/risk.mjs`)
- **Avance ponderado (%):** suma los `ponderacion_pct` de actividades cuya evidencia está `Aprobada` sobre el peso total del curso. Cuando alcanza `porcentaje_minimo_aprobacion` y todas las actividades obligatorias están aprobadas, `maestrias-evidences-s3-prod` actualiza automáticamente la inscripción a `Aprobado`.
- **Semáforo de riesgo (valores por defecto de `config_riesgo`):**
  - **Riesgo Alto (`#B91C1C`):** expediente cerrado sin aprobación (`No aprobado` / `Retirado`), plazo vencido con avance `< 100%`, inactividad `>= 7` días, `>= 2` seguimientos consecutivos `Sin respuesta`, o avance `0%` con `<= 5` días restantes.
  - **Riesgo Medio (`#B45309`):** avance `< 60%` con `<= 10` días restantes, al menos una evidencia `Rechazada` pendiente de subsanar, o actividades pendientes a `<= 10` días del cierre.
  - **Riesgo Bajo (`#15803D`):** curso `Aprobado` o avance acorde al cronograma sin alertas activas.
- **Alertas de vencimiento:** evaluadas diariamente a las `07:00 America/Guayaquil` (`cron(0 12 * * ? *)`) y bajo demanda vía `POST /api/notifications/run-deadline-check` para los hitos exactos **`15, 10, 5, 3 y 1 días`** antes de la fecha límite del curso y de cada actividad pendiente.

---

## 4. Guía Rápida de Uso por Rol

- **Administrador (`admin@uide.edu.ec`):**
  1. Complete el formulario único de *bootstrap* inicial en el primer acceso.
  2. En **Usuarios y Riesgo**, cree cuentas o asigne contraseñas iniciales a los usuarios sembrados (`cmendoza@uide.edu.ec`, `avillacis@uide.edu.ec`, `gparedes@uide.edu.ec`) y ajuste umbrales de `config_riesgo` si se requiere.
  3. Supervise **Dashboard Ejecutivo**, **Notificaciones y Alertas**, **Trazabilidad y Auditoría** y los 3 **Reportes PDF/Excel**.
- **Coordinador de Programa (`cmendoza@uide.edu.ec`):**
  1. En **Programas y Cursos**, administre programas, convocatorias, cursos y actividades (el sistema bloquea sumas `> 100%` y advierte si la suma es `< 100%`).
  2. En **Seguimiento Tutorial**, asigne tutores a las inscripciones y revise evidencias.
  3. En **Notificaciones y Alertas**, ejecute el barrido bajo demanda y descargue reportes consolidados.
- **Tutor (`avillacis@uide.edu.ec`, `gparedes@uide.edu.ec`):**
  1. Consulte en **Dashboard Ejecutivo** los indicadores filtrados exclusivamente a sus postulantes asignados.
  2. En **Seguimiento Tutorial**, descargue evidencias (URL prefirmada 300 s), apruebe o rechace con observaciones obligatorias y registre seguimientos `SEG-AAAA-NNNN` (con adjunto opcional en S3).
- **Postulante (`smorales@postulantes.uide.edu.ec` o cuenta registrada públicamente):**
  1. Complete su perfil y cargue sus documentos personales (`documento_identidad`, `titulo_pregrado`, `hoja_vida`) en S3 privado.
  2. Inscríbase en un curso preparatorio disponible, suba evidencias PDF/imagen/ZIP (<= 5 MB), revise observaciones del tutor y descargue su **Reporte Individual PDF**.

---

## 5. Guion de Demostración en Vivo (12 Puntos E2E)

Este guion coincide punto por punto con las 12 verificaciones automatizadas de `scripts/smoke-test.mjs`:

1. **Roles dinámicos:** Verificar en **Usuarios y Riesgo** (o `GET /api/catalogs`) que los 4 roles provienen de PostgreSQL (`Administrador`, `Coordinador de Programa`, `Tutor`, `Postulante`).
2. **Primer acceso seguro y sesión deslizante:** Inicializar `admin@uide.edu.ec` mediante `bootstrap-admin` (o iniciar sesión) y comprobar en DevTools Network la cabecera `X-Renewed-Token` en cada solicitud.
3. **Protección 401:** Confirmar que cualquier consulta sin token Bearer (ej. `GET /api/dashboard`) responde `401`.
4. **Configuración de riesgo:** Abrir **Usuarios y Riesgo → Motor de Riesgo y Alertas** y confirmar los umbrales cargados desde `config_riesgo`.
5. **Ponderaciones `<= 100%`:** En **Programas y Cursos → Actividades**, intentar agregar una actividad que supere el `100%` y comprobar el rechazo controlado (`400`) desde el trigger de BD.
6. **Registro público + aislamiento RBAC:** Registrar un nuevo Postulante desde **Registro Postulante** y comprobar que solo ve su propio portal (las rutas de administración devuelven `403`).
7. **Documentos personales S3 + URL 300 s:** Como Postulante, subir una hoja de vida en PDF (<= 5 MB) y abrirla mediante el botón **Ver** (genera URL prefirmada de 300 s).
8. **Inscripción y carga de evidencia S3:** Inscribir al Postulante en un curso preparatorio, cargar un certificado PDF en la primera actividad y verificar la descarga prefirmada de 300 s.
9. **Revisión de evidencia:** Como Administrador/Tutor/Coordinador, intentar rechazar sin observaciones (rechazado por validación), luego aprobar la evidencia y confirmar el recálculo automático del avance ponderado.
10. **Seguimiento `SEG-AAAA-NNNN`:** Registrar un nuevo seguimiento tutorial (con adjunto opcional) y verificar la asignación automática del correlativo `SEG-2026-NNNN` y su reflejo en auditoría.
11. **Alertas sin duplicados:** En **Notificaciones y Alertas**, presionar **"Ejecutar verificación de vencimientos"** dos veces seguidas y comprobar que en la segunda ejecución `alertsCreated = 0` (`duplicatesSkipped >= 0`).
12. **Dashboard, Trazabilidad y 3 Reportes:** Mostrar los 8 KPIs enteros y las 6 gráficas en **Dashboard Ejecutivo**, la línea de tiempo unificada en **Trazabilidad y Auditoría**, y descargar en vivo desde **Reportes PDF / Excel**:
    - Reporte Individual PDF
    - Matriz Consolidada (PDF y Excel `.xlsx`)
    - Informe de Trazabilidad (PDF y Excel `.xlsx`)
