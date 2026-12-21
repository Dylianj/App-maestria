export type RoleCode = 'ADMIN' | 'COORDINADOR' | 'TUTOR' | 'POSTULANTE';

export type EnrollmentStatus = 'En curso' | 'Aprobado' | 'No aprobado' | 'Retirado';
export type EvidenceStatus = 'Pendiente' | 'Aprobada' | 'Rechazada';
export type RiskLevel = 'Alto' | 'Medio' | 'Bajo';
export type ActivityType = 'Certificado PDF' | 'Proyecto';

export type ContactType =
  | 'Llamada telefónica'
  | 'Correo electrónico'
  | 'WhatsApp'
  | 'Videoconferencia'
  | 'Reunión presencial';

export type FollowupResult =
  | 'Contactado efectivo'
  | 'Compromiso adquirido'
  | 'Sin respuesta'
  | 'Caso regularizado'
  | 'Escalado a Coordinación';

export type CaseStatus =
  | 'Abierto'
  | 'En monitoreo'
  | 'En riesgo'
  | 'Cerrado — Aprobado'
  | 'Cerrado — Desistimiento';

export type SesDeliveryStatus = 'Enviado' | 'Registrado_Sin_SES' | 'Fallido';

export interface RoleCatalogItem {
  id_rol: number;
  codigo: RoleCode;
  nombre: string;
  descripcion: string;
}

export interface CatalogsResponse {
  roles: RoleCatalogItem[];
  sedes: string[];
  tiposContacto: ContactType[];
  resultadosSeguimiento: FollowupResult[];
  estadosCaso: CaseStatus[];
  estadosInscripcion: EnrollmentStatus[];
  tiposActividad: ActivityType[];
  bootstrapRequired: boolean;
}

export interface ApplicantProfileData {
  documento_identidad: string;
  telefono: string;
  ciudad: string;
  titulo_pregrado: string;
  s3_key_documento_identidad: string | null;
  s3_key_titulo_pregrado: string | null;
  s3_key_hoja_vida: string | null;
  perfil_completo: boolean;
}

export interface UserAccount {
  id_usuario: string;
  correo: string;
  nombre_completo: string;
  sede: string;
  activo: boolean;
  requiere_cambio_clave: boolean;
  ultimo_acceso_en: string | null;
  creado_en: string;
  id_rol: number;
  rol_codigo: RoleCode;
  rol_nombre: string;
  sin_contrasena_inicial?: boolean;
  perfil: ApplicantProfileData | null;
}

export interface RiskConfig {
  id_config?: number;
  plazo_maximo_dias: number;
  dias_inactividad_riesgo_alto: number;
  seguimientos_sin_respuesta_alto: number;
  avance_minimo_riesgo_medio: number;
  dias_proximidad_riesgo_medio: number;
  dias_proximidad_riesgo_alto: number;
  porcentaje_aprobacion_default: number;
  dias_alertas_vencimiento: number[];
  actualizado_en?: string;
}

export interface MasterProgram {
  id_programa: string;
  codigo: string;
  nombre: string;
  facultad: string;
  id_coordinador: string;
  coordinador_nombre?: string;
  coordinador_correo?: string;
  total_convocatorias?: number;
  activo: boolean;
  creado_en: string;
}

export interface Cohort {
  id_convocatoria: string;
  id_programa: string;
  programa_codigo?: string;
  programa_nombre?: string;
  facultad?: string;
  codigo: string;
  nombre: string;
  fecha_inicio: string;
  fecha_cierre: string;
  porcentaje_minimo_aprobacion: number;
  requisitos_aprobacion: string;
  activa: boolean;
}

export interface PrepCourse {
  id_curso: string;
  id_convocatoria: string;
  convocatoria_codigo?: string;
  convocatoria_nombre?: string;
  porcentaje_minimo_aprobacion?: number;
  requisitos_aprobacion?: string;
  id_programa?: string;
  programa_codigo?: string;
  programa_nombre?: string;
  facultad?: string;
  codigo: string;
  nombre: string;
  descripcion: string;
  fecha_limite: string;
  plazo_maximo_dias: number;
  activo: boolean;
  suma_ponderaciones?: number;
  total_actividades?: number;
  total_inscritos?: number;
  ponderacion_completa?: boolean;
  advertencia_ponderacion?: string | null;
}

export interface CourseActivity {
  id_actividad: string;
  id_curso: string;
  curso_codigo?: string;
  curso_nombre?: string;
  titulo: string;
  descripcion: string;
  tipo: ActivityType;
  ponderacion_pct: number;
  fecha_limite: string;
  obligatoria: boolean;
  orden: number;
}

export interface EvidenceRecord {
  id_evidencia: string;
  id_inscripcion: string;
  id_actividad: string;
  s3_bucket: string;
  s3_key: string;
  nombre_archivo: string;
  mime_type: string;
  tamano_bytes: number;
  estado: EvidenceStatus;
  observaciones_postulante: string;
  observaciones_revisor: string;
  revisado_por: string | null;
  revisor_nombre?: string | null;
  revisado_en: string | null;
  version: number;
  cargado_en: string;
  actividad_titulo?: string;
  actividad_tipo?: ActivityType;
  ponderacion_pct?: number;
  postulante_nombre?: string;
  curso_nombre?: string;
  programa_nombre?: string;
}

export interface FollowupRecord {
  id_seguimiento: string;
  numero_seguimiento: string;
  id_inscripcion: string;
  id_tutor: string;
  tutor_nombre?: string;
  tutor_correo?: string;
  id_postulante?: string;
  postulante_nombre?: string;
  curso_nombre?: string;
  programa_nombre?: string;
  id_evidencia_asociada: string | null;
  fecha_contacto: string;
  hora_contacto: string;
  tipo_contacto: ContactType;
  accion_realizada: string;
  resultado: FollowupResult;
  compromisos: string;
  observaciones: string;
  recomendaciones: string;
  respuesta_postulante: string;
  proxima_accion: string;
  estado_caso: CaseStatus;
  adjunto_s3_key?: string | null;
  adjunto_nombre?: string | null;
  creado_en: string;
}

export interface TrackedEnrollment {
  id_inscripcion: string;
  id_postulante: string;
  id_curso: string;
  id_tutor: string | null;
  fecha_inscripcion: string;
  fecha_limite: string;
  estado: EnrollmentStatus;
  ultima_actividad_en: string;
  creado_en: string;
  postulante_nombre: string;
  postulante_correo: string;
  postulante_sede: string;
  documento_identidad?: string | null;
  telefono?: string | null;
  ciudad?: string | null;
  titulo_pregrado?: string | null;
  s3_key_documento_identidad?: string | null;
  s3_key_titulo_pregrado?: string | null;
  s3_key_hoja_vida?: string | null;
  perfil_completo?: boolean;
  tutor_nombre: string | null;
  tutor_correo?: string | null;
  curso_codigo: string;
  curso_nombre: string;
  convocatoria_codigo: string;
  convocatoria_nombre: string;
  porcentaje_minimo_aprobacion: number;
  requisitos_aprobacion?: string;
  id_programa: string;
  programa_codigo: string;
  programa_nombre: string;
  facultad: string;
  avance_ponderado_pct: number;
  actividades_completadas: number;
  actividades_pendientes: number;
  total_actividades: number;
  evidencias_rechazadas: number;
  cumple_aprobacion: boolean;
  dias_restantes: number;
  dias_inactividad: number;
  seguimientos_total: number;
  seguimientos_sin_respuesta_consecutivos: number;
  ultimo_seguimiento: FollowupRecord | null;
  riesgo_nivel: RiskLevel;
  riesgo_motivos: string[];
  activities?: CourseActivity[];
  evidences?: EvidenceRecord[];
  followups?: FollowupRecord[];
}

export interface NotificationItem {
  id_notificacion: string;
  id_destinatario: string;
  destinatario_nombre?: string;
  destinatario_correo?: string;
  id_inscripcion: string | null;
  id_actividad: string | null;
  curso_nombre?: string | null;
  actividad_titulo?: string | null;
  tipo_evento: string;
  dias_anticipacion: number;
  asunto: string;
  cuerpo: string;
  canal: 'SES_Y_BANDEJA' | 'SOLO_BANDEJA';
  estado_envio_ses: SesDeliveryStatus;
  ses_message_id: string | null;
  leida: boolean;
  enviado_en: string;
}

export interface DashboardPayload {
  role: RoleCode;
  generatedAt: string;
  kpis: {
    totalPostulantes: number;
    cursosActivos: number;
    postulantesAprobados: number;
    postulantesEnRiesgo: number;
    porcentajeCumplimiento: number;
    actividadesPendientes: number;
    seguimientosRealizados: number;
    seguimientosSinRespuesta: number;
  };
  charts: {
    distribucionPorPrograma: Array<{
      id_programa: string;
      codigo: string;
      programa: string;
      total: number;
      aprobados: number;
      enCurso: number;
      enRiesgo: number;
    }>;
    estadoDeAvance: Array<{ rango: string; cantidad: number }>;
    clasificacionPorRiesgo: Array<{ nivel: RiskLevel; cantidad: number; color: string }>;
    actividadesPendientesVsCompletadas: Array<{
      codigo: string;
      curso: string;
      completadas: number;
      pendientes: number;
    }>;
    cumplimientoDeFechas: Array<{ estadoPlazo: string; cantidad: number; color: string }>;
    seguimientosPorTutor: Array<{
      id_tutor: string;
      tutor: string;
      total: number;
      efectivos: number;
      compromisos: number;
      sinRespuesta: number;
      regularizados: number;
      escalados: number;
    }>;
  };
  priorityAlerts: Array<{
    id_inscripcion: string;
    postulante_nombre: string;
    postulante_correo: string;
    programa_nombre: string;
    curso_nombre: string;
    tutor_nombre: string;
    avance_ponderado_pct: number;
    dias_restantes: number;
    riesgo_nivel: RiskLevel;
    riesgo_motivos: string[];
  }>;
  riskConfig: RiskConfig;
}

export interface TimelineEvent {
  id: string;
  fecha_hora: string;
  categoria: 'INSCRIPCION' | 'EVIDENCIA' | 'REVISION' | 'SEGUIMIENTO' | 'NOTIFICACION' | 'AUDITORIA';
  titulo: string;
  detalle: string;
  actor: string;
  rol_actor: string;
  postulante_nombre: string | null;
  id_inscripcion: string | null;
  estado: string;
  codigo?: string;
}

export interface AuditLogRow {
  id_auditoria: number;
  fecha_hora: string;
  id_actor: string | null;
  nombre_actor: string;
  rol_actor: string;
  id_postulante_afectado: string | null;
  postulante_afectado_nombre?: string | null;
  accion: string;
  entidad: string;
  entidad_id: string;
  detalle: string;
}

export interface IndividualReportPayload {
  reportType: 'REPORTE_INDIVIDUAL';
  generatedAt: string;
  generatedBy: { nombre: string; rol: string };
  postulante: {
    id_usuario: string;
    nombre_completo: string;
    correo: string;
    sede: string;
    documento_identidad: string;
    telefono: string;
    ciudad: string;
    titulo_pregrado: string;
    perfil_completo: boolean;
    documentos_personales: {
      documento_identidad: boolean;
      titulo_pregrado: boolean;
      hoja_vida: boolean;
    };
  };
  expediente: {
    id_inscripcion: string;
    programa_codigo: string;
    programa_nombre: string;
    facultad: string;
    convocatoria_codigo: string;
    convocatoria_nombre: string;
    curso_codigo: string;
    curso_nombre: string;
    tutor_nombre: string;
    tutor_correo: string;
    fecha_inscripcion: string;
    fecha_limite: string;
    dias_restantes: number;
    dias_inactividad: number;
    estado: EnrollmentStatus;
    porcentaje_minimo_aprobacion: number;
    requisitos_aprobacion: string;
    avance_ponderado_pct: number;
    actividades_completadas: number;
    actividades_pendientes: number;
    total_actividades: number;
    riesgo_nivel: RiskLevel;
    riesgo_motivos: string[];
  };
  actividades: Array<{
    id_actividad: string;
    orden: number;
    titulo: string;
    tipo: ActivityType;
    ponderacion_pct: number;
    fecha_limite: string;
    obligatoria: boolean;
    estado_evidencia: string;
    nombre_archivo: string | null;
    version: number;
    cargado_en: string | null;
    revisado_en: string | null;
    revisor_nombre: string | null;
    observaciones_postulante: string;
    observaciones_revisor: string;
  }>;
  seguimientos: FollowupRecord[];
  notificaciones: NotificationItem[];
  lineaTiempo: TimelineEvent[];
  riskConfig: RiskConfig;
}

export interface ConsolidatedReportPayload {
  reportType: 'MATRIZ_CONSOLIDADA';
  generatedAt: string;
  generatedBy: { nombre: string; rol: string };
  kpis: DashboardPayload['kpis'];
  totalRows: number;
  rows: Array<{
    id_inscripcion: string;
    postulante_nombre: string;
    postulante_correo: string;
    documento_identidad: string;
    sede: string;
    programa_codigo: string;
    programa_nombre: string;
    convocatoria_codigo: string;
    curso_codigo: string;
    curso_nombre: string;
    tutor_nombre: string;
    fecha_inscripcion: string;
    fecha_limite: string;
    dias_restantes: number;
    dias_inactividad: number;
    actividades_completadas: number;
    actividades_pendientes: number;
    total_actividades: number;
    avance_ponderado_pct: number;
    porcentaje_minimo_aprobacion: number;
    estado: EnrollmentStatus;
    riesgo_nivel: RiskLevel;
    riesgo_motivos: string;
    seguimientos_total: number;
    seguimientos_sin_respuesta: number;
    ultimo_seguimiento_codigo: string;
    ultimo_seguimiento_fecha: string;
    ultimo_seguimiento_resultado: string;
  }>;
}

export interface TraceabilityReportPayload {
  reportType: 'INFORME_TRAZABILIDAD';
  generatedAt: string;
  generatedBy: { nombre: string; rol: string };
  summary: {
    totalEventos: number;
    totalSeguimientos: number;
    totalNotificaciones: number;
    totalExpedientes: number;
  };
  timeline: TimelineEvent[];
  followups: Array<{
    numero_seguimiento: string;
    fecha_contacto: string;
    hora_contacto: string;
    postulante_nombre: string;
    programa_nombre: string;
    curso_nombre: string;
    tutor_nombre: string;
    tipo_contacto: ContactType;
    accion_realizada: string;
    resultado: FollowupResult;
    compromisos: string;
    observaciones: string;
    proxima_accion: string;
    estado_caso: CaseStatus;
  }>;
  notifications: Array<{
    enviado_en: string;
    postulante_nombre: string;
    postulante_correo: string;
    curso_nombre: string;
    tipo_evento: string;
    dias_anticipacion: number;
    asunto: string;
    canal: string;
    estado_envio_ses: SesDeliveryStatus;
    leida: boolean;
  }>;
}
