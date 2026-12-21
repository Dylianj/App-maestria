import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Download,
  FileUp,
  Save,
  UserCheck,
} from 'lucide-react';
import { api, fileToBase64, triggerPresignedUrlDownload } from '../api';
import { useAppData } from '../context/AppDataContext';
import {
  EnrollmentStatusText,
  EvidenceStatusText,
  RiskIndicator,
} from '../components/UideBrand';

export function ApplicantPortalView() {
  const { user, courses, enrollments, catalogs, setAuthenticatedUser, refreshAll } = useAppData();

  const [nombreCompleto, setNombreCompleto] = useState(user?.nombre_completo || '');
  const [sede, setSede] = useState(user?.sede || 'Quito');
  const [documentoIdentidad, setDocumentoIdentidad] = useState(
    user?.perfil?.documento_identidad || ''
  );
  const [telefono, setTelefono] = useState(user?.perfil?.telefono || '');
  const [ciudad, setCiudad] = useState(user?.perfil?.ciudad || 'Quito');
  const [tituloPregrado, setTituloPregrado] = useState(user?.perfil?.titulo_pregrado || '');

  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [notesByActivity, setNotesByActivity] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (user) {
      setNombreCompleto(user.nombre_completo);
      setSede(user.sede);
      setDocumentoIdentidad(user.perfil?.documento_identidad || '');
      setTelefono(user.perfil?.telefono || '');
      setCiudad(user.perfil?.ciudad || user.sede);
      setTituloPregrado(user.perfil?.titulo_pregrado || '');
    }
  }, [user]);

  const enrolledCourseIds = new Set(enrollments.map((e) => e.id_curso));
  const availableCourses = courses.filter((c) => c.activo && !enrolledCourseIds.has(c.id_curso));

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('profile');
    setMessage(null);
    try {
      const res = await api.updateOwnProfile({
        nombre_completo: nombreCompleto,
        sede,
        documento_identidad: documentoIdentidad,
        telefono,
        ciudad,
        titulo_pregrado: tituloPregrado,
      });
      setAuthenticatedUser(res.user);
      setMessage({ type: 'ok', text: 'Perfil del postulante actualizado correctamente.' });
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Error al guardar perfil.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUploadPersonalDoc = async (
    docType: 'documento_identidad' | 'titulo_pregrado' | 'hoja_vida',
    file: File | null
  ) => {
    if (!file) return;
    setBusyKey(`doc-${docType}`);
    setMessage(null);
    try {
      const encoded = await fileToBase64(file);
      await api.uploadPersonalDocument({
        document_type: docType,
        ...encoded,
      });
      const me = await api.getMe();
      setAuthenticatedUser(me.user);
      setMessage({
        type: 'ok',
        text: `Documento "${file.name}" cargado correctamente.`,
      });
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Error al subir documento.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadPersonalDoc = async (
    docType: 'documento_identidad' | 'titulo_pregrado' | 'hoja_vida'
  ) => {
    setBusyKey(`dl-${docType}`);
    setMessage(null);
    try {
      const { downloadUrl } = await api.getPersonalDocumentDownloadUrl({
        document_type: docType,
      });
      triggerPresignedUrlDownload(downloadUrl);
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo abrir el documento.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId) return;
    setBusyKey('enroll');
    setMessage(null);
    try {
      await api.createEnrollment({ id_curso: selectedCourseId });
      setSelectedCourseId('');
      setMessage({ type: 'ok', text: 'Inscripción al curso preparatorio registrada con éxito.' });
      await refreshAll();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'No se pudo inscribir.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUploadEvidence = async (
    enrollmentId: string,
    activityId: string,
    file: File | null
  ) => {
    if (!file) return;
    setBusyKey(`ev-${enrollmentId}-${activityId}`);
    setMessage(null);
    try {
      const encoded = await fileToBase64(file);
      await api.uploadEvidence({
        id_inscripcion: enrollmentId,
        id_actividad: activityId,
        scope: 'activity',
        ...encoded,
        observaciones_postulante: notesByActivity[`${enrollmentId}-${activityId}`] || '',
      });
      setMessage({
        type: 'ok',
        text: `Evidencia "${file.name}" enviada a revisión.`,
      });
      await refreshAll();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Error al cargar evidencia.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreviewEvidence = async (evidenceId: string, fileName: string) => {
    setBusyKey(`prev-${evidenceId}`);
    setMessage(null);
    try {
      const { downloadUrl } = await api.getEvidenceDownloadUrl(evidenceId);
      triggerPresignedUrlDownload(downloadUrl, fileName);
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo abrir la evidencia.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const campusOptions = catalogs?.sedes?.length
    ? catalogs.sedes
    : ['Quito', 'Guayaquil', 'Loja', 'En línea'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#0F265C]">Mi Portal</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Gestiona tu perfil, documentos personales y entregas de cursos.
        </p>
      </div>

      {message && (
        <div
          className={`p-3.5 rounded-md border text-sm flex items-center gap-2 bg-white ${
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

      {/* Perfil y Documentos Personales */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-display font-bold text-[#0F265C] flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#910048]" />
              <span>Datos del Perfil</span>
            </h2>
            <span
              className={`text-xs font-semibold ${
                user?.perfil?.perfil_completo ? 'text-[#15803D]' : 'text-[#B45309]'
              }`}
            >
              {user?.perfil?.perfil_completo ? 'Perfil completo' : 'Pendiente completar'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nombre completo
              </label>
              <input
                required
                value={nombreCompleto}
                onChange={(e) => setNombreCompleto(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Sede</label>
              <select
                value={sede}
                onChange={(e) => setSede(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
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
                value={documentoIdentidad}
                onChange={(e) => setDocumentoIdentidad(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Teléfono</label>
              <input
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ciudad</label>
              <input
                value={ciudad}
                onChange={(e) => setCiudad(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Título de pregrado
              </label>
              <input
                value={tituloPregrado}
                onChange={(e) => setTituloPregrado(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busyKey === 'profile'}
            className="px-4 py-2 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center gap-1.5"
          >
            <Save className="w-4 h-4" />
            <span>{busyKey === 'profile' ? 'Guardando...' : 'Guardar perfil'}</span>
          </button>
        </form>

        {/* Documentos personales en S3 privado */}
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-display font-bold text-[#0F265C]">
              Documentos Personales
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Formatos permitidos: PDF o imagen (máx. 5 MB).
            </p>
          </div>

          {(
            [
              ['documento_identidad', 'Documento de Identidad (Cédula / Pasaporte)', user?.perfil?.s3_key_documento_identidad],
              ['titulo_pregrado', 'Título de Pregrado / Registro SENESCYT', user?.perfil?.s3_key_titulo_pregrado],
              ['hoja_vida', 'Hoja de Vida Actualizada', user?.perfil?.s3_key_hoja_vida],
            ] as const
          ).map(([docType, label, existingKey]) => (
            <div
              key={docType}
              className="py-3 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <div className="text-sm font-medium text-slate-800">{label}</div>
                <div
                  className={`text-xs mt-0.5 ${
                    existingKey ? 'text-[#15803D] font-medium' : 'text-slate-400'
                  }`}
                >
                  {existingKey ? 'Documento cargado' : 'Pendiente de carga'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {existingKey && (
                  <button
                    type="button"
                    disabled={busyKey === `dl-${docType}`}
                    onClick={() => handleDownloadPersonalDoc(docType)}
                    className="px-2.5 py-1.5 text-xs font-semibold text-[#0F265C] border border-[#E2E8F0] hover:bg-slate-50 rounded-md inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Ver</span>
                  </button>
                )}
                <label className="px-3 py-1.5 text-xs font-semibold text-white bg-[#910048] hover:bg-[#730039] rounded-md inline-flex items-center gap-1 cursor-pointer">
                  <FileUp className="w-3.5 h-3.5" />
                  <span>{busyKey === `doc-${docType}` ? 'Subiendo...' : 'Cargar'}</span>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp"
                    className="hidden"
                    disabled={busyKey === `doc-${docType}`}
                    onChange={(e) => {
                      handleUploadPersonalDoc(docType, e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Inscripción a nuevo curso preparatorio */}
      {user?.rol_codigo === 'POSTULANTE' && availableCourses.length > 0 && (
        <form
          onSubmit={handleEnroll}
          className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col sm:flex-row sm:items-end gap-4"
        >
          <div className="flex-1">
            <label className="block text-xs font-semibold text-[#0F265C] mb-1">
              Inscribirse en un Curso Preparatorio Disponible
            </label>
            <select
              required
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
            >
              <option value="">Seleccione programa y curso preparatorio...</option>
              {availableCourses.map((c) => (
                <option key={c.id_curso} value={c.id_curso}>
                  {c.programa_nombre} — {c.nombre} (Límite: {String(c.fecha_limite).slice(0, 10)})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={busyKey === 'enroll' || !selectedCourseId}
            className="px-4 py-2 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md inline-flex items-center gap-1.5"
          >
            <BookOpen className="w-4 h-4" />
            <span>{busyKey === 'enroll' ? 'Inscribiendo...' : 'Confirmar inscripción'}</span>
          </button>
        </form>
      )}

      {/* Cursos inscritos y carga de evidencias */}
      <section className="space-y-4">
        <h2 className="text-base font-display font-bold text-[#0F265C]">
          Mis Cursos Preparatorios y Carga de Evidencias ({enrollments.length})
        </h2>

        {enrollments.length === 0 ? (
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 text-center text-sm text-slate-500">
            Aún no registra inscripciones en cursos preparatorios.
          </div>
        ) : (
          enrollments.map((enr) => (
            <div
              key={enr.id_inscripcion}
              className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden"
            >
              <div className="p-5 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {enr.programa_codigo} · {enr.convocatoria_codigo} · {enr.curso_codigo}
                  </div>
                  <h3 className="text-base font-display font-bold text-[#0F265C] mt-0.5">
                    {enr.curso_nombre}
                  </h3>
                  <div className="text-xs text-slate-600 mt-1">
                    {enr.programa_nombre} · Tutor asignado:{' '}
                    <span className="font-medium text-slate-800">
                      {enr.tutor_nombre || 'Pendiente de asignación'}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-5 text-xs">
                  <div>
                    <span className="text-slate-500 block">Avance ponderado</span>
                    <span className="font-mono font-bold text-base tabular-nums text-[#0F265C]">
                      {enr.avance_ponderado_pct}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Fecha límite</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-800">
                      {enr.fecha_limite} ({enr.dias_restantes} d)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Estado</span>
                    <EnrollmentStatusText status={enr.estado} />
                  </div>
                  <div>
                    <span className="text-slate-500 block">Semáforo</span>
                    <RiskIndicator level={enr.riesgo_nivel} />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      <th className="py-2.5 px-4">Actividad</th>
                      <th className="py-2.5 px-4">Tipo / Peso</th>
                      <th className="py-2.5 px-4">Límite</th>
                      <th className="py-2.5 px-4">Estado Evidencia</th>
                      <th className="py-2.5 px-4">Observaciones</th>
                      <th className="py-2.5 px-4 text-right">Cargar / Ver</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] text-sm">
                    {(enr.activities || []).map((act) => {
                      const ev = (enr.evidences || []).find(
                        (item) => item.id_actividad === act.id_actividad
                      );
                      const noteKey = `${enr.id_inscripcion}-${act.id_actividad}`;
                      const isUploading = busyKey === `ev-${noteKey}`;
                      return (
                        <tr key={act.id_actividad} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{act.titulo}</div>
                            {ev && (
                              <div className="text-xs font-mono text-slate-500 mt-0.5">
                                {ev.nombre_archivo} (v{ev.version})
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700">
                            <div>{act.tipo}</div>
                            <div className="font-mono font-semibold text-[#0F265C]">
                              {Number(act.ponderacion_pct)}%
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-xs tabular-nums">
                            {String(act.fecha_limite).slice(0, 10)}
                          </td>
                          <td className="py-3 px-4">
                            <EvidenceStatusText status={ev ? ev.estado : 'No cargada'} />
                          </td>
                          <td className="py-3 px-4 text-xs max-w-xs">
                            {ev?.observaciones_revisor ? (
                              <div className="text-[#B91C1C] mb-1">
                                Revisor: {ev.observaciones_revisor}
                              </div>
                            ) : null}
                            {ev?.estado !== 'Aprobada' && (
                              <input
                                type="text"
                                placeholder="Nota opcional de entrega..."
                                value={notesByActivity[noteKey] || ''}
                                onChange={(e) =>
                                  setNotesByActivity((prev) => ({
                                    ...prev,
                                    [noteKey]: e.target.value,
                                  }))
                                }
                                className="w-full px-2 py-1 text-xs border border-[#E2E8F0] rounded"
                              />
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                            {ev && (
                              <button
                                type="button"
                                onClick={() =>
                                  handlePreviewEvidence(ev.id_evidencia, ev.nombre_archivo)
                                }
                                className="px-2.5 py-1.5 text-xs font-semibold text-[#0F265C] border border-[#E2E8F0] hover:bg-slate-50 rounded-md inline-flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Ver</span>
                              </button>
                            )}
                            {ev?.estado !== 'Aprobada' && (
                              <label className="px-3 py-1.5 text-xs font-semibold text-white bg-[#910048] hover:bg-[#730039] rounded-md inline-flex items-center gap-1 cursor-pointer">
                                <FileUp className="w-3.5 h-3.5" />
                                <span>
                                  {isUploading
                                    ? 'Subiendo...'
                                    : ev
                                    ? 'Reemplazar'
                                    : 'Cargar PDF'}
                                </span>
                                <input
                                  type="file"
                                  accept=".pdf,.png,.jpg,.jpeg,.webp,.zip"
                                  className="hidden"
                                  disabled={isUploading}
                                  onChange={(e) => {
                                    handleUploadEvidence(
                                      enr.id_inscripcion,
                                      act.id_actividad,
                                      e.target.files?.[0] || null
                                    );
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
