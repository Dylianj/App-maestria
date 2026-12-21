import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Save, Sliders, UserPlus, Users } from 'lucide-react';
import { api } from '../api';
import { useAppData } from '../context/AppDataContext';
import type { RiskConfig, UserAccount } from '../types';

const ALL_ALERT_DAYS = [15, 10, 5, 3, 1];

export function AdminSettingsView() {
  const { users, catalogs, riskConfig, refreshAll } = useAppData();

  const [tab, setTab] = useState<'users' | 'risk'>('users');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  // Roles dinámicos cargados desde GET /api/catalogs (nunca hardcoded)
  const roles = catalogs?.roles || [];
  const campuses = catalogs?.sedes?.length
    ? catalogs.sedes
    : ['Quito', 'Guayaquil', 'Loja', 'En línea'];

  // Form Nuevo Usuario
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRoleId, setNewRoleId] = useState<number>(0);
  const [newCampus, setNewCampus] = useState('Quito');

  // Reset de contraseña rápido por fila
  const [resetPwdMap, setResetPwdMap] = useState<Record<string, string>>({});

  // Form config_riesgo
  const [cfg, setCfg] = useState<RiskConfig>({
    plazo_maximo_dias: 45,
    dias_inactividad_riesgo_alto: 7,
    seguimientos_sin_respuesta_alto: 2,
    avance_minimo_riesgo_medio: 60,
    dias_proximidad_riesgo_medio: 10,
    dias_proximidad_riesgo_alto: 5,
    porcentaje_aprobacion_default: 80,
    dias_alertas_vencimiento: [15, 10, 5, 3, 1],
  });

  useEffect(() => {
    if (roles.length > 0 && newRoleId === 0) {
      setNewRoleId(roles[0].id_rol);
    }
  }, [roles, newRoleId]);

  useEffect(() => {
    if (riskConfig) {
      setCfg({
        plazo_maximo_dias: Number(riskConfig.plazo_maximo_dias),
        dias_inactividad_riesgo_alto: Number(riskConfig.dias_inactividad_riesgo_alto),
        seguimientos_sin_respuesta_alto: Number(riskConfig.seguimientos_sin_respuesta_alto),
        avance_minimo_riesgo_medio: Number(riskConfig.avance_minimo_riesgo_medio),
        dias_proximidad_riesgo_medio: Number(riskConfig.dias_proximidad_riesgo_medio),
        dias_proximidad_riesgo_alto: Number(riskConfig.dias_proximidad_riesgo_alto),
        porcentaje_aprobacion_default: Number(riskConfig.porcentaje_aprobacion_default),
        dias_alertas_vencimiento: (riskConfig.dias_alertas_vencimiento || [15, 10, 5, 3, 1]).map(
          Number
        ),
      });
    }
  }, [riskConfig]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await api.createUser({
        nombre_completo: newName,
        correo: newEmail,
        password: newPassword,
        id_rol: newRoleId,
        sede: newCampus,
      });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'Usuario registrado correctamente.' });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo crear el usuario.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateUser = async (
    target: UserAccount,
    changes: { id_rol?: number; activo?: boolean; password?: string }
  ) => {
    setFeedback(null);
    try {
      await api.updateUser(target.id_usuario, changes);
      if (changes.password) {
        setResetPwdMap((prev) => ({ ...prev, [target.id_usuario]: '' }));
      }
      setFeedback({
        type: 'ok',
        text: `Cuenta ${target.correo} actualizada correctamente.`,
      });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo actualizar la cuenta.',
      });
    }
  };

  const toggleAlertDay = (day: number) => {
    setCfg((prev) => {
      const exists = prev.dias_alertas_vencimiento.includes(day);
      const next = exists
        ? prev.dias_alertas_vencimiento.filter((d) => d !== day)
        : [...prev.dias_alertas_vencimiento, day].sort((a, b) => b - a);
      return { ...prev, dias_alertas_vencimiento: next };
    });
  };

  const handleSaveRiskConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await api.updateRiskConfig(cfg);
      setFeedback({
        type: 'ok',
        text: 'Criterios de riesgo y alertas guardados correctamente.',
      });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudieron guardar los criterios de riesgo.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#0F265C]">Administración</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Gestión de cuentas, roles y criterios de riesgo.
        </p>
      </div>

      <div className="flex gap-1 border-b border-[#E2E8F0]">
        <button
          type="button"
          onClick={() => {
            setTab('users');
            setFeedback(null);
          }}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 inline-flex items-center gap-1.5 ${
            tab === 'users'
              ? 'border-[#910048] text-[#910048]'
              : 'border-transparent text-slate-600'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Usuarios y Roles ({users.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('risk');
            setFeedback(null);
          }}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 inline-flex items-center gap-1.5 ${
            tab === 'risk'
              ? 'border-[#910048] text-[#910048]'
              : 'border-transparent text-slate-600'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Criterios de riesgo</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-md border bg-white text-sm flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'border-[#15803D]/40 text-[#15803D]'
              : 'border-[#B91C1C]/40 text-[#B91C1C]'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {tab === 'users' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateUser}
            className="xl:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5 h-fit"
          >
            <h2 className="text-sm font-display font-bold text-[#0F265C] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#910048]" />
              <span>Crear Nuevo Usuario</span>
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nombre completo
              </label>
              <input
                required
                minLength={3}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Correo institucional
              </label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Rol
                </label>
                <select
                  required
                  value={newRoleId}
                  onChange={(e) => setNewRoleId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
                >
                  {roles.map((r) => (
                    <option key={r.id_rol} value={r.id_rol}>
                      {r.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sede</label>
                <select
                  value={newCampus}
                  onChange={(e) => setNewCampus(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
                >
                  {campuses.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Contraseña inicial (mín. 8 caracteres, letras y números)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>

            <button
              type="submit"
              disabled={saving || roles.length === 0}
              className="w-full py-2 px-4 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md"
            >
              {saving ? 'Creando...' : 'Crear usuario'}
            </button>
          </form>

          <div className="xl:col-span-8 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-4">Usuario</th>
                    <th className="py-3 px-4">Rol</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4">Asignar / Reiniciar clave</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-xs">
                  {users.map((u) => (
                    <tr key={u.id_usuario} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{u.nombre_completo}</div>
                        <div className="text-slate-500">
                          {u.correo} · {u.sede}
                        </div>
                        {u.sin_contrasena_inicial && (
                          <div className="text-[#B45309] font-semibold mt-0.5">
                            Sin contraseña inicial asignada
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.id_rol}
                          onChange={(e) =>
                            handleUpdateUser(u, { id_rol: Number(e.target.value) })
                          }
                          className="px-2 py-1 text-xs bg-white border border-[#E2E8F0] rounded"
                        >
                          {roles.map((r) => (
                            <option key={r.id_rol} value={r.id_rol}>
                              {r.nombre}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => handleUpdateUser(u, { activo: !u.activo })}
                          className={`font-semibold ${
                            u.activo ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {u.activo ? 'Activo' : 'Inactivo'}
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="password"
                            placeholder="Nueva clave..."
                            value={resetPwdMap[u.id_usuario] || ''}
                            onChange={(e) =>
                              setResetPwdMap((prev) => ({
                                ...prev,
                                [u.id_usuario]: e.target.value,
                              }))
                            }
                            className="w-32 px-2 py-1 text-xs border border-[#E2E8F0] rounded"
                          />
                          <button
                            type="button"
                            disabled={!resetPwdMap[u.id_usuario]}
                            onClick={() =>
                              handleUpdateUser(u, { password: resetPwdMap[u.id_usuario] })
                            }
                            className="px-2 py-1 text-xs font-semibold text-[#0F265C] border border-[#E2E8F0] hover:bg-slate-50 disabled:opacity-40 rounded inline-flex items-center gap-1"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>Aplicar</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleSaveRiskConfig}
          className="bg-white border border-[#E2E8F0] rounded-lg p-6 max-w-3xl space-y-5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Plazo máximo estándar (días)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={cfg.plazo_maximo_dias}
                onChange={(e) => setCfg({ ...cfg, plazo_maximo_dias: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                % Mínimo de aprobación por defecto
              </label>
              <input
                type="number"
                min={50}
                max={100}
                value={cfg.porcentaje_aprobacion_default}
                onChange={(e) =>
                  setCfg({ ...cfg, porcentaje_aprobacion_default: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Días de inactividad para Riesgo Alto
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={cfg.dias_inactividad_riesgo_alto}
                onChange={(e) =>
                  setCfg({ ...cfg, dias_inactividad_riesgo_alto: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Seguimientos consecutivos sin respuesta (Riesgo Alto)
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={cfg.seguimientos_sin_respuesta_alto}
                onChange={(e) =>
                  setCfg({ ...cfg, seguimientos_sin_respuesta_alto: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                % Avance mínimo para evitar Riesgo Medio
              </label>
              <input
                type="number"
                min={10}
                max={95}
                value={cfg.avance_minimo_riesgo_medio}
                onChange={(e) =>
                  setCfg({ ...cfg, avance_minimo_riesgo_medio: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Proximidad Medio (d)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={cfg.dias_proximidad_riesgo_medio}
                  onChange={(e) =>
                    setCfg({ ...cfg, dias_proximidad_riesgo_medio: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Proximidad Alto (d)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={cfg.dias_proximidad_riesgo_alto}
                  onChange={(e) =>
                    setCfg({ ...cfg, dias_proximidad_riesgo_alto: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0]">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Días de anticipación para alertas automáticas de vencimiento
            </div>
            <div className="flex flex-wrap gap-4">
              {ALL_ALERT_DAYS.map((day) => (
                <label
                  key={day}
                  className="inline-flex items-center gap-2 text-sm font-mono text-slate-700"
                >
                  <input
                    type="checkbox"
                    checked={cfg.dias_alertas_vencimiento.includes(day)}
                    onChange={() => toggleAlertDay(day)}
                  />
                  <span>{day} días</span>
                </label>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Guardando...' : 'Guardar parámetros de riesgo'}</span>
          </button>
        </form>
      )}
    </div>
  );
}
