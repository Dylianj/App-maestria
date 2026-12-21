# Guía Práctica de Despliegue en AWS — `maestrias-uide-cloud`

Guía paso a paso, lista para ejecutar en terminal Linux / WSL (`bash`), para desplegar desde cero hasta producción la **Plataforma de Gestión y Seguimiento de Cursos Preparatorios de Maestrías — UIDE** en la región `us-east-1` (N. Virginia).

> **Principios de esta guía:**
> - **100 % alineada al código real del repositorio** (`template.yaml`, `infrastructure/rds/01_schema.sql`, `infrastructure/rds/02_seed.sql`, `.github/workflows/deploy-frontend.yml`, `.env.example` y `scripts/smoke-test.mjs`).
> - **Sin NAT Gateway:** RDS PostgreSQL 16 permanece privado (`--no-publicly-accessible`) y las 6 funciones Lambda acceden a S3 mediante un **VPC Gateway Endpoint ($0.00)**.
> - **Variables de entorno en una sola sesión de shell:** mantén abierta la misma terminal `bash` durante el despliegue (o guarda los `export` en un archivo local no versionado como `.aws-deploy.env` fuera de Git).

---

## 1. Prerrequisitos y configuración inicial

### 1.1 Herramientas requeridas

Verifica que tengas instaladas en Linux/WSL las versiones compatibles:

```bash
aws --version     # AWS CLI v2
sam --version     # AWS SAM CLI v1.x
node -v           # Node.js 20.x (requerido por Vite y scripts/smoke-test.mjs)
npm -v            # npm 10+
git --version     # Git
jq --version      # jq (recomendado para inspeccionar JSON)
openssl version   # Para generar JwtSecret seguro de 64 caracteres hex
zip -v | head -2  # Para empaquetar la Lambda temporal de inicialización SQL (Fase 5)
```

### 1.2 Verificación de identidad y variables base

Asegúrate de tener credenciales válidas (`aws configure` o perfil SSO) y exporta las variables base de la cuenta y red por defecto en `us-east-1`:

```bash
export REGION="us-east-1"
export STACK_NAME="maestrias-uide-cloud-prod"
export STAGE_NAME="prod"

# 1. Validar cuenta AWS activa
aws sts get-caller-identity --region "$REGION"
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)

# 2. Detectar VPC por defecto (o reemplaza por tu VPC personalizada)
export VPC_ID=$(aws ec2 describe-vpcs \
  --filters Name=isDefault,Values=true \
  --query "Vpcs[0].VpcId" --output text --region "$REGION")

# 3. Seleccionar 2 subredes en distintas AZs para RDS y las 6 Lambdas
export SUBNET_1=$(aws ec2 describe-subnets \
  --filters Name=vpc-id,Values="$VPC_ID" \
  --query "Subnets[0].SubnetId" --output text --region "$REGION")
export SUBNET_2=$(aws ec2 describe-subnets \
  --filters Name=vpc-id,Values="$VPC_ID" \
  --query "Subnets[1].SubnetId" --output text --region "$REGION")
export SUBNET_IDS="${SUBNET_1},${SUBNET_2}"

# 4. Nombres únicos globales de buckets S3 y parámetros RDS
export FRONTEND_BUCKET_NAME="maestrias-uide-frontend-${ACCOUNT_ID}-${STAGE_NAME}"
export EVIDENCES_BUCKET_NAME="maestrias-uide-evidences-${ACCOUNT_ID}-${STAGE_NAME}"
export RDS_INSTANCE_ID="maestrias-uide-pg16-${STAGE_NAME}"
export RDS_DB_NAME="maestrias_uide"
export RDS_USER="uide_admin"
export RDS_PASSWORD="CambiaEstaClaveFuerte2026!"   # Reemplaza por una clave segura (sin @ / " ')
export SES_FROM_EMAIL="posgrados@uide.edu.ec"      # O tu correo verificado en SES Sandbox
export SES_ENABLED="false"                         # 'false' (económico/demo) o 'true' (envío real)
```

**Verificación rápida:**

```bash
printf "ACCOUNT_ID=%s\nVPC_ID=%s\nSUBNET_IDS=%s\nFRONTEND_BUCKET=%s\nEVIDENCES_BUCKET=%s\n" \
  "$ACCOUNT_ID" "$VPC_ID" "$SUBNET_IDS" "$FRONTEND_BUCKET_NAME" "$EVIDENCES_BUCKET_NAME"
```

---

## 2. Fase 1: Red y Base de Datos privada (Amazon RDS PostgreSQL 16)

### 2.1 Crear el Security Group de RDS (sin reglas públicas)

No agregues ninguna regla de entrada `0.0.0.0/0`. El stack de SAM (`template.yaml`, recurso `RdsIngressFromLambdas`) inyectará automáticamente la regla TCP `5432` exclusivamente desde `LambdaSecurityGroup`.

```bash
export RDS_SG_ID=$(aws ec2 create-security-group \
  --group-name "maestrias-rds-sg" \
  --description "Security Group privado para RDS PostgreSQL 16 de maestrias-uide-cloud" \
  --vpc-id "$VPC_ID" \
  --region "$REGION" \
  --query "GroupId" --output text)

echo "RDS_SG_ID=$RDS_SG_ID"
```

### 2.2 Crear Subnet Group y la instancia RDS PostgreSQL 16 privada

```bash
# 1. Crear DB Subnet Group con las 2 subredes
aws rds create-db-subnet-group \
  --db-subnet-group-name "maestrias-uide-rds-subnets" \
  --db-subnet-group-description "Subredes para RDS PostgreSQL 16 maestrias-uide-cloud" \
  --subnet-ids "$SUBNET_1" "$SUBNET_2" \
  --region "$REGION"

# 2. Crear instancia RDS PostgreSQL 16 (db.t4g.micro, privada, 20 GB gp3, respaldos 7 días)
aws rds create-db-instance \
  --db-instance-identifier "$RDS_INSTANCE_ID" \
  --db-instance-class db.t4g.micro \
  --engine postgres \
  --engine-version 16 \
  --master-username "$RDS_USER" \
  --master-user-password "$RDS_PASSWORD" \
  --db-name "$RDS_DB_NAME" \
  --allocated-storage 20 \
  --storage-type gp3 \
  --storage-encrypted \
  --vpc-security-group-ids "$RDS_SG_ID" \
  --db-subnet-group-name "maestrias-uide-rds-subnets" \
  --no-publicly-accessible \
  --backup-retention-period 7 \
  --no-multi-az \
  --no-deletion-protection \
  --region "$REGION"
```

Espera a que la instancia pase a estado `available` (aprox. 4–6 minutos) y captura `RDS_HOST`:

```bash
aws rds wait db-instance-available \
  --db-instance-identifier "$RDS_INSTANCE_ID" \
  --region "$REGION"

export RDS_HOST=$(aws rds describe-db-instances \
  --db-instance-identifier "$RDS_INSTANCE_ID" \
  --query "DBInstances[0].Endpoint.Address" \
  --output text --region "$REGION")

echo "RDS_HOST=$RDS_HOST"
```

### 2.3 Crear el VPC Gateway Endpoint para Amazon S3 (costo $0.00)

Permite que la Lambda `maestrias-evidences-s3-prod` dentro de la VPC escriba y lea objetos en el bucket privado de evidencias sin necesitar NAT Gateway:

```bash
# Obtener todas las tablas de rutas de la VPC
export ROUTE_TABLE_IDS=$(aws ec2 describe-route-tables \
  --filters Name=vpc-id,Values="$VPC_ID" \
  --query "RouteTables[*].RouteTableId" \
  --output text --region "$REGION")

# Crear VPC Gateway Endpoint para S3
export S3_VPCE_ID=$(aws ec2 create-vpc-endpoint \
  --vpc-id "$VPC_ID" \
  --vpc-endpoint-type Gateway \
  --service-name "com.amazonaws.${REGION}.s3" \
  --route-table-ids $ROUTE_TABLE_IDS \
  --region "$REGION" \
  --query "VpcEndpoint.VpcEndpointId" --output text)

echo "S3_VPCE_ID=$S3_VPCE_ID"
```

**Verificación Fase 1:**

```bash
aws rds describe-db-instances --db-instance-identifier "$RDS_INSTANCE_ID" \
  --query "DBInstances[0].{Status:DBInstanceStatus,Public:PubliclyAccessible,Endpoint:Endpoint.Address}" \
  --output table --region "$REGION"
aws ec2 describe-vpc-endpoints --vpc-endpoint-ids "$S3_VPCE_ID" \
  --query "VpcEndpoints[0].{Id:VpcEndpointId,Service:ServiceName,State:State}" \
  --output table --region "$REGION"
```

---

## 3. Fase 2: Almacenamiento privado en Amazon S3

### 3.1 Crear ambos buckets privados con `BlockPublicAccess`

En `us-east-1` no se especifica `--create-bucket-configuration LocationConstraint`.

```bash
# 1. Bucket privado del Frontend SPA (servido únicamente vía CloudFront OAC)
aws s3api create-bucket --bucket "$FRONTEND_BUCKET_NAME" --region "$REGION"
aws s3api put-public-access-block --bucket "$FRONTEND_BUCKET_NAME" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

# 2. Bucket privado de Documentos Personales y Evidencias (acceso vía URL prefirmada 300s)
aws s3api create-bucket --bucket "$EVIDENCES_BUCKET_NAME" --region "$REGION"
aws s3api put-public-access-block --bucket "$EVIDENCES_BUCKET_NAME" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

### 3.2 Activar Versionado y Lifecycle en el bucket de evidencias

Configura versionado + transición a `STANDARD_IA` a los 30 días y `GLACIER_IR` a los 90 días:

```bash
# Habilitar versionado
aws s3api put-bucket-versioning \
  --bucket "$EVIDENCES_BUCKET_NAME" \
  --versioning-configuration Status=Enabled

# Aplicar política de ciclo de vida (30 días STANDARD_IA -> 90 días GLACIER_IR)
cat <<'EOF' > /tmp/evidences-lifecycle.json
{
  "Rules": [
    {
      "ID": "evidences-tiering-ia-glacier",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "Transitions": [
        { "Days": 30, "StorageClass": "STANDARD_IA" },
        { "Days": 90, "StorageClass": "GLACIER_IR" }
      ],
      "NoncurrentVersionTransitions": [
        { "NoncurrentDays": 30, "StorageClass": "STANDARD_IA" },
        { "NoncurrentDays": 90, "StorageClass": "GLACIER_IR" }
      ]
    }
  ]
}
EOF

aws s3api put-bucket-lifecycle-configuration \
  --bucket "$EVIDENCES_BUCKET_NAME" \
  --lifecycle-configuration file:///tmp/evidences-lifecycle.json
rm -f /tmp/evidences-lifecycle.json
```

**Verificación Fase 2:**

```bash
aws s3api get-public-access-block --bucket "$FRONTEND_BUCKET_NAME"
aws s3api get-bucket-versioning --bucket "$EVIDENCES_BUCKET_NAME"
aws s3api get-bucket-lifecycle-configuration --bucket "$EVIDENCES_BUCKET_NAME"
```

---

## 4. Fase 3: Amazon SES (Notificaciones)

### 4.1 Verificar identidades en Amazon SES Sandbox

Verifica el correo remitente (`SES_FROM_EMAIL`) y cualquier correo destinatario que quieras usar durante pruebas en Sandbox:

```bash
aws sesv2 create-email-identity \
  --email-identity "$SES_FROM_EMAIL" \
  --region "$REGION"

# Opcional: verifica también un correo destinatario de prueba en Sandbox
# aws sesv2 create-email-identity --email-identity "tu.correo@ejemplo.com" --region "$REGION"
```

Abre el correo recibido de AWS y haz clic en el enlace de confirmación.

### 4.2 Elegir modo operativo (`SesEnabled`)

El módulo compartido `backend/layers/shared/nodejs/src/db.mjs` (`sendAndLogNotification`) siempre registra primero cada notificación en `notificacion_alerta` con deduplicación y ejecuta el envío SES de forma **no bloqueante**:

| Modo | Valor de `SesEnabled` | Comportamiento y costo |
|---|---|---|
| **Modo económico / demo (recomendado inicialmente)** | `false` | Registra todas las notificaciones y alertas en PostgreSQL (`estado_envio_ses = 'Registrado_Sin_SES'`) y las muestra en la bandeja interna. **Costo adicional de red: $0.00.** |
| **Modo envío real desde VPC** | `true` | Además de registrarlas en BD, invoca `SendEmailCommand` de Amazon SES desde las Lambdas en VPC. Requiere crear el **VPC Interface Endpoint** de SES abajo (~$0.01/h por AZ). |

#### Solo si eliges `SesEnabled=true` (ejecutar después de obtener `LAMBDA_SG_ID` en la Fase 4)

> **Nota:** Para crear el Security Group del VPC Interface Endpoint con acceso exclusivo desde `LambdaSecurityGroup`, ejecuta este bloque **inmediatamente después de la Fase 4** (cuando ya exista `LAMBDA_SG_ID`) y luego actualiza `SesEnabled=true` en SAM.

```bash
# 1. Confirmar zonas de disponibilidad compatibles con el servicio de SES API
aws ec2 describe-vpc-endpoint-services \
  --service-names "com.amazonaws.${REGION}.email" \
  --query "ServiceDetails[0].{Service:ServiceName,AZs:AvailabilityZones}" \
  --output table --region "$REGION"

# 2. Crear Security Group para el VPC Interface Endpoint de SES (HTTPS 443 solo desde Lambdas)
export SES_VPCE_SG_ID=$(aws ec2 create-security-group \
  --group-name "maestrias-ses-vpce-sg" \
  --description "HTTPS 443 desde LambdaSecurityGroup hacia VPC Interface Endpoint de SES" \
  --vpc-id "$VPC_ID" \
  --region "$REGION" \
  --query "GroupId" --output text)

aws ec2 authorize-security-group-ingress \
  --group-id "$SES_VPCE_SG_ID" \
  --protocol tcp --port 443 \
  --source-group "$LAMBDA_SG_ID" \
  --region "$REGION"

# 3. Crear VPC Interface Endpoint de Amazon SES con DNS privado habilitado
export SES_VPCE_ID=$(aws ec2 create-vpc-endpoint \
  --vpc-id "$VPC_ID" \
  --vpc-endpoint-type Interface \
  --service-name "com.amazonaws.${REGION}.email" \
  --subnet-ids "$SUBNET_1" "$SUBNET_2" \
  --security-group-ids "$SES_VPCE_SG_ID" \
  --private-dns-enabled \
  --region "$REGION" \
  --query "VpcEndpoint.VpcEndpointId" --output text)

echo "SES_VPCE_ID=$SES_VPCE_ID"
```

**Verificación Fase 3:**

```bash
aws sesv2 get-email-identity \
  --email-identity "$SES_FROM_EMAIL" \
  --query "{Identity:EmailIdentity,Verified:VerifiedForSendingStatus}" \
  --output table --region "$REGION"
```

---

## 5. Fase 4: Despliegue del Backend con AWS SAM

### 5.1 Generar `JwtSecret` seguro y definir `FrontendOrigin` temporal

`template.yaml` exige `JwtSecret` con `MinLength: 32`. Mientras aún no existe el dominio de CloudFront (Fase 6), usa `http://localhost:3000` como `FrontendOrigin` inicial y lo cerraremos al dominio HTTPS exacto de CloudFront en la Fase 6.

```bash
export JWT_SECRET=$(openssl rand -hex 32)
export FRONTEND_ORIGIN="http://localhost:3000"
```

### 5.2 Compilar y desplegar con `sam build` y `sam deploy`

Desde la raíz del repositorio (donde está `template.yaml`):

```bash
# 1. Compilar el Lambda Layer (backend/layers/shared/nodejs) y empaquetar las 6 funciones
sam build --template-file template.yaml

# 2. Desplegar el stack pasando los 14 Parameters exactos de template.yaml
sam deploy \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --capabilities CAPABILITY_NAMED_IAM \
  --resolve-s3 \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    "StageName=${STAGE_NAME}" \
    "VpcId=${VPC_ID}" \
    "SubnetIds=${SUBNET_IDS}" \
    "RdsSecurityGroupId=${RDS_SG_ID}" \
    "RdsHost=${RDS_HOST}" \
    "RdsPort=5432" \
    "RdsDbName=${RDS_DB_NAME}" \
    "RdsUser=${RDS_USER}" \
    "RdsPassword=${RDS_PASSWORD}" \
    "JwtSecret=${JWT_SECRET}" \
    "EvidencesBucketName=${EVIDENCES_BUCKET_NAME}" \
    "FrontendOrigin=${FRONTEND_ORIGIN}" \
    "SesFromEmail=${SES_FROM_EMAIL}" \
    "SesEnabled=${SES_ENABLED}"
```

### 5.3 Capturar `Outputs` reales del stack y confirmar ingreso TCP 5432 a RDS

Los 3 `Outputs` definidos en `template.yaml` son `ApiEndpoint`, `LambdaSecurityGroupId` y `SharedLayerArn`:

```bash
export API_ENDPOINT=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiEndpoint'].OutputValue" --output text)

export LAMBDA_SG_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='LambdaSecurityGroupId'].OutputValue" --output text)

export SHARED_LAYER_ARN=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='SharedLayerArn'].OutputValue" --output text)

printf "API_ENDPOINT=%s\nLAMBDA_SG_ID=%s\nSHARED_LAYER_ARN=%s\n" \
  "$API_ENDPOINT" "$LAMBDA_SG_ID" "$SHARED_LAYER_ARN"
```

**Verificación Fase 4 (confirmar que `RdsIngressFromLambdas` autorizó TCP 5432 exclusivamente desde `LambdaSecurityGroup`):**

```bash
aws ec2 describe-security-groups \
  --group-ids "$RDS_SG_ID" --region "$REGION" \
  --query "SecurityGroups[0].IpPermissions[?FromPort==\`5432\`].{From:FromPort,To:ToPort,SourceSG:UserIdGroupPairs[0].GroupId}" \
  --output table
```

---

## 6. Fase 5: Inicialización segura de la Base de Datos (sin abrir RDS a internet)

Para mantener RDS 100 % privado, desplegamos una función Lambda efímera (`maestrias-db-init-tmp`) dentro de la misma VPC, reutilizando:
- `LAMBDA_SG_ID` (ya autorizado en TCP 5432 sobre `RDS_SG_ID`),
- `SHARED_LAYER_ARN` (ya contiene `pg` y `/opt/nodejs/src/db.mjs` con SSL para RDS PostgreSQL 16), y
- el rol existente `maestrias-dashboard-reports-role-${STAGE_NAME}` (solo tiene `AWSLambdaVPCAccessExecutionRole`).

### 6.1 Empaquetar y crear la Lambda temporal con `01_schema.sql` y `02_seed.sql`

```bash
mkdir -p /tmp/maestrias-db-init
cp infrastructure/rds/01_schema.sql /tmp/maestrias-db-init/01_schema.sql
cp infrastructure/rds/02_seed.sql   /tmp/maestrias-db-init/02_seed.sql

cat <<'EOF' > /tmp/maestrias-db-init/index.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from '/opt/nodejs/src/db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const handler = async () => {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const schemaSql = fs.readFileSync(path.join(__dirname, '01_schema.sql'), 'utf8');
    const seedSql   = fs.readFileSync(path.join(__dirname, '02_seed.sql'), 'utf8');

    await client.query(schemaSql);
    await client.query(seedSql);

    const tablesRes = await client.query(`
      SELECT table_name
        FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name
    `);

    const countsRes = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM rol)                 AS roles,
        (SELECT COUNT(*)::int FROM usuario)             AS usuarios,
        (SELECT COUNT(*)::int FROM postulante_perfil)   AS perfiles,
        (SELECT COUNT(*)::int FROM config_riesgo)       AS config_riesgo,
        (SELECT COUNT(*)::int FROM programa_maestria)   AS programas,
        (SELECT COUNT(*)::int FROM convocatoria)        AS convocatorias,
        (SELECT COUNT(*)::int FROM curso_preparatorio)  AS cursos,
        (SELECT COUNT(*)::int FROM actividad)           AS actividades,
        (SELECT COUNT(*)::int FROM inscripcion)         AS inscripciones,
        (SELECT COUNT(*)::int FROM evidencia)           AS evidencias,
        (SELECT COUNT(*)::int FROM seguimiento)         AS seguimientos,
        (SELECT COUNT(*)::int FROM notificacion_alerta) AS notificaciones,
        (SELECT COUNT(*)::int FROM bitacora_auditoria)  AS auditoria
    `);

    return {
      ok: true,
      tableCount: tablesRes.rowCount,
      tables: tablesRes.rows.map((r) => r.table_name),
      seedCounts: countsRes.rows[0],
    };
  } finally {
    client.release();
  }
};
EOF

(cd /tmp/maestrias-db-init && zip -qr /tmp/maestrias-db-init.zip index.mjs 01_schema.sql 02_seed.sql)

export INIT_ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/maestrias-dashboard-reports-role-${STAGE_NAME}"

aws lambda create-function \
  --function-name "maestrias-db-init-tmp" \
  --runtime nodejs20.x \
  --handler index.handler \
  --role "$INIT_ROLE_ARN" \
  --zip-file fileb:///tmp/maestrias-db-init.zip \
  --layers "$SHARED_LAYER_ARN" \
  --timeout 60 \
  --memory-size 256 \
  --vpc-config "SubnetIds=${SUBNET_1},${SUBNET_2},SecurityGroupIds=${LAMBDA_SG_ID}" \
  --environment "Variables={RDS_HOST=${RDS_HOST},RDS_PORT=5432,RDS_DB_NAME=${RDS_DB_NAME},RDS_USER=${RDS_USER},RDS_PASSWORD=${RDS_PASSWORD}}" \
  --region "$REGION"

aws lambda wait function-active-v2 \
  --function-name "maestrias-db-init-tmp" \
  --region "$REGION"
```

### 6.2 Invocar la inicialización, verificar las 13 tablas y eliminar la Lambda temporal

```bash
aws lambda invoke \
  --function-name "maestrias-db-init-tmp" \
  --region "$REGION" \
  /tmp/db-init-result.json

cat /tmp/db-init-result.json | jq .
```

Debes ver `"ok": true`, `"tableCount": 13` y los conteos semilla exactos:
- `roles: 4`, `usuarios: 8`, `perfiles: 4`, `config_riesgo: 1`, `programas: 3`, `convocatorias: 3`, `cursos: 3`, `actividades: 7`, `inscripciones: 4`, `evidencias: 6`, `seguimientos: 4`, `notificaciones: 4`, `auditoria: 1`.

**Eliminar inmediatamente la Lambda temporal, su Log Group y archivos locales:**

```bash
aws lambda delete-function --function-name "maestrias-db-init-tmp" --region "$REGION"
aws logs delete-log-group --log-group-name "/aws/lambda/maestrias-db-init-tmp" --region "$REGION" 2>/dev/null || true
rm -rf /tmp/maestrias-db-init /tmp/maestrias-db-init.zip /tmp/db-init-result.json
```

**Verificación Fase 5 (consulta pública contra API Gateway ya conectado a PostgreSQL):**

```bash
curl -s "${API_ENDPOINT}/api/catalogs" | jq '.roles | map(.codigo)'
# Esperado: ["ADMIN", "COORDINADOR", "TUTOR", "POSTULANTE"]
```

---

## 7. Fase 6: Frontend en Amazon CloudFront (OAC) y cierre de CORS

### 7.1 Crear Origin Access Control (OAC) y distribución de CloudFront

```bash
# 1. Crear OAC para acceso privado a S3 (SigV4)
export OAC_ID=$(aws cloudfront create-origin-access-control \
  --origin-access-control-config \
    "Name=maestrias-uide-frontend-oac-${STAGE_NAME},Description=OAC para bucket privado frontend UIDE,SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3" \
  --query "OriginAccessControl.Id" --output text)

# 2. Crear distribución CloudFront con manejo de errores SPA (403 y 404 -> /index.html 200)
#    Policy CachingOptimized administrada por AWS: 658327ea-f89d-4fab-a63d-7e88639e58f6
cat <<EOF > /tmp/cf-dist-config.json
{
  "CallerReference": "maestrias-uide-cf-$(date +%s)",
  "Comment": "Frontend SPA maestrias-uide-cloud (${STAGE_NAME})",
  "Enabled": true,
  "DefaultRootObject": "index.html",
  "PriceClass": "PriceClass_100",
  "Origins": {
    "Quantity": 1,
    "Items": [
      {
        "Id": "S3-Frontend-Origin",
        "DomainName": "${FRONTEND_BUCKET_NAME}.s3.${REGION}.amazonaws.com",
        "OriginAccessControlId": "${OAC_ID}",
        "S3OriginConfig": { "OriginAccessIdentity": "" }
      }
    ]
  },
  "DefaultCacheBehavior": {
    "TargetOriginId": "S3-Frontend-Origin",
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": {
      "Quantity": 2,
      "Items": ["GET", "HEAD"],
      "CachedMethods": { "Quantity": 2, "Items": ["GET", "HEAD"] }
    },
    "Compress": true,
    "CachePolicyId": "658327ea-f89d-4fab-a63d-7e88639e58f6"
  },
  "CustomErrorResponses": {
    "Quantity": 2,
    "Items": [
      {
        "ErrorCode": 403,
        "ResponsePagePath": "/index.html",
        "ResponseCode": "200",
        "ErrorCachingMinTTL": 10
      },
      {
        "ErrorCode": 404,
        "ResponsePagePath": "/index.html",
        "ResponseCode": "200",
        "ErrorCachingMinTTL": 10
      }
    ]
  }
}
EOF

export CF_DISTRIBUTION_ID=$(aws cloudfront create-distribution \
  --distribution-config file:///tmp/cf-dist-config.json \
  --query "Distribution.Id" --output text)

export CF_DOMAIN=$(aws cloudfront get-distribution \
  --id "$CF_DISTRIBUTION_ID" \
  --query "Distribution.DomainName" --output text)

export FRONTEND_ORIGIN="https://${CF_DOMAIN}"
rm -f /tmp/cf-dist-config.json

printf "CF_DISTRIBUTION_ID=%s\nFRONTEND_ORIGIN=%s\n" "$CF_DISTRIBUTION_ID" "$FRONTEND_ORIGIN"
```

### 7.2 Aplicar política de bucket S3 restringida exclusivamente a esta distribución

```bash
cat <<EOF > /tmp/frontend-bucket-policy.json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowCloudFrontOACReadOnly",
      "Effect": "Allow",
      "Principal": { "Service": "cloudfront.amazonaws.com" },
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::${FRONTEND_BUCKET_NAME}/*",
      "Condition": {
        "StringEquals": {
          "AWS:SourceArn": "arn:aws:cloudfront::${ACCOUNT_ID}:distribution/${CF_DISTRIBUTION_ID}"
        }
      }
    }
  ]
}
EOF

aws s3api put-bucket-policy \
  --bucket "$FRONTEND_BUCKET_NAME" \
  --policy file:///tmp/frontend-bucket-policy.json
rm -f /tmp/frontend-bucket-policy.json
```

### 7.3 Cerrar CORS en AWS SAM exclusivamente al dominio de CloudFront

Actualiza el parámetro `FrontendOrigin` en el stack de SAM (y opcionalmente `SesEnabled=true` si ya creaste el VPC Interface Endpoint de SES en la Fase 3):

```bash
sam deploy \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --capabilities CAPABILITY_NAMED_IAM \
  --resolve-s3 \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    "StageName=${STAGE_NAME}" \
    "VpcId=${VPC_ID}" \
    "SubnetIds=${SUBNET_IDS}" \
    "RdsSecurityGroupId=${RDS_SG_ID}" \
    "RdsHost=${RDS_HOST}" \
    "RdsPort=5432" \
    "RdsDbName=${RDS_DB_NAME}" \
    "RdsUser=${RDS_USER}" \
    "RdsPassword=${RDS_PASSWORD}" \
    "JwtSecret=${JWT_SECRET}" \
    "EvidencesBucketName=${EVIDENCES_BUCKET_NAME}" \
    "FrontendOrigin=${FRONTEND_ORIGIN}" \
    "SesFromEmail=${SES_FROM_EMAIL}" \
    "SesEnabled=${SES_ENABLED}"
```

### 7.4 Compilar y subir el Frontend por primera vez (opcional antes de GitHub Actions)

`src/api.ts` lee únicamente `VITE_API_BASE_URL` (documentado en `.env.example`):

```bash
npm ci
VITE_API_BASE_URL="$API_ENDPOINT" npm run lint
VITE_API_BASE_URL="$API_ENDPOINT" npm run build

aws s3 sync dist/ "s3://${FRONTEND_BUCKET_NAME}" \
  --delete \
  --exclude "index.html" \
  --cache-control "public, max-age=31536000, immutable"

aws s3 cp dist/index.html "s3://${FRONTEND_BUCKET_NAME}/index.html" \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8"

aws cloudfront create-invalidation \
  --distribution-id "$CF_DISTRIBUTION_ID" \
  --paths "/*"
```

**Verificación Fase 6:**

```bash
aws cloudfront wait distribution-deployed --id "$CF_DISTRIBUTION_ID"
curl -I -s "$FRONTEND_ORIGIN" | head -n 5
# Esperado: HTTP/2 200
```

---

## 8. Fase 7: CI/CD con GitHub Actions y OIDC (sin llaves estáticas)

### 8.1 Crear el Identity Provider OIDC de GitHub (una sola vez por cuenta AWS)

```bash
aws iam create-open-id-connect-provider \
  --url "https://token.actions.githubusercontent.com" \
  --client-id-list "sts.amazonaws.com" \
  --thumbprint-list "6938fd4d98bab03faadb97b34396831e3780aea1" \
  2>/dev/null || echo "OIDC Provider de GitHub ya existe en la cuenta."
```

### 8.2 Crear el rol IAM de mínimo privilegio restringido al repositorio y rama `main`

Reemplaza `TU_ORG_O_USUARIO/TU_REPO` por tu repositorio exacto de GitHub (ej. `dylanalcivar/maestrias-uide-cloud`):

```bash
export GITHUB_REPO="TU_ORG_O_USUARIO/TU_REPO"
export GH_ROLE_NAME="maestrias-uide-github-frontend-deploy-${STAGE_NAME}"

cat <<EOF > /tmp/gh-oidc-trust.json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::${ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:${GITHUB_REPO}:ref:refs/heads/main"
        }
      }
    }
  ]
}
EOF

export AWS_DEPLOY_ROLE_ARN=$(aws iam create-role \
  --role-name "$GH_ROLE_NAME" \
  --assume-role-policy-document file:///tmp/gh-oidc-trust.json \
  --query "Role.Arn" --output text)

cat <<EOF > /tmp/gh-oidc-policy.json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "S3FrontendSync",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::${FRONTEND_BUCKET_NAME}"
    },
    {
      "Sid": "S3FrontendObjects",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:DeleteObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::${FRONTEND_BUCKET_NAME}/*"
    },
    {
      "Sid": "CloudFrontInvalidation",
      "Effect": "Allow",
      "Action": ["cloudfront:CreateInvalidation"],
      "Resource": "arn:aws:cloudfront::${ACCOUNT_ID}:distribution/${CF_DISTRIBUTION_ID}"
    }
  ]
}
EOF

aws iam put-role-policy \
  --role-name "$GH_ROLE_NAME" \
  --policy-name "FrontendS3AndCloudFrontOnly" \
  --policy-document file:///tmp/gh-oidc-policy.json

rm -f /tmp/gh-oidc-trust.json /tmp/gh-oidc-policy.json
echo "AWS_DEPLOY_ROLE_ARN=$AWS_DEPLOY_ROLE_ARN"
```

### 8.3 Configurar `Secrets` y `Variables` en GitHub

En GitHub → **Settings → Secrets and variables → Actions**, configura exactamente los nombres que consume `.github/workflows/deploy-frontend.yml`:

#### Repository Secrets
| Nombre exacto | Valor |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | Valor de `$AWS_DEPLOY_ROLE_ARN` |
| `FRONTEND_BUCKET_NAME` | Valor de `$FRONTEND_BUCKET_NAME` |
| `CLOUDFRONT_DISTRIBUTION_ID` | Valor de `$CF_DISTRIBUTION_ID` |

#### Repository Variables
| Nombre exacto | Valor |
|---|---|
| `VITE_API_BASE_URL` | Valor de `$API_ENDPOINT` (ej. `https://xxxx.execute-api.us-east-1.amazonaws.com/prod`) |
| `AWS_REGION` | `us-east-1` *(opcional; el workflow usa `'us-east-1'` por defecto)* |

> **Nota:** El workflow acepta `VITE_API_BASE_URL` tanto en **Variables** como en **Secrets** (`vars.VITE_API_BASE_URL || secrets.VITE_API_BASE_URL`), recomendándose en **Variables** por ser una URL pública de API Gateway.

**Verificación Fase 7:**

Haz un push a `main` que modifique `src/**` (o ejecuta manualmente el workflow **Deploy Frontend (UIDE Maestrías — S3 + CloudFront OIDC)** desde la pestaña **Actions → Run workflow**) y verifica que los 6 pasos terminen en verde.

---

## 9. Fase 8: Primer acceso, validación E2E y monitoreo

### 9.1 Inicialización única del Administrador (`bootstrap-admin`)

1. Abre `$FRONTEND_ORIGIN` en tu navegador.
2. El frontend consulta `GET /api/auth/bootstrap-status`. Al detectar que `admin@uide.edu.ec` tiene `password_hash = '__BOOTSTRAP_REQUIRED__'`, muestra automáticamente la pantalla de **Configuración inicial**.
3. Define la contraseña de `admin@uide.edu.ec` (mínimo 8 caracteres, con letras y números) → invoca `POST /api/auth/bootstrap-admin` e inicia sesión automáticamente.
4. Una vez completado, el endpoint `bootstrap-admin` queda bloqueado permanentemente (`409`). Desde **Administración → Usuarios y Roles**, el Administrador puede asignar contraseñas iniciales a las demás cuentas precargadas (`cmendoza@uide.edu.ec`, `avillacis@uide.edu.ec`, `gparedes@uide.edu.ec` y los 4 postulantes).

*(Si prefieres inicializarlo directamente mediante el smoke test del paso 9.2, `scripts/smoke-test.mjs` detecta `bootstrapRequired` y ejecuta `bootstrap-admin` automáticamente en su verificación `02/12`.)*

### 9.2 Ejecutar la validación E2E completa (12 verificaciones)

`scripts/smoke-test.mjs` usa exclusivamente `fetch` nativo de Node.js 20 y valida los 12 flujos críticos, incluyendo RBAC (`401`/`403`), tope de ponderaciones (`<= 100%`), carga S3 + URL prefirmada de 300s, correlativo `SEG-AAAA-NNNN`, **doble ejecución consecutiva de `POST /api/notifications/run-deadline-check` comprobando 0 alertas duplicadas**, los 8 KPIs + 6 gráficas y los 3 reportes:

```bash
API_BASE_URL="$API_ENDPOINT" \
ADMIN_EMAIL="admin@uide.edu.ec" \
ADMIN_PASSWORD="TuPasswordAdminSegura2026" \
node scripts/smoke-test.mjs
```

**Verificación esperada:** `[PASS 01/12]` hasta `[PASS 12/12]` y `Smoke Test E2E completado: 12/12 verificaciones exitosas.`

### 9.3 Snapshot manual de RDS y revisión de logs/métricas en CloudWatch

```bash
# 1. Crear snapshot manual de respaldo en RDS
export RDS_SNAPSHOT_ID="maestrias-uide-snap-$(date +%Y%m%d-%H%M)"
aws rds create-db-snapshot \
  --db-instance-identifier "$RDS_INSTANCE_ID" \
  --db-snapshot-identifier "$RDS_SNAPSHOT_ID" \
  --region "$REGION"

# 2. Ver logs recientes de cualquiera de las 6 Lambdas en CloudWatch
aws logs tail "/aws/lambda/maestrias-auth-users-${STAGE_NAME}" --since 30m --region "$REGION"
aws logs tail "/aws/lambda/maestrias-alerts-notifications-${STAGE_NAME}" --since 30m --region "$REGION"

# 3. Consultar invocaciones y errores de las 6 Lambdas en las últimas 2 horas
for FN in \
  "maestrias-auth-users-${STAGE_NAME}" \
  "maestrias-programs-courses-${STAGE_NAME}" \
  "maestrias-evidences-s3-${STAGE_NAME}" \
  "maestrias-tracking-risk-${STAGE_NAME}" \
  "maestrias-alerts-notifications-${STAGE_NAME}" \
  "maestrias-dashboard-reports-${STAGE_NAME}"; do
  echo "=== $FN ==="
  aws cloudwatch get-metric-statistics \
    --namespace AWS/Lambda --metric-name Invocations \
    --dimensions Name=FunctionName,Value="$FN" \
    --start-time "$(date -u -d '2 hours ago' +%Y-%m-%dT%H:%M:%SZ)" \
    --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --period 7200 --statistics Sum --region "$REGION" \
    --query "Datapoints[0].Sum" --output text
done
```

---

## 10. Fase 9: Apagado y limpieza total de recursos (costo $0.00 post-presentación)

Ejecuta los comandos en este **orden estricto** para evitar bloqueos por dependencias de red, ENIs de Lambda o versiones ocultas de S3:

```bash
# ============================================================================
# 1. ELIMINAR INSTANCIA RDS + SNAPSHOTS MANUALES + DB SUBNET GROUP
# ============================================================================
aws rds delete-db-instance \
  --db-instance-identifier "$RDS_INSTANCE_ID" \
  --skip-final-snapshot \
  --delete-automated-backups \
  --region "$REGION"

aws rds wait db-instance-deleted \
  --db-instance-identifier "$RDS_INSTANCE_ID" \
  --region "$REGION"

# Eliminar snapshot manual (si creaste uno en Fase 8)
[ -n "${RDS_SNAPSHOT_ID:-}" ] && aws rds delete-db-snapshot \
  --db-snapshot-identifier "$RDS_SNAPSHOT_ID" --region "$REGION" || true

aws rds delete-db-subnet-group \
  --db-subnet-group-name "maestrias-uide-rds-subnets" \
  --region "$REGION"

# ============================================================================
# 2. ELIMINAR VPC ENDPOINTS (SES INTERFACE SI EXISTE + S3 GATEWAY)
# ============================================================================
[ -n "${SES_VPCE_ID:-}" ] && aws ec2 delete-vpc-endpoints \
  --vpc-endpoint-ids "$SES_VPCE_ID" --region "$REGION" || true

[ -n "${S3_VPCE_ID:-}" ] && aws ec2 delete-vpc-endpoints \
  --vpc-endpoint-ids "$S3_VPCE_ID" --region "$REGION" || true

# ============================================================================
# 3. ELIMINAR STACK DE CLOUDFORMATION / SAM (6 LAMBDAS, API, LAYER, ROLES, SG)
# ============================================================================
aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION"
aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME" --region "$REGION"

# ============================================================================
# 4. ELIMINAR LOG GROUPS Y ALARMAS DE CLOUDWATCH
# ============================================================================
for FN in \
  "maestrias-auth-users-${STAGE_NAME}" \
  "maestrias-programs-courses-${STAGE_NAME}" \
  "maestrias-evidences-s3-${STAGE_NAME}" \
  "maestrias-tracking-risk-${STAGE_NAME}" \
  "maestrias-alerts-notifications-${STAGE_NAME}" \
  "maestrias-dashboard-reports-${STAGE_NAME}"; do
  aws logs delete-log-group --log-group-name "/aws/lambda/${FN}" --region "$REGION" 2>/dev/null || true
done

# ============================================================================
# 5. VACIAR Y ELIMINAR BUCKETS S3 (INCLUYENDO VERSIONES OCULTAS Y BUCKET SAM)
# ============================================================================
empty_and_delete_bucket() {
  local BUCKET="$1"
  echo "Vaciando y eliminando bucket: $BUCKET"
  aws s3 rm "s3://${BUCKET}" --recursive --region "$REGION" 2>/dev/null || true

  # Eliminar todas las versiones y delete-markers (crítico en bucket con versionado)
  aws s3api list-object-versions --bucket "$BUCKET" --region "$REGION" \
    --query '{Objects: Versions[].{Key:Key,VersionId:VersionId}}' --output json > /tmp/versions.json 2>/dev/null || true
  if jq -e '.Objects | length > 0' /tmp/versions.json >/dev/null 2>&1; then
    aws s3api delete-objects --bucket "$BUCKET" --delete file:///tmp/versions.json --region "$REGION"
  fi

  aws s3api list-object-versions --bucket "$BUCKET" --region "$REGION" \
    --query '{Objects: DeleteMarkers[].{Key:Key,VersionId:VersionId}}' --output json > /tmp/markers.json 2>/dev/null || true
  if jq -e '.Objects | length > 0' /tmp/markers.json >/dev/null 2>&1; then
    aws s3api delete-objects --bucket "$BUCKET" --delete file:///tmp/markers.json --region "$REGION"
  fi

  rm -f /tmp/versions.json /tmp/markers.json
  aws s3api delete-bucket --bucket "$BUCKET" --region "$REGION"
}

empty_and_delete_bucket "$FRONTEND_BUCKET_NAME"
empty_and_delete_bucket "$EVIDENCES_BUCKET_NAME"

# Eliminar bucket administrado creado por sam deploy --resolve-s3 (si existe)
SAM_BUCKET=$(aws s3api list-buckets \
  --query "Buckets[?starts_with(Name, 'aws-sam-cli-managed-default-samclisourcebucket-')].Name | [0]" \
  --output text)
[ -n "$SAM_BUCKET" ] && [ "$SAM_BUCKET" != "None" ] && empty_and_delete_bucket "$SAM_BUCKET" || true

# ============================================================================
# 6. DESHABILITAR Y ELIMINAR DISTRIBUCIÓN DE CLOUDFRONT + OAC
# ============================================================================
aws cloudfront get-distribution-config --id "$CF_DISTRIBUTION_ID" > /tmp/cf-full.json
CF_ETAG=$(jq -r '.ETag' /tmp/cf-full.json)
jq '.DistributionConfig | .Enabled = false' /tmp/cf-full.json > /tmp/cf-disabled.json

aws cloudfront update-distribution \
  --id "$CF_DISTRIBUTION_ID" \
  --if-match "$CF_ETAG" \
  --distribution-config file:///tmp/cf-disabled.json >/dev/null

aws cloudfront wait distribution-deployed --id "$CF_DISTRIBUTION_ID"

CF_ETAG_FINAL=$(aws cloudfront get-distribution-config --id "$CF_DISTRIBUTION_ID" --query "ETag" --output text)
aws cloudfront delete-distribution --id "$CF_DISTRIBUTION_ID" --if-match "$CF_ETAG_FINAL"

OAC_ETAG=$(aws cloudfront get-origin-access-control --id "$OAC_ID" --query "ETag" --output text)
aws cloudfront delete-origin-access-control --id "$OAC_ID" --if-match "$OAC_ETAG"
rm -f /tmp/cf-full.json /tmp/cf-disabled.json

# ============================================================================
# 7. ELIMINAR ROL IAM DE GITHUB ACTIONS Y SECURITY GROUPS RESIDUALES
# ============================================================================
aws iam delete-role-policy \
  --role-name "$GH_ROLE_NAME" \
  --policy-name "FrontendS3AndCloudFrontOnly" 2>/dev/null || true
aws iam delete-role --role-name "$GH_ROLE_NAME" 2>/dev/null || true

# Esperar unos segundos si el VPC Interface Endpoint de SES estaba liberando su ENI
[ -n "${SES_VPCE_SG_ID:-}" ] && aws ec2 delete-security-group --group-id "$SES_VPCE_SG_ID" --region "$REGION" 2>/dev/null || true
aws ec2 delete-security-group --group-id "$RDS_SG_ID" --region "$REGION"
```

**Verificación final (costo $0.00):**

```bash
aws rds describe-db-instances --region "$REGION" --query "DBInstances[*].DBInstanceIdentifier" --output text
aws cloudformation list-stacks --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE --region "$REGION" \
  --query "StackSummaries[?StackName=='${STACK_NAME}'].StackName" --output text
aws ec2 describe-vpc-endpoints --region "$REGION" --query "VpcEndpoints[*].{Id:VpcEndpointId,Service:ServiceName,State:State}" --output table
```

Si los tres comandos devuelven resultados vacíos (sin recursos activos del proyecto), el entorno quedó completamente apagado a **$0.00**.
