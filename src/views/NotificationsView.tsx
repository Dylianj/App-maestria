import React, { useState } from 'react';
import { Bell, Check, CheckCircle2, Mail, Play, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { useAppData } from '../context/AppDataContext';

export function NotificationsView() {
  const { user, notifications, unreadCount, refreshNotifications } = useAppData();
  const canRunSweep = user?.rol_codigo === 'ADMIN' || user?.rol_codigo === 'COORDINADOR';

  const [eventFilter, setEventFilter] = useState<string>('');
  const [runningSweep, setRunningSweep] = useState<boolean>(false);
  const [sweepReport, setSweepReport] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = notifications.filter((n) => !eventFilter || n.tipo_evento === eventFilter);

  const handleMarkRead = async (id: string) => {
    try {
      await api.markNotificationRead(id);
      await refreshNotifications();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la notificación.');
    }
  };

  const handleRunDeadlineCheck = async () => {
    setRunningSweep(true);
    setError(null);
    setSweepReport(null);
    try {
      const res = await api.runDeadlineCheck();
      setSweepReport(
        `Alertas actualizadas: ${res.alertsCreated} nuevas notificaciones generadas sobre ${res.evaluatedEnrollments} expedientes activos.`
      );
      await refreshNotifications();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudieron actualizar las alertas de vencimiento.'
      );
    } finally {
      setRunningSweep(false);
    }
  };

  const formatDeliveryStatus = (status: string) => {
    if (status === 'Enviado') return 'Enviado';
    if (status === 'Fallido') return 'Error';
    return 'Pendiente';
  };

  const sesStatusColor = (status: string) => {
    if (status === 'Enviado') return 'text-[#15803D] font-semibold';
    if (status === 'Fallido') return 'text-[#B91C1C] font-semibold';
    return 'text-[#B45309] font-medium';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F265C]">Notificaciones</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Bandeja de avisos y alertas de vencimiento.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canRunSweep && (
            <button
              type="button"
              disabled={runningSweep}
              onClick={handleRunDeadlineCheck}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#910048] hover:bg-[#730039] disabled:opacity-50 rounded-md inline-flex items-center gap-2"
            >
              <Play className="w-4 h-4" />
              <span>
                {runningSweep ? 'Actualizando...' : 'Actualizar alertas de vencimiento'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => refreshNotifications()}
            className="px-3 py-2 text-sm font-medium bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {sweepReport && (
        <div className="p-4 bg-white border border-[#15803D]/40 rounded-lg text-sm text-[#15803D] flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{sweepReport}</span>
        </div>
      )}

      {error && (
        <div className="p-4 bg-white border border-[#B91C1C]/40 rounded-lg text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F8F9FA]">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F265C]">
            <Bell className="w-4 h-4 text-[#910048]" />
            <span>
              Total registros: <span className="font-mono">{filtered.length}</span> · Sin leer:{' '}
              <span className="font-mono text-[#910048]">{unreadCount}</span>
            </span>
          </div>
          <select
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
          >
            <option value="">Todos los eventos</option>
            <option value="ALERTA_VENCIMIENTO">Alertas de vencimiento</option>
            <option value="REGISTRO">Registro</option>
            <option value="INSCRIPCION">Inscripción</option>
            <option value="CARGA_DOCUMENTO">Carga de documentos / evidencias</option>
            <option value="EVIDENCIA_APROBADA">Evidencia aprobada</option>
            <option value="EVIDENCIA_RECHAZADA">Evidencia rechazada</option>
            <option value="SEGUIMIENTO_REGISTRADO">Seguimiento registrado</option>
          </select>
        </div>

        <div className="divide-y divide-[#E2E8F0]">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No existen notificaciones registradas en esta vista.
            </div>
          ) : (
            filtered.map((n) => {
              const isOwnUnread = !n.leida && n.id_destinatario === user?.id_usuario;
              return (
                <div
                  key={n.id_notificacion}
                  className={`p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                    isOwnUnread ? 'bg-[#0F265C]/[0.03]' : ''
                  }`}
                >
                  <div className="space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#910048]">
                        {n.tipo_evento}
                      </span>
                      {n.dias_anticipacion > 0 && (
                        <span className="font-mono text-[#B45309] font-semibold">
                          ({n.dias_anticipacion} d)
                        </span>
                      )}
                      <span className="text-slate-400">·</span>
                      <span className="inline-flex items-center gap-1 text-slate-600">
                        <Mail className="w-3 h-3" />
                        <span>{n.destinatario_correo || n.destinatario_nombre}</span>
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className={sesStatusColor(n.estado_envio_ses)}>
                        Correo: {formatDeliveryStatus(n.estado_envio_ses)}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-[#0F265C]">{n.asunto}</h3>
                    <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
                      {n.cuerpo}
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0">
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {new Date(n.enviado_en).toLocaleString('es-EC')}
                    </span>
                    {isOwnUnread ? (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(n.id_notificacion)}
                        className="px-2.5 py-1 text-xs font-semibold text-[#0F265C] border border-[#E2E8F0] hover:bg-slate-50 rounded inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Marcar leída</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {n.leida ? 'Leída' : 'Registrada'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
