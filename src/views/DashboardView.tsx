import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw } from 'lucide-react';
import { api } from '../api';
import { useAppData } from '../context/AppDataContext';
import { RiskIndicator } from '../components/UideBrand';
import type { DashboardPayload } from '../types';

export function DashboardView({
  onSelectEnrollment,
}: {
  onSelectEnrollment?: (enrollmentId: string) => void;
}) {
  const { programs } = useAppData();
  const [programId, setProgramId] = useState<string>('');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async (selectedProgramId: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDashboard({
        programId: selectedProgramId || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el panel de indicadores.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard(programId);
  }, [programId]);

  const kpis = data?.kpis;
  const charts = data?.charts;

  const kpiCards = kpis
    ? [
        { label: 'Total Postulantes', value: String(kpis.totalPostulantes), accent: 'text-[#0F265C]' },
        { label: 'Cursos Activos', value: String(kpis.cursosActivos), accent: 'text-[#0F265C]' },
        { label: 'Postulantes Aprobados', value: String(kpis.postulantesAprobados), accent: 'text-[#15803D]' },
        { label: 'Postulantes en Riesgo', value: String(kpis.postulantesEnRiesgo), accent: 'text-[#B91C1C]' },
        { label: '% Cumplimiento Global', value: `${kpis.porcentajeCumplimiento}%`, accent: 'text-[#910048]' },
        { label: 'Actividades Pendientes', value: String(kpis.actividadesPendientes), accent: 'text-[#B45309]' },
        { label: 'Seguimientos Realizados', value: String(kpis.seguimientosRealizados), accent: 'text-[#0F265C]' },
        { label: 'Seguimientos Sin Respuesta', value: String(kpis.seguimientosSinRespuesta), accent: 'text-[#B91C1C]' },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Encabezado y filtro por programa */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F265C]">Indicadores</h1>
          <p className="text-sm text-slate-600 mt-0.5">Resumen académico y de seguimiento.</p>
        </div>
        <div className="flex items-center gap-2.5">
          <select
            value={programId}
            onChange={(e) => setProgramId(e.target.value)}
            aria-label="Filtrar indicadores por programa de maestría"
            className="px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md text-slate-700 focus:border-[#910048] focus:outline-none"
          >
            <option value="">Todos los programas</option>
            {programs.map((p) => (
              <option key={p.id_programa} value={p.id_programa}>
                {p.codigo} — {p.nombre}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => loadDashboard(programId)}
            disabled={loading}
            className="px-3 py-2 text-sm font-medium bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-md text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-white border border-[#B91C1C]/40 rounded-lg p-4 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* 8 KPIs exactos en enteros */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-4" aria-label="Indicadores clave">
        {loading && !kpis
          ? Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="bg-white border border-[#E2E8F0] rounded-lg p-4 animate-pulse h-24"
              />
            ))
          : kpiCards.map((card) => (
              <div key={card.label} className="bg-white border border-[#E2E8F0] rounded-lg p-4">
                <div className="text-xs font-medium text-slate-500">{card.label}</div>
                <div
                  className={`mt-2 text-2xl font-mono font-bold tabular-nums ${card.accent}`}
                >
                  {card.value}
                </div>
              </div>
            ))}
      </section>

      {/* 6 Visualizaciones Recharts con allowDecimals={false} */}
      {charts && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5" aria-label="Gráficas analíticas">
          {/* Gráfica 1: Distribución por programa */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h2 className="text-sm font-display font-bold text-[#0F265C] mb-4">
              Distribución por programa
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.distribucionPorPrograma}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="codigo" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="total" name="Inscritos" fill="#0F265C" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="aprobados" name="Aprobados" fill="#15803D" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="enRiesgo" name="Riesgo Alto" fill="#B91C1C" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Gráfica 2: Estado de avance */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h2 className="text-sm font-display font-bold text-[#0F265C] mb-4">
              Estado de avance
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.estadoDeAvance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="rango" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="cantidad" name="Postulantes" fill="#910048" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Gráfica 3: Nivel de riesgo */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h2 className="text-sm font-display font-bold text-[#0F265C] mb-4">
              Nivel de riesgo
            </h2>
            <div className="h-64 flex items-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={charts.clasificacionPorRiesgo}
                    dataKey="cantidad"
                    nameKey="nivel"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={86}
                    paddingAngle={3}
                  >
                    {charts.clasificacionPorRiesgo.map((entry) => (
                      <Cell key={entry.nivel} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Gráfica 4: Actividades pendientes vs completadas */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h2 className="text-sm font-display font-bold text-[#0F265C] mb-4">
              Actividades completadas y pendientes
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.actividadesPendientesVsCompletadas}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="codigo" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="completadas" name="Completadas" fill="#15803D" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="pendientes" name="Pendientes" fill="#B45309" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Gráfica 5: Cumplimiento de fechas */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h2 className="text-sm font-display font-bold text-[#0F265C] mb-4">
              Cumplimiento de plazos
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.cumplimientoDeFechas}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="estadoPlazo" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="cantidad" name="Expedientes" radius={[3, 3, 0, 0]}>
                    {charts.cumplimientoDeFechas.map((entry) => (
                      <Cell key={entry.estadoPlazo} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Gráfica 6: Seguimientos por tutor */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h2 className="text-sm font-display font-bold text-[#0F265C] mb-4">
              Seguimientos por tutor
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.seguimientosPorTutor}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="tutor" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="total" name="Total" fill="#0F265C" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="efectivos" name="Contactado efectivo" fill="#15803D" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="sinRespuesta" name="Sin respuesta" fill="#B91C1C" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>
      )}

      {/* Tabla de atención prioritaria (Riesgo Alto / Medio) */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <h2 className="text-sm font-display font-bold text-[#0F265C]">
            Postulantes con atención prioritaria
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {data?.priorityAlerts.length ?? 0} expedientes
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                <th className="py-3 px-4">Postulante</th>
                <th className="py-3 px-4">Programa / Curso</th>
                <th className="py-3 px-4">Tutor</th>
                <th className="py-3 px-4 text-right">Avance</th>
                <th className="py-3 px-4 text-right">Días rest.</th>
                <th className="py-3 px-4">Semáforo</th>
                <th className="py-3 px-4">Motivo principal</th>
                {onSelectEnrollment && <th className="py-3 px-4 text-right">Acción</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-sm">
              {!data || data.priorityAlerts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500 text-xs">
                    No existen postulantes en riesgo alto o medio con los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                data.priorityAlerts.map((item) => (
                  <tr key={item.id_inscripcion} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{item.postulante_nombre}</div>
                      <div className="text-xs text-slate-500">{item.postulante_correo}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-semibold text-[#0F265C]">{item.programa_nombre}</div>
                      <div className="text-xs text-slate-600">{item.curso_nombre}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{item.tutor_nombre}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-800">
                      {item.avance_ponderado_pct}%
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        item.dias_restantes < 0
                          ? 'text-[#B91C1C]'
                          : item.dias_restantes <= 5
                          ? 'text-[#B45309]'
                          : 'text-slate-700'
                      }`}
                    >
                      {item.dias_restantes} d
                    </td>
                    <td className="py-3 px-4">
                      <RiskIndicator level={item.riesgo_nivel} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                      {item.riesgo_motivos[0] || 'Monitoreo preventivo'}
                    </td>
                    {onSelectEnrollment && (
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectEnrollment(item.id_inscripcion)}
                          className="text-xs font-semibold text-[#910048] hover:text-[#730039]"
                        >
                          Gestionar
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
