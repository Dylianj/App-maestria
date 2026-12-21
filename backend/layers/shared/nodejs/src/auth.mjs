import crypto from 'node:crypto';
import { query } from './db.mjs';
import { HttpError } from './http.mjs';

export const BOOTSTRAP_SENTINEL = '__BOOTSTRAP_REQUIRED__';
export const SESSION_TTL_SECONDS = 30 * 60; // 30 minutos

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new HttpError(500, 'Configuración JWT_SECRET inválida en el servidor.');
  }
  return secret;
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
}

export function isBootstrapRequired(storedHash) {
  return storedHash === BOOTSTRAP_SENTINEL;
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new HttpError(400, 'La contraseña debe tener entre 8 y 128 caracteres.');
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new HttpError(400, 'La contraseña debe incluir al menos una letra y un número.');
  }
}

/**
 * Hash nativo de contraseña con crypto.scrypt (sal aleatoria 128 bits, clave 64 bytes).
 */
export function hashPassword(plainPassword) {
  validatePasswordStrength(plainPassword);
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto
    .scryptSync(plainPassword, saltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS)
    .toString('hex');
  return `scrypt$${saltHex}$${derivedHex}`;
}

/**
 * Verificación en tiempo constante con crypto.timingSafeEqual.
 */
export function verifyPassword(plainPassword, storedHash) {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string') return false;
  if (isBootstrapRequired(storedHash)) return false;

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, expectedHex] = parts;
  if (!/^[0-9a-f]{32}$/.test(saltHex) || !/^[0-9a-f]{128}$/.test(expectedHex)) return false;

  const derivedBuf = crypto.scryptSync(plainPassword, saltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

/**
 * Firma JWT HMAC-SHA256 nativo con expiración deslizante de 30 minutos.
 */
export function signJwt(claims, ttlSeconds = SESSION_TTL_SECONDS) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: claims.id_usuario,
      email: claims.correo,
      role: claims.rol_codigo,
      roleName: claims.rol_nombre,
      iat: nowSec,
      exp: nowSec + ttlSeconds,
    })
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

/**
 * Verifica firma HMAC-SHA256 en tiempo constante y caducidad del token.
 */
export function verifyJwt(token) {
  if (typeof token !== 'string') {
    throw new HttpError(401, 'Token de sesión ausente.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new HttpError(401, 'Token de sesión con formato inválido.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest()
  );

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new HttpError(401, 'Firma de sesión inválida.');
  }

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(payloadB64));
  } catch {
    throw new HttpError(401, 'Carga útil de sesión corrupta.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new HttpError(401, 'La sesión ha expirado. Inicie sesión nuevamente.');
  }
  return payload;
}

export function extractBearerToken(event) {
  const headers = event?.headers || {};
  const raw = headers.authorization || headers.Authorization || '';
  if (!raw.startsWith('Bearer ')) {
    throw new HttpError(401, 'Se requiere autenticación Bearer.');
  }
  return raw.slice(7).trim();
}

/**
 * Autentica la solicitud contra PostgreSQL, valida que el usuario siga activo,
 * obtiene su rol vigente y emite un token renovado (sesión deslizante 30 min).
 */
export async function authenticateRequest(event) {
  const token = extractBearerToken(event);
  const claims = verifyJwt(token);

  const res = await query(
    `SELECT u.id_usuario, u.correo, u.nombre_completo, u.sede, u.activo,
            u.requiere_cambio_clave, r.id_rol, r.codigo AS rol_codigo, r.nombre AS rol_nombre
       FROM usuario u
       JOIN rol r ON r.id_rol = u.id_rol
      WHERE u.id_usuario = $1`,
    [claims.sub]
  );

  if (res.rowCount === 0) {
    throw new HttpError(401, 'Usuario no encontrado.');
  }
  const user = res.rows[0];
  if (!user.activo) {
    throw new HttpError(403, 'Cuenta desactivada. Contacte al Administrador.');
  }

  const renewedToken = signJwt(user, SESSION_TTL_SECONDS);
  return { user, renewedToken };
}

/**
 * Control de acceso estricto RBAC por código de rol ('ADMIN', 'COORDINADOR', 'TUTOR', 'POSTULANTE').
 */
export function requireRoles(user, allowedRoleCodes) {
  if (!user || !allowedRoleCodes.includes(user.rol_codigo)) {
    throw new HttpError(403, 'No cuenta con permisos para realizar esta acción.');
  }
}

/**
 * Verifica si existe al menos un Administrador con contraseña inicializada.
 * Permite el flujo de bootstrap único cuando el admin sembrado aún tiene __BOOTSTRAP_REQUIRED__.
 */
export async function getBootstrapState() {
  const res = await query(
    `SELECT u.id_usuario, u.correo, u.nombre_completo, u.password_hash
       FROM usuario u
       JOIN rol r ON r.id_rol = u.id_rol
      WHERE r.codigo = 'ADMIN' AND u.activo = TRUE
      ORDER BY u.creado_en ASC`
  );

  const hasInitializedAdmin = res.rows.some((row) => !isBootstrapRequired(row.password_hash));
  const pendingAdmin = res.rows.find((row) => isBootstrapRequired(row.password_hash)) || null;

  return {
    bootstrapRequired: !hasInitializedAdmin,
    pendingAdminEmail: pendingAdmin ? pendingAdmin.correo : null,
  };
}
