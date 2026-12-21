import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { api, API_BASE_URL } from '../api';
import { useAppData } from '../context/AppDataContext';
import { UideBrandMark } from './UideBrand';

type AuthMode = 'login' | 'register' | 'bootstrap';

export function LoginScreen() {
  const { setAuthenticatedUser, catalogs } = useAppData();

  const [mode, setMode] = useState<AuthMode>('login');
  const [checkingBootstrap, setCheckingBootstrap] = useState<boolean>(true);
  const [bootstrapRequired, setBootstrapRequired] = useState<boolean>(false);
  const [pendingAdminEmail, setPendingAdminEmail] = useState<string>('admin@uide.edu.ec');

  const [correo, setCorreo] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [nombreCompleto, setNombreCompleto] = useState<string>('');
  const [sede, setSede] = useState<string>('Quito');
  const [documentoIdentidad, setDocumentoIdentidad] = useState<string>('');
  const [telefono, setTelefono] = useState<string>('');
  const [tituloPregrado, setTituloPregrado] = useState<string>('');

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const campusOptions = catalogs?.sedes?.length
    ? catalogs.sedes
    : ['Quito', 'Guayaquil', 'Loja', 'En línea'];

  useEffect(() => {
    let active = true;
    async function checkStatus() {
      if (!API_BASE_URL) {
        if (active) setCheckingBootstrap(false);
        return;
      }
      try {
        const res = await api.getBootstrapStatus();
        if (!active) return;
        setBootstrapRequired(res.bootstrapRequired);
        if (res.pendingAdminEmail) {
          setPendingAdminEmail(res.pendingAdminEmail);
        }
        if (res.bootstrapRequired) {
          setMode('bootstrap');
          setCorreo(res.pendingAdminEmail || 'admin@uide.edu.ec');
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudo conectar con el servicio. Intenta nuevamente.'
          );
        }
      } finally {
        if (active) setCheckingBootstrap(false);
      }
    }
    checkStatus();
    return () => {
      active = false;
    };
  }, []);

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (password.length < 8) {
      setError('La contraseña del administrador debe tener al menos 8 caracteres (letras y números).');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas ingresadas no coinciden.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.bootstrapAdmin({
        correo: pendingAdminEmail,
        password,
      });
      setAuthenticatedUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo inicializar la cuenta administradora.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const res = await api.login(correo, password);
      setAuthenticatedUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credenciales inválidas.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.register({
        correo,
        nombre_completo: nombreCompleto,
        password,
        sede,
        documento_identidad: documentoIdentidad || undefined,
        telefono,
        ciudad: sede,
        titulo_pregrado: tituloPregrado,
      });
      setAuthenticatedUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar el registro.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
      <div className="h-1.5 w-full bg-[#0F265C]" />
      <main className="flex-1 flex flex-col items-center justify-center p-6">
        <div className="mb-6">
          <UideBrandMark variant="positive" />
        </div>
        <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-lg p-7">
          {!API_BASE_URL && (
            <div className="mb-5 p-3.5 rounded-md border border-[#B45309]/40 bg-amber-50/70 text-xs text-[#B45309] flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Servicio no disponible</div>
                <p className="mt-1 leading-relaxed">
                  No se pudo establecer conexión con el portal. Contacta al equipo de soporte de
                  Posgrados.
                </p>
              </div>
            </div>
          )}

          {checkingBootstrap ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Cargando portal...
            </div>
          ) : mode === 'bootstrap' && bootstrapRequired ? (
            <form onSubmit={handleBootstrapSubmit} className="space-y-4">
              <div className="flex items-center gap-2 text-[#910048]">
                <KeyRound className="w-5 h-5" />
                <span className="text-xs font-semibold uppercase tracking-wider">
                  Configuración inicial
                </span>
              </div>
              <h2 className="text-xl font-display font-bold text-[#0F265C]">
                Configurar contraseña de administrador
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Define la contraseña inicial para activar la cuenta administradora del portal.
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Cuenta administradora
                </label>
                <input
                  type="email"
                  value={pendingAdminEmail}
                  readOnly
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-[#E2E8F0] rounded-md text-slate-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nueva contraseña (mínimo 8 caracteres, letras y números)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                  placeholder="••••••••"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirmar contraseña
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                  placeholder="••••••••"
                />
              </div>

              {error && (
                <div className="p-3 rounded-md border border-[#B91C1C]/30 bg-red-50 text-xs text-[#B91C1C] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !API_BASE_URL}
                className="w-full py-2.5 px-4 bg-[#910048] hover:bg-[#730039] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting ? 'Configurando administrador...' : 'Activar cuenta administradora'}
              </button>
            </form>
          ) : (
            <>
              <div className="flex border-b border-[#E2E8F0] mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 pb-2.5 text-sm font-semibold border-b-2 transition-colors ${
                    mode === 'login'
                      ? 'border-[#910048] text-[#910048]'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Iniciar sesión
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`flex-1 pb-2.5 text-sm font-semibold border-b-2 transition-colors ${
                    mode === 'register'
                      ? 'border-[#910048] text-[#910048]'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Registro Postulante
                </button>
              </div>

              {mode === 'login' ? (
                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <h2 className="text-lg font-display font-bold text-[#0F265C]">
                      Iniciar sesión
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Ingresa tu correo y contraseña.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Correo electrónico
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="username"
                      value={correo}
                      onChange={(e) => setCorreo(e.target.value)}
                      placeholder="usuario@uide.edu.ec"
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Contraseña
                    </label>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                    />
                  </div>

                  {error && (
                    <div className="p-3 rounded-md border border-[#B91C1C]/30 bg-red-50 text-xs text-[#B91C1C] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                  )}

                  {info && (
                    <div className="p-3 rounded-md border border-[#15803D]/30 bg-green-50 text-xs text-[#15803D] flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{info}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !API_BASE_URL}
                    className="w-full py-2.5 px-4 bg-[#910048] hover:bg-[#730039] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2"
                  >
                    <LogIn className="w-4 h-4" />
                    {submitting ? 'Ingresando...' : 'Ingresar'}
                  </button>

                  <div className="pt-3 border-t border-[#E2E8F0] flex items-center gap-2 text-[11px] text-slate-500">
                    <Lock className="w-3.5 h-3.5 text-[#0F265C] shrink-0" />
                    <span>Acceso exclusivo para comunidad UIDE y postulantes.</span>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div>
                    <h2 className="text-lg font-display font-bold text-[#0F265C]">
                      Registro de postulante
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Completa tus datos para crear tu cuenta.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nombre completo
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={nombreCompleto}
                      onChange={(e) => setNombreCompleto(e.target.value)}
                      placeholder="Ej. María Fernanda Paredes"
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Correo electrónico
                      </label>
                      <input
                        type="email"
                        required
                        value={correo}
                        onChange={(e) => setCorreo(e.target.value)}
                        placeholder="correo@ejemplo.com"
                        className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Sede</label>
                      <select
                        value={sede}
                        onChange={(e) => setSede(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md bg-white focus:border-[#910048] focus:outline-none"
                      >
                        {campusOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Cédula / Pasaporte
                      </label>
                      <input
                        type="text"
                        value={documentoIdentidad}
                        onChange={(e) => setDocumentoIdentidad(e.target.value)}
                        placeholder="1712345678"
                        className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Teléfono
                      </label>
                      <input
                        type="tel"
                        value={telefono}
                        onChange={(e) => setTelefono(e.target.value)}
                        placeholder="+593 99 000 0000"
                        className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Título de pregrado
                    </label>
                    <input
                      type="text"
                      value={tituloPregrado}
                      onChange={(e) => setTituloPregrado(e.target.value)}
                      placeholder="Ej. Ingeniería en Sistemas"
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Contraseña
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Mín. 8 caracteres"
                        className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Confirmar contraseña
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repita contraseña"
                        className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md focus:border-[#910048] focus:outline-none"
                      />
                    </div>
                  </div>

                  {error && (
                    <div className="p-3 rounded-md border border-[#B91C1C]/30 bg-red-50 text-xs text-[#B91C1C] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !API_BASE_URL}
                    className="w-full py-2.5 px-4 bg-[#910048] hover:bg-[#730039] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    {submitting ? 'Registrando cuenta...' : 'Registrarme como Postulante'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
