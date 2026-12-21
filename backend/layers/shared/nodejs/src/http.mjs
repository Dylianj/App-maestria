export class HttpError extends Error {
  constructor(statusCode, message, code = 'ERROR') {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Lee método HTTP compatible con API Gateway HTTP API v2.0 y REST API v1.0.
 */
export function getMethod(event) {
  return String(event?.requestContext?.http?.method || event?.httpMethod || 'GET').toUpperCase();
}

/**
 * Normaliza la ruta leyendo rawPath/path y removiendo el prefijo de stage (ej. /prod).
 */
export function getPath(event) {
  let raw = String(event?.rawPath || event?.path || '/');
  const stage = process.env.STAGE_NAME || 'prod';
  const stagePrefix = `/${stage}`;

  if (raw === stagePrefix) {
    raw = '/';
  } else if (raw.startsWith(`${stagePrefix}/`)) {
    raw = raw.slice(stagePrefix.length);
  } else if (raw.startsWith('/prod/')) {
    raw = raw.slice('/prod'.length);
  }

  if (raw.length > 1 && raw.endsWith('/')) {
    raw = raw.slice(0, -1);
  }
  return raw;
}

export function getQuery(event) {
  return event?.queryStringParameters || {};
}

export function parseBody(event) {
  if (!event?.body) return {};
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : String(event.body);
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    throw new HttpError(400, 'El cuerpo JSON de la solicitud no es válido.');
  }
}

export function buildHeaders(renewedToken = null) {
  const origin = process.env.FRONTEND_ORIGIN || '';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  };

  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
    headers['Access-Control-Expose-Headers'] = 'X-Renewed-Token';
    headers.Vary = 'Origin';
  }

  if (renewedToken) {
    headers['X-Renewed-Token'] = renewedToken;
  }

  return headers;
}

export function jsonResponse(statusCode, payload, renewedToken = null) {
  return {
    statusCode,
    headers: buildHeaders(renewedToken),
    body: JSON.stringify(payload),
  };
}

export function handleError(err) {
  if (err instanceof HttpError) {
    return jsonResponse(err.statusCode, {
      error: err.message,
      code: err.code,
    });
  }

  // Mapeo seguro de errores PostgreSQL sin exponer detalles internos
  const pgCode = err?.code;
  if (pgCode === '23505') {
    return jsonResponse(409, {
      error: 'Ya existe un registro con los mismos datos únicos.',
      code: 'CONFLICT',
    });
  }
  if (pgCode === '23503') {
    return jsonResponse(400, {
      error: 'Referencia inválida: el registro relacionado no existe o está en uso.',
      code: 'FOREIGN_KEY_VIOLATION',
    });
  }
  if (pgCode === '23514' || pgCode === 'P0001') {
    return jsonResponse(400, {
      error: err.message || 'Los datos incumplen una regla de integridad académica.',
      code: 'VALIDATION_ERROR',
    });
  }
  if (pgCode === '22P02') {
    return jsonResponse(400, {
      error: 'Formato de identificador o parámetro inválido.',
      code: 'INVALID_SYNTAX',
    });
  }

  console.error('Error interno en Lambda:', err);
  return jsonResponse(500, {
    error: 'Error interno del servidor al procesar la solicitud.',
    code: 'INTERNAL_ERROR',
  });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function assertUuid(value, fieldName = 'id') {
  if (typeof value !== 'string' || !UUID_REGEX.test(value)) {
    throw new HttpError(400, `Identificador inválido en campo "${fieldName}".`);
  }
  return value;
}

export function assertIsoDate(value, fieldName = 'fecha') {
  if (typeof value !== 'string' || !DATE_REGEX.test(value)) {
    throw new HttpError(400, `Formato de fecha inválido en "${fieldName}" (esperado YYYY-MM-DD).`);
  }
  return value;
}

export function assertEmail(value) {
  const clean = String(value || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(clean) || clean.length > 160) {
    throw new HttpError(400, 'Dirección de correo electrónico inválida.');
  }
  return clean;
}

export function cleanText(value, maxLen = 500) {
  return String(value ?? '').trim().slice(0, maxLen);
}
