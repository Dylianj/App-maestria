import type {
  AuditLogRow,
  CatalogsResponse,
  Cohort,
  ConsolidatedReportPayload,
  CourseActivity,
  DashboardPayload,
  EvidenceRecord,
  FollowupRecord,
  IndividualReportPayload,
  MasterProgram,
  NotificationItem,
  PrepCourse,
  RiskConfig,
  TimelineEvent,
  TraceabilityReportPayload,
  TrackedEnrollment,
  UserAccount,
} from './types';

const TOKEN_STORAGE_KEY = 'maestrias_uide_jwt';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type UnauthorizedListener = () => void;
let unauthorizedListener: UnauthorizedListener | null = null;

export function setUnauthorizedListener(fn: UnauthorizedListener | null): void {
  unauthorizedListener = fn;
}

export function getStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Entorno sin sessionStorage
  }
}

export function clearSession(): void {
  setStoredToken(null);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  auth?: boolean;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  if (!API_BASE_URL) {
    throw new ApiError(
      503,
      'El servicio no está disponible en este momento. Intenta nuevamente más tarde.',
      'API_URL_MISSING'
    );
  }
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${API_BASE_URL}${cleanPath}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return url.toString();
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, auth = true } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const res = await fetch(buildUrl(path, query), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  // Renovación automática de sesión vía cabecera X-Renewed-Token
  const renewed = res.headers.get('X-Renewed-Token') || res.headers.get('x-renewed-token');
  if (renewed && res.ok) {
    setStoredToken(renewed);
  }

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (res.status === 401 && auth) {
    clearSession();
    unauthorizedListener?.();
  }

  if (!res.ok) {
    const payload = (data || {}) as { error?: string; code?: string };
    throw new ApiError(
      res.status,
      payload.error || `No se pudo completar la solicitud (${res.status}).`,
      payload.code || 'HTTP_ERROR'
    );
  }

  return data as T;
}

export async function fileToBase64(file: File): Promise<{
  content_base64: string;
  mime_type: string;
  file_name: string;
  tamano_bytes: number;
}> {
  if (file.size <= 0) {
    throw new Error('El archivo seleccionado está vacío.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('El archivo supera el límite máximo permitido de 5 MB.');
  }

  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });

  return {
    content_base64: base64,
    mime_type: file.type || 'application/pdf',
    file_name: file.name,
    tamano_bytes: file.size,
  };
}

/**
 * Abre una URL prefirmada S3 de 300s de forma segura sin depender de window.open.
 */
export function triggerPresignedUrlDownload(url: string, fileName?: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  if (fileName) {
    anchor.download = fileName;
  }
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

// ============================================================================
// ENDPOINTS TIPADOS DEL BACKEND AWS SERVERLESS
// ============================================================================

export const api = {
  // Catálogos y autenticación
  getCatalogs: () => apiRequest<CatalogsResponse>('/api/catalogs', { auth: false }),

  getBootstrapStatus: () =>
    apiRequest<{ bootstrapRequired: boolean; pendingAdminEmail: string | null }>(
      '/api/auth/bootstrap-status',
      { auth: false }
    ),

  bootstrapAdmin: async (payload: {
    correo?: string;
    nombre_completo?: string;
    password: string;
  }) => {
    const res = await apiRequest<{ token: string; expiresInSeconds: number; user: UserAccount }>(
      '/api/auth/bootstrap-admin',
      { method: 'POST', body: payload, auth: false }
    );
    setStoredToken(res.token);
    return res;
  },

  login: async (correo: string, password: string) => {
    const res = await apiRequest<{ token: string; expiresInSeconds: number; user: UserAccount }>(
      '/api/auth/login',
      { method: 'POST', body: { correo, password }, auth: false }
    );
    setStoredToken(res.token);
    return res;
  },

  register: async (payload: {
    correo: string;
    nombre_completo: string;
    password: string;
    sede: string;
    documento_identidad?: string;
    telefono?: string;
    ciudad?: string;
    titulo_pregrado?: string;
  }) => {
    const res = await apiRequest<{ token: string; expiresInSeconds: number; user: UserAccount }>(
      '/api/auth/register',
      { method: 'POST', body: payload, auth: false }
    );
    setStoredToken(res.token);
    return res;
  },

  getMe: () => apiRequest<{ user: UserAccount }>('/api/auth/me'),

  refreshSession: async () => {
    const res = await apiRequest<{ token: string; expiresInSeconds: number; user: UserAccount }>(
      '/api/auth/refresh',
      { method: 'POST' }
    );
    setStoredToken(res.token);
    return res;
  },

  updateOwnProfile: (payload: {
    nombre_completo?: string;
    sede?: string;
    documento_identidad?: string;
    telefono?: string;
    ciudad?: string;
    titulo_pregrado?: string;
  }) => apiRequest<{ user: UserAccount }>('/api/auth/profile', { method: 'PUT', body: payload }),

  changePassword: (current_password: string, new_password: string) =>
    apiRequest<{ message: string }>('/api/auth/password', {
      method: 'PUT',
      body: { current_password, new_password },
    }),

  // Usuarios
  listUsers: (params?: { role?: string; active?: boolean }) =>
    apiRequest<{ users: UserAccount[] }>('/api/users', { query: params }),

  createUser: (payload: {
    correo: string;
    nombre_completo: string;
    password: string;
    id_rol: number;
    sede: string;
    documento_identidad?: string;
    telefono?: string;
    titulo_pregrado?: string;
  }) => apiRequest<{ user: UserAccount }>('/api/users', { method: 'POST', body: payload }),

  updateUser: (
    id: string,
    payload: {
      nombre_completo?: string;
      id_rol?: number;
      sede?: string;
      activo?: boolean;
      password?: string;
    }
  ) => apiRequest<{ user: UserAccount }>(`/api/users/${id}`, { method: 'PUT', body: payload }),

  // Programas, Convocatorias, Cursos y Actividades
  listPrograms: () => apiRequest<{ programs: MasterProgram[] }>('/api/programs'),
  createProgram: (payload: {
    codigo: string;
    nombre: string;
    facultad: string;
    id_coordinador?: string;
  }) => apiRequest<{ program: MasterProgram }>('/api/programs', { method: 'POST', body: payload }),
  updateProgram: (id: string, payload: Partial<MasterProgram>) =>
    apiRequest<{ program: MasterProgram }>(`/api/programs/${id}`, { method: 'PUT', body: payload }),

  listCohorts: (programId?: string) =>
    apiRequest<{ cohorts: Cohort[] }>('/api/cohorts', { query: { programId } }),
  createCohort: (payload: {
    id_programa: string;
    codigo: string;
    nombre: string;
    fecha_inicio: string;
    fecha_cierre: string;
    porcentaje_minimo_aprobacion: number;
    requisitos_aprobacion: string;
  }) => apiRequest<{ cohort: Cohort }>('/api/cohorts', { method: 'POST', body: payload }),
  updateCohort: (id: string, payload: Partial<Cohort>) =>
    apiRequest<{ cohort: Cohort }>(`/api/cohorts/${id}`, { method: 'PUT', body: payload }),

  listCourses: (params?: { programId?: string; cohortId?: string; active?: boolean }) =>
    apiRequest<{ courses: PrepCourse[] }>('/api/courses', { query: params }),
  createCourse: (payload: {
    id_convocatoria: string;
    codigo: string;
    nombre: string;
    descripcion: string;
    fecha_limite: string;
    plazo_maximo_dias: number;
  }) => apiRequest<{ course: PrepCourse }>('/api/courses', { method: 'POST', body: payload }),
  updateCourse: (id: string, payload: Partial<PrepCourse>) =>
    apiRequest<{ course: PrepCourse }>(`/api/courses/${id}`, { method: 'PUT', body: payload }),

  listActivities: (courseId?: string) =>
    apiRequest<{
      activities: CourseActivity[];
      summary: {
        suma_ponderaciones: number;
        total_actividades: number;
        ponderacion_completa: boolean;
        advertencia_ponderacion: string | null;
      } | null;
    }>('/api/activities', { query: { courseId } }),

  createActivity: (payload: {
    id_curso: string;
    titulo: string;
    descripcion: string;
    tipo: 'Certificado PDF' | 'Proyecto';
    ponderacion_pct: number;
    fecha_limite: string;
    obligatoria: boolean;
    orden: number;
  }) =>
    apiRequest<{
      activity: CourseActivity;
      summary: {
        suma_ponderaciones: number;
        ponderacion_completa: boolean;
        advertencia_ponderacion: string | null;
      };
    }>('/api/activities', { method: 'POST', body: payload }),

  deleteActivity: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/activities/${id}`, { method: 'DELETE' }),

  // Inscripciones y S3 (maestrias-evidences-s3-prod)
  createEnrollment: (payload: { id_curso: string; id_postulante?: string; id_tutor?: string }) =>
    apiRequest<{ enrollment: TrackedEnrollment }>('/api/enrollments', {
      method: 'POST',
      body: payload,
    }),

  assignTutor: (enrollmentId: string, id_tutor: string | null) =>
    apiRequest<{ enrollment: TrackedEnrollment }>(`/api/enrollments/${enrollmentId}/tutor`, {
      method: 'PATCH',
      body: { id_tutor },
    }),

  updateEnrollmentStatus: (enrollmentId: string, estado: string) =>
    apiRequest<{ enrollment: TrackedEnrollment }>(`/api/enrollments/${enrollmentId}/status`, {
      method: 'PATCH',
      body: { estado },
    }),

  uploadPersonalDocument: (payload: {
    document_type: 'documento_identidad' | 'titulo_pregrado' | 'hoja_vida';
    file_name: string;
    mime_type: string;
    content_base64: string;
  }) =>
    apiRequest<{
      document_type: string;
      s3_key: string;
      file_name: string;
      tamano_bytes: number;
    }>('/api/documents/upload', { method: 'POST', body: payload }),

  getPersonalDocumentDownloadUrl: (payload: {
    document_type: 'documento_identidad' | 'titulo_pregrado' | 'hoja_vida';
    id_postulante?: string;
  }) =>
    apiRequest<{ downloadUrl: string; expiresInSeconds: number }>('/api/documents/download-url', {
      method: 'POST',
      body: payload,
    }),

  listEvidences: (params?: { enrollmentId?: string; status?: string }) =>
    apiRequest<{ evidences: EvidenceRecord[] }>('/api/evidences', { query: params }),

  uploadEvidence: (payload: {
    id_inscripcion: string;
    id_actividad?: string;
    scope?: 'activity' | 'followup';
    file_name: string;
    mime_type: string;
    content_base64: string;
    observaciones_postulante?: string;
  }) =>
    apiRequest<{
      evidence?: EvidenceRecord;
      s3_key?: string;
      nombre_archivo?: string;
    }>('/api/evidences/upload', { method: 'POST', body: payload }),

  reviewEvidence: (
    evidenceId: string,
    payload: { estado: 'Aprobada' | 'Rechazada'; observaciones_revisor: string }
  ) =>
    apiRequest<{
      evidence: EvidenceRecord;
      enrollmentStatus: string;
    }>(`/api/evidences/${evidenceId}/review`, { method: 'PATCH', body: payload }),

  getEvidenceDownloadUrl: (evidenceId: string) =>
    apiRequest<{ downloadUrl: string; expiresInSeconds: number }>(
      `/api/evidences/${evidenceId}/download-url`
    ),

  getS3KeyDownloadUrl: (s3_key: string, file_name?: string) =>
    apiRequest<{ downloadUrl: string; expiresInSeconds: number }>('/api/evidences/download-url', {
      method: 'POST',
      body: { s3_key, file_name },
    }),

  // Seguimiento y Riesgo
  listTrackedEnrollments: (params?: {
    programId?: string;
    courseId?: string;
    risk?: string;
    includeDetails?: boolean;
  }) =>
    apiRequest<{ enrollments: TrackedEnrollment[]; riskConfig: RiskConfig }>(
      '/api/tracking/enrollments',
      { query: params }
    ),

  getTrackedEnrollmentDetail: (enrollmentId: string) =>
    apiRequest<{ enrollment: TrackedEnrollment; riskConfig: RiskConfig }>(
      `/api/tracking/enrollments/${enrollmentId}`
    ),

  listFollowups: (enrollmentId?: string) =>
    apiRequest<{ followups: FollowupRecord[] }>('/api/followups', { query: { enrollmentId } }),

  createFollowup: (payload: {
    id_inscripcion: string;
    fecha_contacto: string;
    hora_contacto: string;
    tipo_contacto: string;
    accion_realizada: string;
    resultado: string;
    compromisos: string;
    observaciones: string;
    recomendaciones: string;
    respuesta_postulante: string;
    proxima_accion: string;
    estado_caso: string;
    id_evidencia_asociada?: string | null;
    adjunto_s3_key?: string | null;
    adjunto_nombre?: string | null;
  }) => apiRequest<{ followup: FollowupRecord }>('/api/followups', { method: 'POST', body: payload }),

  getRiskConfig: () => apiRequest<{ config: RiskConfig }>('/api/config/risk'),
  updateRiskConfig: (payload: Partial<RiskConfig>) =>
    apiRequest<{ config: RiskConfig }>('/api/config/risk', { method: 'PUT', body: payload }),

  // Notificaciones y alertas
  listNotifications: (params?: { unreadOnly?: boolean; eventType?: string; limit?: number }) =>
    apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications', {
      query: params,
    }),

  markNotificationRead: (id: string) =>
    apiRequest<{ notification: NotificationItem }>(`/api/notifications/${id}/read`, {
      method: 'PATCH',
    }),

  runDeadlineCheck: () =>
    apiRequest<{
      trigger: string;
      evaluatedEnrollments: number;
      alertsCreated: number;
      duplicatesSkipped: number;
      sesSent: number;
      sesLoggedOnly: number;
      sesFailed: number;
    }>('/api/notifications/run-deadline-check', { method: 'POST' }),

  // Dashboard, Trazabilidad, Reportes y Auditoría
  getDashboard: (params?: { programId?: string; cohortId?: string; courseId?: string }) =>
    apiRequest<DashboardPayload>('/api/dashboard', { query: params }),

  getTraceability: (params?: { enrollmentId?: string; programId?: string; limit?: number }) =>
    apiRequest<{ total: number; timeline: TimelineEvent[] }>('/api/traceability', {
      query: params,
    }),

  getIndividualReport: (enrollmentId: string) =>
    apiRequest<IndividualReportPayload>(`/api/reports/individual/${enrollmentId}`),

  getConsolidatedReport: (params?: {
    programId?: string;
    cohortId?: string;
    courseId?: string;
    risk?: string;
    status?: string;
  }) => apiRequest<ConsolidatedReportPayload>('/api/reports/consolidated', { query: params }),

  getTraceabilityReport: (params?: {
    enrollmentId?: string;
    programId?: string;
    courseId?: string;
  }) => apiRequest<TraceabilityReportPayload>('/api/reports/traceability', { query: params }),

  listAuditLogs: (params?: { entity?: string; action?: string; limit?: number }) =>
    apiRequest<{ logs: AuditLogRow[] }>('/api/audit-logs', { query: params }),
};
