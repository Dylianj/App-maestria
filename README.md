# Plataforma de Gestión y Seguimiento de Cursos Preparatorios de Maestrías — UIDE (`maestrias-uide-cloud`)

Plataforma web institucional en arquitectura **100 % AWS Serverless** para estandarizar, monitorear, auditar y reportar los cursos preparatorios de postulantes a programas de maestría de la **Universidad Internacional del Ecuador (UIDE)**.

- **Cero IA / cero llaves externas:** cálculo de avance ponderado, semáforo de riesgo (`Alto` / `Medio` / `Bajo`) y alertas de vencimiento (`15, 10, 5, 3 y 1 días`) 100 % deterministas desde PostgreSQL.
- **Identidad institucional UIDE:** paleta `#F8F9FA`, `#FFFFFF` (`1px #E2E8F0`), `#0F265C`, `#910048` (`#730039` hover), `#FFC627` solo sobre fondos oscuros, semáforo semántico siempre con texto explícito (`#15803D`, `#B45309`, `#B91C1C`) y tipografías `Plus Jakarta Sans`, `Public Sans` y `JetBrains Mono` (`tabular-nums`).

---

## 1. Stack Tecnológico

| Capa | Tecnología |
|---|---|
| **Frontend (SPA)** | React 19, Vite 8, TypeScript, Tailwind CSS v4, Recharts, Lucide React |
| **Reportes en navegador** | `jspdf`, `jspdf-autotable` (PDF institucional UIDE) y `xlsx` (Excel `.xlsx`) |
| **API & Compute** | AWS API Gateway HTTP API v2.0 + 6 funciones AWS Lambda (Node.js 20 ESM) + Lambda Layer compartido (`AWS SAM`) |
| **Base de datos** | Amazon RDS PostgreSQL 16 (privado en VPC, SSL obligatorio, esquema estricto en 3FN) |
| **Almacenamiento privado** | Amazon S3 privado (documentos personales y evidencias hasta 5 MB, acceso de lectura exclusivo vía URL prefirmada de 300 s) |
| **Distribución web** | Amazon S3 privado + Amazon CloudFront (Origin Access Control — OAC) |
| **Notificaciones & Agenda** | Amazon EventBridge (barrido diario `cron(0 12 * * ? *)`, 07:00 America/Guayaquil) + Amazon SES no bloqueante |
| **CI/CD** | GitHub Actions con AWS OIDC (`aws-actions/configure-aws-credentials@v4`, sin llaves estáticas) |

---

## 2. Estructura Real del Repositorio

```text
maestrias-uide-cloud/
├── .env.example
├── .github/
│   └── workflows/
│       └── deploy-frontend.yml                 # Despliegue SPA S3 + CloudFront vía AWS OIDC
├── backend/
│   ├── layers/
│   │   └── shared/nodejs/
│   │       ├── package.json                    # pg, @aws-sdk/client-s3, s3-request-presigner, client-ses
│   │       └── src/
│   │           ├── auth.mjs                    # scrypt + timingSafeEqual + JWT HS256 (30 min) + RBAC + bootstrap
│   │           ├── db.mjs                      # Pool singleton SSL RDS + withTransaction + recordAudit + SES no bloqueante
│   │           ├── http.mjs                    # Normalización HTTP API v2.0 + CORS + validadores + manejo seguro PG
│   │           ├── risk.mjs                    # Motor determinista de avance ponderado y semáforo de riesgo
│   │           └── s3.mjs                      # Re-export ESM para SDK S3 y presigner
│   └── functions/
│       ├── maestrias-auth-users-prod/index.mjs
│       ├── maestrias-programs-courses-prod/index.mjs
│       ├── maestrias-evidences-s3-prod/index.mjs
│       ├── maestrias-tracking-risk-prod/index.mjs
│       ├── maestrias-alerts-notifications-prod/index.mjs
│       └── maestrias-dashboard-reports-prod/index.mjs
├── docs/
│   └── MANUAL_TECNICO_Y_USO.md
├── infrastructure/
│   └── rds/
│       ├── 01_schema.sql                       # 13 tablas 3FN, triggers, índices y correlativo SEG-AAAA-NNNN
│       └── 02_seed.sql                         # Semilla idempotente UIDE (sin contraseñas en texto plano)
├── scripts/
│   └── smoke-test.mjs                          # 12 verificaciones E2E con fetch nativo de Node 20
├── src/
│   ├── api.ts                                  # Cliente REST con sessionStorage JWT y renovación X-Renewed-Token
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   ├── types.ts
│   ├── components/
│   │   ├── LoginScreen.tsx                     # Incluye asistente único bootstrap-admin
│   │   └── UideBrand.tsx
│   ├── context/
│   │   └── AppDataContext.tsx
│   ├── utils/
│   │   └── reportExports.ts                    # Generación PDF y Excel desde /api/reports/*
│   └── views/
│       ├── AdminSettingsView.tsx
│       ├── ApplicantPortalView.tsx
│       ├── DashboardView.tsx
│       ├── NotificationsView.tsx
│       ├── ProgramsCoursesView.tsx
│       ├── ReportsView.tsx
│       ├── TraceabilityView.tsx
│       └── TutoringView.tsx
├── index.html
├── package.json
├── template.yaml                               # Plantilla AWS SAM (sin RDS ni NAT Gateway)
└── README.md
```

---

## 3. Requisitos Previos y Ejecución Local

### Requisitos
- **Node.js 20.x** y **npm**
- **AWS CLI v2** y **AWS SAM CLI** (para despliegue backend)
- **PostgreSQL client (`psql`)** (para aplicar `01_schema.sql` y `02_seed.sql`)

### Variables de entorno locales (`.env`)
Copie `.env.example` a `.env` y defina la URL base de su API Gateway HTTP API v2.0:

```bash
cp .env.example .env
```

Contenido de `.env`:
```env
VITE_API_BASE_URL="https://<api-id>.execute-api.<region>.amazonaws.com/prod"
```

### Comandos locales
```bash
npm install
npm run lint    # Verificación estricta de TypeScript (tsc --noEmit)
npm run dev     # Servidor local de desarrollo en puerto 3000
npm run build   # Compilación de producción en dist/
```

---

## 4. Manual de Despliegue Paso a Paso en AWS

> `template.yaml` **no crea** la instancia RDS ni NAT Gateways para evitar costos innecesarios y respetar la infraestructura existente. Siga el orden exacto a continuación.

### Paso 1 — Crear Amazon RDS PostgreSQL 16 privado en VPC
1. En **Amazon RDS → Create database**, cree una instancia **PostgreSQL 16** (ej. `db.t4g.micro` en Free Tier):
   - **Public access:** `No` (privado dentro de la VPC).
   - **Initial database name:** `maestrias_uide`.
   - **VPC & Subnet group:** seleccione su VPC y al menos 2 subredes privadas.
   - **Security Group:** cree/asigne un grupo exclusivo para RDS (ej. `sg-rds-maestrias`) y anote su **Security Group ID** (`RdsSecurityGroupId`), el **VPC ID** (`VpcId`), los **2 Subnet IDs** (`SubnetIds`) y el **Endpoint** (`RdsHost`).
   - Deje activado `rds.force_ssl = 1` (valor por defecto en PostgreSQL 16; `backend/layers/shared/nodejs/src/db.mjs` ya conecta con `ssl: { rejectUnauthorized: false }`).

### Paso 2 — Crear los 2 buckets S3 privados (Frontend y Evidencias)
1. **Bucket de evidencias privadas** (ej. `maestrias-uide-evidences-prod`):
   - **Block all public access:** activado (`ON`).
   - **Bucket Versioning:** habilitado (`Enabled`).
   - **Default encryption:** SSE-S3 (`AES256`).
   - **Lifecycle rule (recomendado):** expirar versiones no actuales tras 90 días y abortar cargas multiparte incompletas tras 7 días.
2. **Bucket del frontend SPA** (ej. `maestrias-uide-frontend-prod`):
   - **Block all public access:** activado (`ON`). El acceso web será exclusivamente mediante CloudFront OAC.

### Paso 3 — Crear VPC Gateway Endpoint para Amazon S3 (sin NAT Gateway)
Para que `maestrias-evidences-s3-prod` (ejecutándose en subredes privadas sin NAT Gateway) alcance S3 de forma privada y sin costo por hora:
1. En **VPC → Endpoints → Create endpoint**:
   - **Service name:** `com.amazonaws.<region>.s3` (tipo **Gateway**).
   - **VPC:** seleccione el mismo `VpcId`.
   - **Route tables:** asocie las tablas de ruteo de las subredes privadas donde corren las Lambdas.

> *(Opcional)* Si habilita envío real de correos con `SesEnabled=true` desde subredes privadas sin NAT Gateway, cree un **VPC Interface Endpoint** para `com.amazonaws.<region>.email-smtp` / SES o mantenga `SesEnabled=false` (el envío SES es 100 % no bloqueante y siempre registra en BD).

### Paso 4 — Configurar Amazon SES (opcional / no bloqueante)
1. En **Amazon SES → Verified identities**, verifique el remitente institucional (ej. `posgrados@uide.edu.ec`) para usar en `SesFromEmail`.
2. En modo Sandbox, verifique también los correos destinatarios de prueba o pase `SesEnabled=false` durante pruebas iniciales (todas las notificaciones quedarán registradas en `notificacion_alerta` con `estado_envio_ses = 'Registrado_Sin_SES'`).

### Paso 5 — Configurar CloudFront con Origin Access Control (OAC)
1. En **CloudFront → Create distribution**:
   - **Origin domain:** seleccione el bucket S3 privado del frontend (`maestrias-uide-frontend-prod`).
   - **Origin access:** seleccione **Origin access control settings (recommended)**, cree un OAC y copie la **Bucket Policy** generada por CloudFront en el bucket S3 del frontend.
   - **Viewer protocol policy:** `Redirect HTTP to HTTPS`.
   - **Default root object:** `index.html`.
   - **Custom error responses (SPA routing):** configure `403` y `404` hacia `/index.html` con código HTTP `200`.
2. Anote el **Distribution ID** (`CLOUDFRONT_DISTRIBUTION_ID`) y el dominio HTTPS exacto (ej. `https://d1234abcd.cloudfront.net`) para pasarlo como `FrontendOrigin` en `sam deploy`.

### Paso 6 — Compilar y desplegar el Backend con AWS SAM (`template.yaml`)
Genere un secreto JWT seguro de al menos 32 caracteres:
```bash
JWT_SECRET=$(openssl rand -hex 32)
```

Compile y despliegue el stack (incluye `SharedLayer`, `MaestriasHttpApi`, `LambdaSecurityGroup`, `RdsIngressFromLambdas` TCP `5432`, los 6 roles IAM, las 6 Lambdas y la regla EventBridge diaria):

```bash
sam build

sam deploy \
  --stack-name maestrias-uide-cloud-prod \
  --resolve-s3 \
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM \
  --region us-east-1 \
  --parameter-overrides \
    StageName=prod \
    VpcId=vpc-xxxxxxxxxxxxxxxxx \
    SubnetIds=subnet-aaaaaaaa,subnet-bbbbbbbb \
    RdsSecurityGroupId=sg-xxxxxxxxxxxxxxxxx \
    RdsHost=maestrias-uide.xxxxxxxxxxxx.us-east-1.rds.amazonaws.com \
    RdsPort=5432 \
    RdsDbName=maestrias_uide \
    RdsUser=postgres \
    RdsPassword='TU_PASSWORD_RDS' \
    JwtSecret="${JWT_SECRET}" \
    EvidencesBucketName=maestrias-uide-evidences-prod \
    FrontendOrigin=https://d1234abcd.cloudfront.net \
    SesFromEmail=posgrados@uide.edu.ec \
    SesEnabled=false
```

Al finalizar, anote el Output **`ApiEndpoint`** (ej. `https://abc123xyz.execute-api.us-east-1.amazonaws.com/prod`).

### Paso 7 — Inicializar el Esquema 3FN y Datos Semilla en RDS
Desde una instancia bastión / CloudShell VPC / túnel SSM con acceso TCP `5432` al RDS privado:

```bash
export PGSSLMODE=require
psql -h "$RDS_HOST" -p 5432 -U "$RDS_USER" -d maestrias_uide -f infrastructure/rds/01_schema.sql
psql -h "$RDS_HOST" -p 5432 -U "$RDS_USER" -d maestrias_uide -f infrastructure/rds/02_seed.sql
```

Ambos scripts son idempotentes (`IF NOT EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT DO NOTHING`).

### Paso 8 — Configurar AWS OIDC y GitHub Actions (`.github/workflows/deploy-frontend.yml`)
1. En **IAM → Identity providers**, verifique/cree el proveedor OIDC de GitHub (`https://token.actions.githubusercontent.com`, audiencia `sts.amazonaws.com`).
2. Cree un rol IAM (ej. `github-actions-maestrias-uide-frontend`) con Trust Policy restringida a su repositorio/rama `main` y permisos mínimos sobre:
   - `s3:ListBucket` en `arn:aws:s3:::<FRONTEND_BUCKET_NAME>`
   - `s3:PutObject`, `s3:DeleteObject` en `arn:aws:s3:::<FRONTEND_BUCKET_NAME>/*`
   - `cloudfront:CreateInvalidation` en `arn:aws:cloudfront::<ACCOUNT_ID>:distribution/<CLOUDFRONT_DISTRIBUTION_ID>`
3. En **GitHub → Settings → Secrets and variables → Actions**, configure:
   - **Secrets:**
     - `AWS_DEPLOY_ROLE_ARN`
     - `FRONTEND_BUCKET_NAME`
     - `CLOUDFRONT_DISTRIBUTION_ID`
   - **Variables (o Secrets):**
     - `VITE_API_BASE_URL` (valor del Output `ApiEndpoint` de SAM)
     - `AWS_REGION` (ej. `us-east-1`)
4. Ejecute el workflow desde la pestaña **Actions** (`workflow_dispatch`) o haciendo push a `main`.

### Paso 9 — Validar el Despliegue E2E (`scripts/smoke-test.mjs`)
Ejecute las 12 pruebas automatizadas contra la API desplegada (sin instalar dependencias adicionales):

```bash
API_BASE_URL="https://<api-id>.execute-api.us-east-1.amazonaws.com/prod" \
ADMIN_EMAIL="admin@uide.edu.ec" \
ADMIN_PASSWORD="TuPasswordAdmin2026" \
node scripts/smoke-test.mjs
```

---

## 5. Flujo Inicial de Primer Acceso (`bootstrap-admin`)

Por seguridad, `infrastructure/rds/02_seed.sql` **no almacena ninguna contraseña en texto plano**: todas las cuentas sembradas inician con `password_hash = '__BOOTSTRAP_REQUIRED__'`.

1. Al abrir la plataforma por primera vez, `LoginScreen.tsx` consulta `GET /api/auth/bootstrap-status`.
2. Mientras ningún usuario `ADMIN` tenga contraseña configurada, la pantalla muestra automáticamente el formulario único **"Inicializar contraseña del Administrador"** para `admin@uide.edu.ec`.
3. Al enviar la contraseña (mínimo 8 caracteres, letras y números), `POST /api/auth/bootstrap-admin` aplica `crypto.scryptSync` con sal aleatoria de 128 bits, registra el evento `BOOTSTRAP_ADMIN` en `bitacora_auditoria`, bloquea permanentemente el asistente de bootstrap e inicia sesión automáticamente.
4. Desde **Usuarios y Riesgo**, el Administrador puede asignar contraseñas iniciales a las demás cuentas sembradas (`cmendoza@uide.edu.ec`, `avillacis@uide.edu.ec`, `gparedes@uide.edu.ec` y postulantes) o crear nuevos usuarios con roles dinámicos cargados desde `GET /api/catalogs`.
