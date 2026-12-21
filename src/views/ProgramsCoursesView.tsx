import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useAppData } from '../context/AppDataContext';

type TabKey = 'programs' | 'cohorts' | 'courses' | 'activities';

export function ProgramsCoursesView() {
  const { user, users, programs, cohorts, courses, activities, catalogs, refreshAll } = useAppData();
  const canManage = user?.rol_codigo === 'ADMIN' || user?.rol_codigo === 'COORDINADOR';

  const [tab, setTab] = useState<TabKey>('programs');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Form Programa
  const [progCode, setProgCode] = useState('');
  const [progName, setProgName] = useState('');
  const [progFaculty, setProgFaculty] = useState('');
  const [progCoord, setProgCoord] = useState('');

  // Form Convocatoria
  const [cohProg, setCohProg] = useState('');
  const [cohCode, setCohCode] = useState('');
  const [cohName, setCohName] = useState('');
  const [cohStart, setCohStart] = useState('');
  const [cohEnd, setCohEnd] = useState('');
  const [cohMinPct, setCohMinPct] = useState(80);
  const [cohReqs, setCohReqs] = useState('');

  // Form Curso
  const [crsCohort, setCrsCohort] = useState('');
  const [crsCode, setCrsCode] = useState('');
  const [crsName, setCrsName] = useState('');
  const [crsDesc, setCrsDesc] = useState('');
  const [crsDeadline, setCrsDeadline] = useState('');
  const [crsMaxDays, setCrsMaxDays] = useState(45);

  // Form Actividad
  const [actCourse, setActCourse] = useState('');
  const [actTitle, setActTitle] = useState('');
  const [actDesc, setActDesc] = useState('');
  const [actType, setActType] = useState<'Certificado PDF' | 'Proyecto'>('Certificado PDF');
  const [actWeight, setActWeight] = useState(25);
  const [actDeadline, setActDeadline] = useState('');
  const [actMandatory, setActMandatory] = useState(true);

  const coordinators = useMemo(
    () => users.filter((u) => u.activo && (u.rol_codigo === 'COORDINADOR' || u.rol_codigo === 'ADMIN')),
    [users]
  );

  const activeCourseId = selectedCourseId || courses[0]?.id_curso || '';
  const courseActivities = useMemo(
    () => activities.filter((a) => !activeCourseId || a.id_curso === activeCourseId),
    [activities, activeCourseId]
  );
  const currentWeightSum = useMemo(
    () =>
      courseActivities.reduce((sum, a) => sum + Number(a.ponderacion_pct || 0), 0),
    [courseActivities]
  );

  const handleCreateProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await api.createProgram({
        codigo: progCode,
        nombre: progName,
        facultad: progFaculty,
        id_coordinador: progCoord || undefined,
      });
      setProgCode('');
      setProgName('');
      setProgFaculty('');
      setFeedback({ type: 'ok', text: 'Programa de maestría registrado correctamente.' });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al crear programa.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await api.createCohort({
        id_programa: cohProg,
        codigo: cohCode,
        nombre: cohName,
        fecha_inicio: cohStart,
        fecha_cierre: cohEnd,
        porcentaje_minimo_aprobacion: Number(cohMinPct),
        requisitos_aprobacion: cohReqs,
      });
      setCohCode('');
      setCohName('');
      setCohReqs('');
      setFeedback({ type: 'ok', text: 'Convocatoria registrada correctamente.' });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al crear convocatoria.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await api.createCourse({
        id_convocatoria: crsCohort,
        codigo: crsCode,
        nombre: crsName,
        descripcion: crsDesc,
        fecha_limite: crsDeadline,
        plazo_maximo_dias: Number(crsMaxDays),
      });
      setCrsCode('');
      setCrsName('');
      setCrsDesc('');
      setFeedback({ type: 'ok', text: 'Curso preparatorio creado correctamente.' });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al crear curso.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const targetCourse = actCourse || activeCourseId;
      const res = await api.createActivity({
        id_curso: targetCourse,
        titulo: actTitle,
        descripcion: actDesc,
        tipo: actType,
        ponderacion_pct: Number(actWeight),
        fecha_limite: actDeadline,
        obligatoria: actMandatory,
        orden: courseActivities.length + 1,
      });
      setActTitle('');
      setActDesc('');
      setFeedback({
        type: 'ok',
        text: res.summary.advertencia_ponderacion
          ? `Actividad creada. Aviso: ${res.summary.advertencia_ponderacion}`
          : 'Actividad creada. La ponderación del curso cierra exactamente en 100%.',
      });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al crear actividad.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteActivity = async (id: string) => {
    setFeedback(null);
    try {
      await api.deleteActivity(id);
      setFeedback({ type: 'ok', text: 'Actividad eliminada.' });
      await refreshAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'No se pudo eliminar.' });
    }
  };

  const activityTypes = catalogs?.tiposActividad?.length
    ? catalogs.tiposActividad
    : (['Certificado PDF', 'Proyecto'] as const);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#0F265C]">Programas y Cursos</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Programas de maestría, convocatorias, cursos y actividades.
        </p>
      </div>

      {/* Navegación por pestañas */}
      <div className="flex flex-wrap gap-1 border-b border-[#E2E8F0]">
        {(
          [
            ['programs', `Programas (${programs.length})`],
            ['cohorts', `Convocatorias (${cohorts.length})`],
            ['courses', `Cursos Preparatorios (${courses.length})`],
            ['activities', `Actividades y Ponderaciones (${activities.length})`],
          ] as Array<[TabKey, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              setFeedback(null);
            }}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              tab === key
                ? 'border-[#910048] text-[#910048]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-md border text-sm flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-white border-[#15803D]/40 text-[#15803D]'
              : 'bg-white border-[#B91C1C]/40 text-[#B91C1C]'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: PROGRAMAS */}
      {tab === 'programs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canManage && (
            <form
              onSubmit={handleCreateProgram}
              className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5 h-fit"
            >
              <h2 className="text-sm font-display font-bold text-[#0F265C]">
                Nuevo Programa de Maestría
              </h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Código</label>
                <input
                  required
                  value={progCode}
                  onChange={(e) => setProgCode(e.target.value)}
                  placeholder="Ej. M-CIBER"
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre</label>
                <input
                  required
                  value={progName}
                  onChange={(e) => setProgName(e.target.value)}
                  placeholder="Maestría en Ciberseguridad"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Facultad</label>
                <input
                  required
                  value={progFaculty}
                  onChange={(e) => setProgFaculty(e.target.value)}
                  placeholder="Facultad de Ciencias Técnicas"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                />
              </div>
              {coordinators.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Coordinador responsable
                  </label>
                  <select
                    value={progCoord}
                    onChange={(e) => setProgCoord(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
                  >
                    <option value="">Usuario actual</option>
                    {coordinators.map((c) => (
                      <option key={c.id_usuario} value={c.id_usuario}>
                        {c.nombre_completo} ({c.rol_nombre})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 px-4 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Guardar programa</span>
              </button>
            </form>
          )}

          <div
            className={`${
              canManage ? 'lg:col-span-2' : 'lg:col-span-3'
            } bg-white border border-[#E2E8F0] rounded-lg overflow-hidden`}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-4">Código</th>
                    <th className="py-3 px-4">Programa de Maestría</th>
                    <th className="py-3 px-4">Facultad</th>
                    <th className="py-3 px-4">Coordinador</th>
                    <th className="py-3 px-4 text-right">Convocatorias</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {programs.map((p) => (
                    <tr key={p.id_programa} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0F265C]">
                        {p.codigo}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{p.nombre}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{p.facultad}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {p.coordinador_nombre || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        {p.total_convocatorias ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CONVOCATORIAS */}
      {tab === 'cohorts' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canManage && (
            <form
              onSubmit={handleCreateCohort}
              className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5 h-fit"
            >
              <h2 className="text-sm font-display font-bold text-[#0F265C]">Nueva Convocatoria</h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Programa</label>
                <select
                  required
                  value={cohProg}
                  onChange={(e) => setCohProg(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
                >
                  <option value="">Seleccione un programa...</option>
                  {programs.map((p) => (
                    <option key={p.id_programa} value={p.id_programa}>
                      {p.codigo} — {p.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Código</label>
                  <input
                    required
                    value={cohCode}
                    onChange={(e) => setCohCode(e.target.value)}
                    placeholder="2026-2"
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    % Mín. Aprobación
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    required
                    value={cohMinPct}
                    onChange={(e) => setCohMinPct(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre</label>
                <input
                  required
                  value={cohName}
                  onChange={(e) => setCohName(e.target.value)}
                  placeholder="Cohorte 2026-II"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Inicio</label>
                  <input
                    type="date"
                    required
                    value={cohStart}
                    onChange={(e) => setCohStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Cierre</label>
                  <input
                    type="date"
                    required
                    value={cohEnd}
                    onChange={(e) => setCohEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Requisitos de aprobación
                </label>
                <textarea
                  rows={2}
                  value={cohReqs}
                  onChange={(e) => setCohReqs(e.target.value)}
                  placeholder="Aprobar actividades obligatorias con mínimo 80%."
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 px-4 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Guardar convocatoria</span>
              </button>
            </form>
          )}

          <div
            className={`${
              canManage ? 'lg:col-span-2' : 'lg:col-span-3'
            } bg-white border border-[#E2E8F0] rounded-lg overflow-hidden`}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-4">Convocatoria</th>
                    <th className="py-3 px-4">Programa</th>
                    <th className="py-3 px-4">Vigencia</th>
                    <th className="py-3 px-4 text-right">Aprobación mín.</th>
                    <th className="py-3 px-4">Requisitos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {cohorts.map((c) => (
                    <tr key={c.id_convocatoria} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold text-[#0F265C]">
                          {c.codigo}
                        </div>
                        <div className="text-xs text-slate-600">{c.nombre}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-800">{c.programa_nombre}</td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                        {String(c.fecha_inicio).slice(0, 10)} → {String(c.fecha_cierre).slice(0, 10)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums font-semibold">
                        {Number(c.porcentaje_minimo_aprobacion)}%
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        {c.requisitos_aprobacion || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CURSOS PREPARATORIOS */}
      {tab === 'courses' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canManage && (
            <form
              onSubmit={handleCreateCourse}
              className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5 h-fit"
            >
              <h2 className="text-sm font-display font-bold text-[#0F265C]">
                Nuevo Curso Preparatorio
              </h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Convocatoria
                </label>
                <select
                  required
                  value={crsCohort}
                  onChange={(e) => setCrsCohort(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
                >
                  <option value="">Seleccione convocatoria...</option>
                  {cohorts.map((c) => (
                    <option key={c.id_convocatoria} value={c.id_convocatoria}>
                      {c.programa_codigo} · {c.codigo} ({c.nombre})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Código</label>
                <input
                  required
                  value={crsCode}
                  onChange={(e) => setCrsCode(e.target.value)}
                  placeholder="PREP-CIB-01"
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre</label>
                <input
                  required
                  value={crsName}
                  onChange={(e) => setCrsName(e.target.value)}
                  placeholder="Nivelación en Redes y Seguridad"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Fecha límite
                  </label>
                  <input
                    type="date"
                    required
                    value={crsDeadline}
                    onChange={(e) => setCrsDeadline(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Plazo máx. (días)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    required
                    value={crsMaxDays}
                    onChange={(e) => setCrsMaxDays(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Descripción
                </label>
                <textarea
                  rows={2}
                  value={crsDesc}
                  onChange={(e) => setCrsDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 px-4 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Crear curso</span>
              </button>
            </form>
          )}

          <div
            className={`${
              canManage ? 'lg:col-span-2' : 'lg:col-span-3'
            } bg-white border border-[#E2E8F0] rounded-lg overflow-hidden`}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-4">Curso</th>
                    <th className="py-3 px-4">Programa / Cohorte</th>
                    <th className="py-3 px-4">Fecha límite</th>
                    <th className="py-3 px-4 text-right">Ponderación</th>
                    <th className="py-3 px-4 text-right">Inscritos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {courses.map((c) => (
                    <tr key={c.id_curso} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold text-[#0F265C]">
                          {c.codigo}
                        </div>
                        <div className="font-medium text-slate-900">{c.nombre}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <div>{c.programa_nombre}</div>
                        <div className="font-mono">{c.convocatoria_codigo}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">
                        {String(c.fecha_limite).slice(0, 10)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono text-xs tabular-nums font-semibold ${
                          c.ponderacion_completa ? 'text-[#15803D]' : 'text-[#B45309]'
                        }`}
                      >
                        {c.suma_ponderaciones ?? 0}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {c.total_inscritos ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ACTIVIDADES Y PONDERACIONES */}
      {tab === 'activities' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="text-xs font-semibold text-slate-700">Curso preparatorio:</label>
              <select
                value={activeCourseId}
                onChange={(e) => {
                  setSelectedCourseId(e.target.value);
                  setActCourse(e.target.value);
                }}
                className="px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-md"
              >
                {courses.map((c) => (
                  <option key={c.id_curso} value={c.id_curso}>
                    {c.codigo} — {c.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs font-mono tabular-nums">
              Suma de ponderaciones:{' '}
              <span
                className={`font-bold ${
                  Math.abs(currentWeightSum - 100) < 0.01 ? 'text-[#15803D]' : 'text-[#B45309]'
                }`}
              >
                {currentWeightSum}% / 100%
              </span>
            </div>
          </div>

          {activeCourseId && Math.abs(currentWeightSum - 100) >= 0.01 && (
            <div className="p-3.5 rounded-md border border-[#B45309]/40 bg-amber-50/70 text-xs text-[#B45309] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                La suma actual de ponderaciones es {currentWeightSum}%. Complete exactamente el 100%
                para garantizar el cálculo estandarizado de avance.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {canManage && (
              <form
                onSubmit={handleCreateActivity}
                className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5 h-fit"
              >
                <h2 className="text-sm font-display font-bold text-[#0F265C]">
                  Agregar Actividad / Proyecto
                </h2>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Título</label>
                  <input
                    required
                    value={actTitle}
                    onChange={(e) => setActTitle(e.target.value)}
                    placeholder="Certificado de Nivelación"
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo</label>
                    <select
                      value={actType}
                      onChange={(e) =>
                        setActType(e.target.value as 'Certificado PDF' | 'Proyecto')
                      }
                      className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
                    >
                      {activityTypes.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ponderación (%)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={0.5}
                      required
                      value={actWeight}
                      onChange={(e) => setActWeight(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Fecha límite
                  </label>
                  <input
                    type="date"
                    required
                    value={actDeadline}
                    onChange={(e) => setActDeadline(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Descripción / Entregable esperado
                  </label>
                  <textarea
                    rows={2}
                    value={actDesc}
                    onChange={(e) => setActDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={actMandatory}
                    onChange={(e) => setActMandatory(e.target.checked)}
                  />
                  <span>Actividad obligatoria para aprobación</span>
                </label>
                <button
                  type="submit"
                  disabled={saving || !activeCourseId}
                  className="w-full py-2 px-4 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Agregar actividad</span>
                </button>
              </form>
            )}

            <div
              className={`${
                canManage ? 'lg:col-span-2' : 'lg:col-span-3'
              } bg-white border border-[#E2E8F0] rounded-lg overflow-hidden`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      <th className="py-3 px-4">#</th>
                      <th className="py-3 px-4">Actividad</th>
                      <th className="py-3 px-4">Tipo</th>
                      <th className="py-3 px-4">Fecha límite</th>
                      <th className="py-3 px-4 text-right">Peso</th>
                      {canManage && <th className="py-3 px-4 text-right">Acción</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] text-sm">
                    {courseActivities.map((a) => (
                      <tr key={a.id_actividad} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-xs text-slate-500">{a.orden}</td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{a.titulo}</div>
                          {a.descripcion && (
                            <div className="text-xs text-slate-500 mt-0.5">{a.descripcion}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">{a.tipo}</td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums">
                          {String(a.fecha_limite).slice(0, 10)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums font-semibold text-[#0F265C]">
                          {Number(a.ponderacion_pct)}%
                        </td>
                        {canManage && (
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteActivity(a.id_actividad)}
                              className="text-slate-400 hover:text-[#B91C1C] p-1"
                              title="Eliminar actividad"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
