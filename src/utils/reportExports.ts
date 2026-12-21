import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  ConsolidatedReportPayload,
  IndividualReportPayload,
  TraceabilityReportPayload,
} from '../types';

const UIDE_NAVY: [number, number, number] = [15, 38, 92]; // #0F265C
const UIDE_MAROON: [number, number, number] = [145, 0, 72]; // #910048

function addInstitutionalHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  generatedBy: { nombre: string; rol: string },
  generatedAt: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(...UIDE_NAVY);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(...UIDE_MAROON);
  doc.rect(0, 26, pageWidth, 2.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('UIDE — UNIVERSIDAD INTERNACIONAL DEL ECUADOR', 14, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(title, 14, 18);

  doc.setFontSize(8);
  doc.text(`Emitido: ${new Date(generatedAt).toLocaleString('es-EC')}`, pageWidth - 14, 11, {
    align: 'right',
  });
  doc.text(`Por: ${generatedBy.nombre} (${generatedBy.rol})`, pageWidth - 14, 18, {
    align: 'right',
  });

  doc.setTextColor(55, 65, 81);
  doc.setFontSize(9);
  doc.text(subtitle, 14, 35);
  return 41;
}

function addPageFooters(doc: jsPDF): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Universidad Internacional del Ecuador — Dirección de Posgrados',
      14,
      pageHeight - 8
    );
    doc.text(`Página ${i} de ${pageCount}`, pageWidth - 14, pageHeight - 8, { align: 'right' });
  }
}

/**
 * 1. REPORTE INDIVIDUAL DEL POSTULANTE (PDF institucional UIDE)
 */
export function exportIndividualReportPdf(payload: IndividualReportPayload): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  let y = addInstitutionalHeader(
    doc,
    'REPORTE INDIVIDUAL DE EXPEDIENTE ACADÉMICO Y SEGUIMIENTO',
    `${payload.expediente.programa_nombre} · ${payload.expediente.convocatoria_codigo} · ${payload.expediente.curso_nombre}`,
    payload.generatedBy,
    payload.generatedAt
  );

  // Datos del postulante y expediente
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: UIDE_NAVY, fontSize: 8.5 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
    head: [['Datos del Postulante', 'Detalle', 'Estado del Expediente', 'Indicador']],
    body: [
      [
        'Nombre completo',
        payload.postulante.nombre_completo,
        'Estado inscripción',
        payload.expediente.estado,
      ],
      [
        'Correo electrónico',
        payload.postulante.correo,
        'Avance ponderado',
        `${payload.expediente.avance_ponderado_pct}% (Mín: ${payload.expediente.porcentaje_minimo_aprobacion}%)`,
      ],
      [
        'Cédula / Documento',
        payload.postulante.documento_identidad,
        'Semáforo de riesgo',
        `Riesgo ${payload.expediente.riesgo_nivel}`,
      ],
      [
        'Sede / Ciudad',
        `${payload.postulante.sede} / ${payload.postulante.ciudad}`,
        'Fecha límite (restantes)',
        `${payload.expediente.fecha_limite} (${payload.expediente.dias_restantes} días)`,
      ],
      [
        'Teléfono',
        payload.postulante.telefono,
        'Días de inactividad',
        `${payload.expediente.dias_inactividad} días`,
      ],
      [
        'Título de pregrado',
        payload.postulante.titulo_pregrado,
        'Tutor asignado',
        payload.expediente.tutor_nombre,
      ],
      [
        'Documentos personales',
        `ID: ${payload.postulante.documentos_personales.documento_identidad ? 'Sí' : 'No'} | Título: ${payload.postulante.documentos_personales.titulo_pregrado ? 'Sí' : 'No'} | CV: ${payload.postulante.documentos_personales.hoja_vida ? 'Sí' : 'No'}`,
        'Actividades',
        `${payload.expediente.actividades_completadas} aprobadas / ${payload.expediente.actividades_pendientes} pendientes`,
      ],
    ],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 7;

  // Matriz de actividades y evidencias
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...UIDE_NAVY);
  doc.text('1. Matriz de Actividades, Ponderaciones y Evidencias', 14, y);

  autoTable(doc, {
    startY: y + 3,
    theme: 'striped',
    headStyles: { fillColor: UIDE_MAROON, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['#', 'Actividad', 'Tipo', 'Peso', 'Límite', 'Estado', 'Archivo / Versión', 'Observaciones']],
    body: payload.actividades.map((a) => [
      String(a.orden),
      a.titulo,
      a.tipo,
      `${a.ponderacion_pct}%`,
      a.fecha_limite,
      a.estado_evidencia,
      a.nombre_archivo ? `${a.nombre_archivo} (v${a.version})` : 'Sin archivo',
      a.observaciones_revisor || a.observaciones_postulante || '—',
    ]),
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 7;

  // Historial de seguimientos tutoriales
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...UIDE_NAVY);
  doc.text(`2. Bitácora de Seguimientos Tutoriales (${payload.seguimientos.length})`, 14, y);

  autoTable(doc, {
    startY: y + 3,
    theme: 'striped',
    headStyles: { fillColor: UIDE_NAVY, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Código', 'Fecha / Hora', 'Canal', 'Resultado', 'Estado Caso', 'Acción y Compromisos']],
    body:
      payload.seguimientos.length > 0
        ? payload.seguimientos.map((f) => [
            f.numero_seguimiento,
            `${String(f.fecha_contacto).slice(0, 10)} ${String(f.hora_contacto).slice(0, 5)}`,
            f.tipo_contacto,
            f.resultado,
            f.estado_caso,
            `${f.accion_realizada}${f.compromisos ? ` | Compromisos: ${f.compromisos}` : ''}`,
          ])
        : [['—', '—', '—', '—', '—', 'Sin seguimientos registrados']],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 7;

  // Notificaciones enviadas
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...UIDE_NAVY);
  doc.text(`3. Historial de Notificaciones y Alertas (${payload.notificaciones.length})`, 14, y);

  autoTable(doc, {
    startY: y + 3,
    theme: 'striped',
    headStyles: { fillColor: UIDE_NAVY, fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Fecha', 'Evento', 'Anticipación', 'Asunto', 'Estado de correo']],
    body:
      payload.notificaciones.length > 0
        ? payload.notificaciones.map((n) => [
            new Date(n.enviado_en).toLocaleDateString('es-EC'),
            n.tipo_evento,
            n.dias_anticipacion ? `${n.dias_anticipacion} d` : 'Inmediata',
            n.asunto,
            n.estado_envio_ses === 'Enviado'
              ? 'Enviado'
              : n.estado_envio_ses === 'Fallido'
              ? 'Error'
              : 'Pendiente',
          ])
        : [['—', '—', '—', 'Sin notificaciones registradas', '—']],
  });

  addPageFooters(doc);
  const safeSlug = payload.postulante.nombre_completo.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32);
  doc.save(`UIDE_Reporte_Individual_${safeSlug}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * 2A. MATRIZ CONSOLIDADA — PDF (horizontal)
 */
export function exportConsolidatedPdf(payload: ConsolidatedReportPayload): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  let y = addInstitutionalHeader(
    doc,
    'MATRIZ CONSOLIDADA DE POSTULANTES Y CUMPLIMIENTO',
    `Total expedientes: ${payload.totalRows} | Aprobados: ${payload.kpis.postulantesAprobados} | Riesgo Alto: ${payload.kpis.postulantesEnRiesgo} | Cumplimiento global: ${payload.kpis.porcentajeCumplimiento}%`,
    payload.generatedBy,
    payload.generatedAt
  );

  autoTable(doc, {
    startY: y,
    theme: 'striped',
    headStyles: { fillColor: UIDE_NAVY, fontSize: 7.5 },
    bodyStyles: { fontSize: 7 },
    head: [
      [
        'Postulante',
        'Sede',
        'Programa / Cohorte',
        'Curso',
        'Tutor',
        'Avance',
        'Act. Comp/Tot',
        'Límite (días)',
        'Estado',
        'Riesgo',
        'Seg. (Sin resp.)',
        'Último Seg.',
      ],
    ],
    body: payload.rows.map((r) => [
      `${r.postulante_nombre}\n${r.postulante_correo}`,
      r.sede,
      `${r.programa_codigo} (${r.convocatoria_codigo})`,
      r.curso_nombre,
      r.tutor_nombre,
      `${r.avance_ponderado_pct}%`,
      `${r.actividades_completadas}/${r.total_actividades}`,
      `${r.fecha_limite} (${r.dias_restantes}d)`,
      r.estado,
      r.riesgo_nivel,
      `${r.seguimientos_total} (${r.seguimientos_sin_respuesta})`,
      r.ultimo_seguimiento_codigo,
    ]),
  });

  addPageFooters(doc);
  doc.save(`UIDE_Matriz_Consolidada_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * 2B. MATRIZ CONSOLIDADA — EXCEL (.xlsx)
 */
export function exportConsolidatedExcel(payload: ConsolidatedReportPayload): void {
  const wb = XLSX.utils.book_new();

  const kpiSheet = XLSX.utils.json_to_sheet([
    { Indicador: 'Fecha de emisión', Valor: new Date(payload.generatedAt).toLocaleString('es-EC') },
    { Indicador: 'Emitido por', Valor: `${payload.generatedBy.nombre} (${payload.generatedBy.rol})` },
    { Indicador: 'Total Postulantes', Valor: payload.kpis.totalPostulantes },
    { Indicador: 'Cursos Activos', Valor: payload.kpis.cursosActivos },
    { Indicador: 'Postulantes Aprobados', Valor: payload.kpis.postulantesAprobados },
    { Indicador: 'Postulantes en Riesgo Alto', Valor: payload.kpis.postulantesEnRiesgo },
    { Indicador: '% Cumplimiento Global', Valor: `${payload.kpis.porcentajeCumplimiento}%` },
    { Indicador: 'Actividades Pendientes', Valor: payload.kpis.actividadesPendientes },
    { Indicador: 'Seguimientos Realizados', Valor: payload.kpis.seguimientosRealizados },
    { Indicador: 'Seguimientos Sin Respuesta', Valor: payload.kpis.seguimientosSinRespuesta },
  ]);
  XLSX.utils.book_append_sheet(wb, kpiSheet, 'Resumen_KPIs');

  const matrixRows = payload.rows.map((r) => ({
    Postulante: r.postulante_nombre,
    Correo: r.postulante_correo,
    Documento_Identidad: r.documento_identidad,
    Sede: r.sede,
    Codigo_Programa: r.programa_codigo,
    Programa: r.programa_nombre,
    Convocatoria: r.convocatoria_codigo,
    Codigo_Curso: r.curso_codigo,
    Curso_Preparatorio: r.curso_nombre,
    Tutor: r.tutor_nombre,
    Fecha_Inscripcion: r.fecha_inscripcion,
    Fecha_Limite: r.fecha_limite,
    Dias_Restantes: r.dias_restantes,
    Dias_Inactividad: r.dias_inactividad,
    Actividades_Completadas: r.actividades_completadas,
    Actividades_Pendientes: r.actividades_pendientes,
    Total_Actividades: r.total_actividades,
    Avance_Ponderado_Pct: r.avance_ponderado_pct,
    Minimo_Aprobacion_Pct: r.porcentaje_minimo_aprobacion,
    Estado: r.estado,
    Nivel_Riesgo: r.riesgo_nivel,
    Motivos_Riesgo: r.riesgo_motivos,
    Seguimientos_Total: r.seguimientos_total,
    Seguimientos_Sin_Respuesta: r.seguimientos_sin_respuesta,
    Ultimo_Seguimiento: r.ultimo_seguimiento_codigo,
    Fecha_Ultimo_Seguimiento: r.ultimo_seguimiento_fecha,
    Resultado_Ultimo_Seguimiento: r.ultimo_seguimiento_resultado,
  }));
  const matrixSheet = XLSX.utils.json_to_sheet(matrixRows);
  XLSX.utils.book_append_sheet(wb, matrixSheet, 'Matriz_Consolidada');

  XLSX.writeFile(wb, `UIDE_Matriz_Consolidada_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/**
 * 3A. INFORME DE TRAZABILIDAD — PDF (horizontal)
 */
export function exportTraceabilityPdf(payload: TraceabilityReportPayload): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  let y = addInstitutionalHeader(
    doc,
    'INFORME DE TRAZABILIDAD, SEGUIMIENTO TUTORIAL Y NOTIFICACIONES',
    `Expedientes: ${payload.summary.totalExpedientes} | Eventos cronológicos: ${payload.summary.totalEventos} | Seguimientos: ${payload.summary.totalSeguimientos} | Notificaciones: ${payload.summary.totalNotificaciones}`,
    payload.generatedBy,
    payload.generatedAt
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...UIDE_NAVY);
  doc.text('1. Seguimientos Tutoriales', 14, y);

  autoTable(doc, {
    startY: y + 3,
    theme: 'striped',
    headStyles: { fillColor: UIDE_MAROON, fontSize: 7.5 },
    bodyStyles: { fontSize: 7 },
    head: [
      ['Código', 'Fecha/Hora', 'Postulante', 'Curso', 'Tutor', 'Canal', 'Resultado', 'Estado Caso', 'Observaciones'],
    ],
    body:
      payload.followups.length > 0
        ? payload.followups.map((f) => [
            f.numero_seguimiento,
            `${f.fecha_contacto} ${f.hora_contacto}`,
            f.postulante_nombre,
            f.curso_nombre,
            f.tutor_nombre,
            f.tipo_contacto,
            f.resultado,
            f.estado_caso,
            f.observaciones,
          ])
        : [['—', '—', 'Sin seguimientos registrados', '—', '—', '—', '—', '—', '—']],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 7;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...UIDE_NAVY);
  doc.text('2. Línea de Tiempo Cronológica de Eventos', 14, y);

  autoTable(doc, {
    startY: y + 3,
    theme: 'striped',
    headStyles: { fillColor: UIDE_NAVY, fontSize: 7.5 },
    bodyStyles: { fontSize: 7 },
    head: [['Fecha / Hora', 'Categoría', 'Actor (Rol)', 'Postulante', 'Evento', 'Detalle']],
    body: payload.timeline.slice(0, 120).map((t) => [
      new Date(t.fecha_hora).toLocaleString('es-EC'),
      t.categoria,
      `${t.actor} (${t.rol_actor})`,
      t.postulante_nombre || '—',
      t.titulo,
      t.detalle,
    ]),
  });

  addPageFooters(doc);
  doc.save(`UIDE_Informe_Trazabilidad_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * 3B. INFORME DE TRAZABILIDAD — EXCEL (.xlsx)
 */
export function exportTraceabilityExcel(payload: TraceabilityReportPayload): void {
  const wb = XLSX.utils.book_new();

  const timelineSheet = XLSX.utils.json_to_sheet(
    payload.timeline.map((t) => ({
      Fecha_Hora: new Date(t.fecha_hora).toLocaleString('es-EC'),
      Categoria: t.categoria,
      Actor: t.actor,
      Rol_Actor: t.rol_actor,
      Postulante: t.postulante_nombre || '',
      Titulo: t.titulo,
      Detalle: t.detalle,
      Estado: t.estado,
    }))
  );
  XLSX.utils.book_append_sheet(wb, timelineSheet, 'Linea_Tiempo');

  const followupsSheet = XLSX.utils.json_to_sheet(
    payload.followups.map((f) => ({
      Numero_Seguimiento: f.numero_seguimiento,
      Fecha: f.fecha_contacto,
      Hora: f.hora_contacto,
      Postulante: f.postulante_nombre,
      Programa: f.programa_nombre,
      Curso: f.curso_nombre,
      Tutor: f.tutor_nombre,
      Tipo_Contacto: f.tipo_contacto,
      Accion_Realizada: f.accion_realizada,
      Resultado: f.resultado,
      Compromisos: f.compromisos,
      Observaciones: f.observaciones,
      Proxima_Accion: f.proxima_accion,
      Estado_Caso: f.estado_caso,
    }))
  );
  XLSX.utils.book_append_sheet(wb, followupsSheet, 'Seguimientos');

  const notifSheet = XLSX.utils.json_to_sheet(
    payload.notifications.map((n) => ({
      Fecha_Envio: new Date(n.enviado_en).toLocaleString('es-EC'),
      Postulante: n.postulante_nombre,
      Correo: n.postulante_correo,
      Curso: n.curso_nombre,
      Evento: n.tipo_evento,
      Dias_Anticipacion: n.dias_anticipacion,
      Asunto: n.asunto,
      Canal: n.canal,
      Estado_Correo:
        n.estado_envio_ses === 'Enviado'
          ? 'Enviado'
          : n.estado_envio_ses === 'Fallido'
          ? 'Error'
          : 'Pendiente',
      Leida: n.leida ? 'Sí' : 'No',
    }))
  );
  XLSX.utils.book_append_sheet(wb, notifSheet, 'Notificaciones');

  XLSX.writeFile(wb, `UIDE_Informe_Trazabilidad_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
