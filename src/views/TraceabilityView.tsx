import React, { useEffect, useState } from 'react';
import { History, RefreshCw, Shield } from 'lucide-react';
import { api } from '../api';
import { useAppData } from '../context/AppDataContext';
import type { AuditLogRow, TimelineEvent } from '../types';

export function TraceabilityView() {
  const { user, enrollments } = useAppData();
  const canViewAudit = user?.rol_codigo === 'ADMIN' || user?.rol_codigo === 'COORDINADOR';

  const [tab, setTab] = useState<'timeline' | 'audit'>('timeline');
  const [enrollmentId, setEnrollmentId] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [tRes, aRes] = await Promise.all([
        api.getTraceability({ enrollmentId: enrollmentId || undefined, limit: 200 }),
        canViewAudit ? api.listAuditLogs({ limit: 150 }) : Promise.resolve({ logs: [] }),
      ]);
      setTimeline(tRes.timeline);
      setAuditLogs(aRes.logs);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [enrollmentId, canViewAudit]);

  const filteredTimeline = timeline.filter(
    (ev) => !categoryFilter || ev.categoria === categoryFilter
  );

  const categoryColor = (cat: TimelineEvent['categoria']) => {
    switch (cat) {
      case 'SEGUIMIENTO':
        return 'text-[#910048]';
      case 'REVISION':
        return 'text-[#15803D]';
      case 'NOTIFICACION':
        return 'text-[#B45309]';
      case 'AUDITORIA':
        return 'text-slate-600';
      default:
        return 'text-[#0F265C]';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F265C]">
            Registro de actividad
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Historial cronológico de inscripciones, entregas, revisiones y seguimientos.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="px-3 py-2 text-sm font-medium bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 w-fit"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualizar</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0]">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setTab('timeline')}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 inline-flex items-center gap-1.5 ${
              tab === 'timeline'
                ? 'border-[#910048] text-[#910048]'
                : 'border-transparent text-slate-600'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Actividad ({filteredTimeline.length})</span>
          </button>
          {canViewAudit && (
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 inline-flex items-center gap-1.5 ${
                tab === 'audit'
                  ? 'border-[#910048] text-[#910048]'
                  : 'border-transparent text-slate-600'
              }`}
            >
              <Shield className="w-4 h-4" />
              <span>Auditoría ({auditLogs.length})</span>
            </button>
          )}
        </div>

        {tab === 'timeline' && (
          <div className="flex flex-wrap items-center gap-2 pb-2">
            <select
              value={enrollmentId}
              onChange={(e) => setEnrollmentId(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            >
              <option value="">Todos los expedientes visibles</option>
              {enrollments.map((e) => (
                <option key={e.id_inscripcion} value={e.id_inscripcion}>
                  {e.postulante_nombre} — {e.curso_codigo}
                </option>
              ))}
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
            >
              <option value="">Todas las categorías</option>
              <option value="INSCRIPCION">Inscripciones</option>
              <option value="EVIDENCIA">Cargas de evidencia</option>
              <option value="REVISION">Revisiones académicas</option>
              <option value="SEGUIMIENTO">Seguimientos tutoriales</option>
              <option value="NOTIFICACION">Notificaciones</option>
              <option value="AUDITORIA">Auditoría</option>
            </select>
          </div>
        )}
      </div>

      {tab === 'timeline' ? (
        <div className="bg-white border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
          {filteredTimeline.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No hay eventos registrados para los filtros seleccionados.
            </div>
          ) : (
            filteredTimeline.map((ev) => (
              <div
                key={ev.id}
                className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`font-mono font-bold ${categoryColor(ev.categoria)}`}>
                      {ev.categoria}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-medium text-slate-800">{ev.actor}</span>
                    <span className="text-slate-500">({ev.rol_actor})</span>
                    {ev.postulante_nombre && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span className="text-[#0F265C] font-medium">{ev.postulante_nombre}</span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">{ev.titulo}</div>
                  <p className="text-xs text-slate-600 leading-relaxed">{ev.detalle}</p>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  {new Date(ev.fecha_hora).toLocaleString('es-EC')}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  <th className="py-3 px-4">Fecha / Hora</th>
                  <th className="py-3 px-4">Actor (Rol)</th>
                  <th className="py-3 px-4">Acción</th>
                  <th className="py-3 px-4">Entidad</th>
                  <th className="py-3 px-4">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {auditLogs.map((log) => (
                  <tr key={log.id_auditoria} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(log.fecha_hora).toLocaleString('es-EC')}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-800">{log.nombre_actor}</div>
                      <div className="text-[11px] text-slate-500">{log.rol_actor}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#910048]">
                      {log.accion}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{log.entidad}</td>
                    <td className="py-2.5 px-4 text-slate-700 max-w-md">{log.detalle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
