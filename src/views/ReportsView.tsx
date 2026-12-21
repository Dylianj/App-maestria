import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, FileSpreadsheet, FileText } from 'lucide-react';
import { api } from '../api';
import { useAppData } from '../context/AppDataContext';
import {
  exportConsolidatedExcel,
  exportConsolidatedPdf,
  exportIndividualReportPdf,
  exportTraceabilityExcel,
  exportTraceabilityPdf,
} from '../utils/reportExports';

export function ReportsView() {
  const { user, programs, courses, enrollments } = useAppData();
  const canConsolidated = user?.rol_codigo !== 'POSTULANTE';

  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState<string>('');
  const [programId, setProgramId] = useState<string>('');
  const [courseId, setCourseId] = useState<string>('');
  const [riskFilter, setRiskFilter] = useState<string>('');

  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const effectiveEnrollmentId = selectedEnrollmentId || enrollments[0]?.id_inscripcion || '';

  const runExport = async (key: string, fn: () => Promise<void>, okText: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      setMessage({ type: 'ok', text: okText });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo generar el reporte.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#0F265C]">Reportes</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Descarga informes académicos y de seguimiento en PDF y Excel.
        </p>
      </div>

      {message && (
        <div
          className={`p-3.5 rounded-md border bg-white text-sm flex items-center gap-2 ${
            message.type === 'ok'
              ? 'border-[#15803D]/40 text-[#15803D]'
              : 'border-[#B91C1C]/40 text-[#B91C1C]'
          }`}
        >
          {message.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Reporte 1: Individual PDF */}
        <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[#910048]">
              <FileText className="w-5 h-5" />
              <span className="text-xs font-mono uppercase font-semibold">Reporte 01</span>
            </div>
            <h2 className="text-base font-display font-bold text-[#0F265C]">
              Reporte Individual del Postulante
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Expediente del postulante con datos personales, documentos, avance por actividad,
              nivel de riesgo, seguimientos y notificaciones.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Seleccione expediente
              </label>
              <select
                value={effectiveEnrollmentId}
                onChange={(e) => setSelectedEnrollmentId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-md"
              >
                {enrollments.length === 0 ? (
                  <option value="">Sin expedientes disponibles</option>
                ) : (
                  enrollments.map((e) => (
                    <option key={e.id_inscripcion} value={e.id_inscripcion}>
                      {e.postulante_nombre} — {e.curso_codigo} ({e.avance_ponderado_pct}%)
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={!effectiveEnrollmentId || busy !== null}
            onClick={() =>
              runExport(
                'ind-pdf',
                async () => {
                  const data = await api.getIndividualReport(effectiveEnrollmentId);
                  exportIndividualReportPdf(data);
                },
                'Reporte Individual PDF generado correctamente.'
              )
            }
            className="w-full py-2 px-4 bg-[#910048] hover:bg-[#730039] disabled:opacity-50 text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2"
          >
            <FileText className="w-4 h-4" />
            <span>{busy === 'ind-pdf' ? 'Generando PDF...' : 'Descargar PDF Individual'}</span>
          </button>
        </section>

        {/* Reporte 2: Matriz Consolidada PDF / Excel */}
        <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[#0F265C]">
              <FileSpreadsheet className="w-5 h-5" />
              <span className="text-xs font-mono uppercase font-semibold">Reporte 02</span>
            </div>
            <h2 className="text-base font-display font-bold text-[#0F265C]">
              Matriz Consolidada por Programa y Cohorte
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Resumen de indicadores y listado de postulantes con avance, plazos, nivel de riesgo,
              tutor asignado y seguimientos.
            </p>
            <div className="space-y-2">
              <select
                value={programId}
                onChange={(e) => setProgramId(e.target.value)}
                disabled={!canConsolidated}
                className="w-full px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
              >
                <option value="">Todos los programas</option>
                {programs.map((p) => (
                  <option key={p.id_programa} value={p.id_programa}>
                    {p.codigo} — {p.nombre}
                  </option>
                ))}
              </select>
              <select
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
                disabled={!canConsolidated}
                className="w-full px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
              >
                <option value="">Todos los cursos preparatorios</option>
                {courses.map((c) => (
                  <option key={c.id_curso} value={c.id_curso}>
                    {c.codigo} — {c.nombre}
                  </option>
                ))}
              </select>
              <select
                value={riskFilter}
                onChange={(e) => setRiskFilter(e.target.value)}
                disabled={!canConsolidated}
                className="w-full px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
              >
                <option value="">Todos los niveles de riesgo</option>
                <option value="Alto">Solo Riesgo Alto</option>
                <option value="Medio">Solo Riesgo Medio</option>
                <option value="Bajo">Solo Riesgo Bajo</option>
              </select>
            </div>
          </div>

          {canConsolidated ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  runExport(
                    'cons-pdf',
                    async () => {
                      const data = await api.getConsolidatedReport({
                        programId: programId || undefined,
                        courseId: courseId || undefined,
                        risk: riskFilter || undefined,
                      });
                      exportConsolidatedPdf(data);
                    },
                    'Matriz Consolidada PDF generada correctamente.'
                  )
                }
                className="py-2 px-3 bg-[#910048] hover:bg-[#730039] disabled:opacity-50 text-white text-xs font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{busy === 'cons-pdf' ? 'Generando...' : 'PDF'}</span>
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  runExport(
                    'cons-xlsx',
                    async () => {
                      const data = await api.getConsolidatedReport({
                        programId: programId || undefined,
                        courseId: courseId || undefined,
                        risk: riskFilter || undefined,
                      });
                      exportConsolidatedExcel(data);
                    },
                    'Matriz Consolidada Excel (.xlsx) generada correctamente.'
                  )
                }
                className="py-2 px-3 bg-[#0F265C] hover:bg-[#0A1B42] disabled:opacity-50 text-white text-xs font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{busy === 'cons-xlsx' ? 'Generando...' : 'Excel (.xlsx)'}</span>
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              Disponible para Tutores, Coordinadores y Administradores.
            </div>
          )}
        </section>

        {/* Reporte 3: Informe de Trazabilidad PDF / Excel */}
        <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[#15803D]">
              <FileSpreadsheet className="w-5 h-5" />
              <span className="text-xs font-mono uppercase font-semibold">Reporte 03</span>
            </div>
            <h2 className="text-base font-display font-bold text-[#0F265C]">
              Informe de Trazabilidad y Seguimiento
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Historial cronológico de eventos, registro de seguimientos tutoriales y
              notificaciones enviadas.
            </p>
            <div className="text-xs text-slate-500 bg-[#F8F9FA] border border-[#E2E8F0] rounded-md p-3">
              Aplica automáticamente los filtros de Programa y Curso seleccionados en la tarjeta
              central.
            </div>
          </div>

          {canConsolidated ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  runExport(
                    'tr-pdf',
                    async () => {
                      const data = await api.getTraceabilityReport({
                        programId: programId || undefined,
                        courseId: courseId || undefined,
                      });
                      exportTraceabilityPdf(data);
                    },
                    'Informe de Trazabilidad PDF generado correctamente.'
                  )
                }
                className="py-2 px-3 bg-[#910048] hover:bg-[#730039] disabled:opacity-50 text-white text-xs font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{busy === 'tr-pdf' ? 'Generando...' : 'PDF'}</span>
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  runExport(
                    'tr-xlsx',
                    async () => {
                      const data = await api.getTraceabilityReport({
                        programId: programId || undefined,
                        courseId: courseId || undefined,
                      });
                      exportTraceabilityExcel(data);
                    },
                    'Informe de Trazabilidad Excel (.xlsx) generado correctamente.'
                  )
                }
                className="py-2 px-3 bg-[#0F265C] hover:bg-[#0A1B42] disabled:opacity-50 text-white text-xs font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{busy === 'tr-xlsx' ? 'Generando...' : 'Excel (.xlsx)'}</span>
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              Disponible para Tutores, Coordinadores y Administradores.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
