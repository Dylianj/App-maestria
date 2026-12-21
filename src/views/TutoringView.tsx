import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileUp,
  MessageSquarePlus,
  Search,
} from 'lucide-react';
import { api, fileToBase64, triggerPresignedUrlDownload } from '../api';
import { useAppData } from '../context/AppDataContext';
import {
  EnrollmentStatusText,
  EvidenceStatusText,
  RiskIndicator,
} from '../components/UideBrand';
import type { CaseStatus, ContactType, FollowupResult, RiskLevel } from '../types';

export function TutoringView({ initialEnrollmentId }: { initialEnrollmentId?: string | null }) {
  const { user, users, enrollments, catalogs, refreshAll } = useAppData();
  const canAssignTutor = user?.rol_codigo === 'ADMIN' || user?.rol_codigo === 'COORDINADOR';

  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState<'' | RiskLevel>('');
  const [selectedId, setSelectedId] = useState<string>(initialEnrollmentId || '');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Revisión de evidencias
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Formulario nuevo seguimiento SEG-AAAA-NNNN
  const todayIso = new Date().toISOString().slice(0, 10);
  const [fechaContacto, setFechaContacto] = useState(todayIso);
  const [horaContacto, setHoraContacto] = useState('09:30');
  const [tipoContacto, setTipoContacto] = useState<ContactType>('Llamada telefónica');
  const [accionRealizada, setAccionRealizada] = useState('');
  const [resultado, setResultado] = useState<FollowupResult>('Contactado efectivo');
  const [compromisos, setCompromisos] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [recomendaciones, setRecomendaciones] = useState('');
  const [respuestaPostulante, setRespuestaPostulante] = useState('');
  const [proximaAccion, setProximaAccion] = useState('');
  const [estadoCaso, setEstadoCaso] = useState<CaseStatus>('En monitoreo');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);

  useEffect(() => {
    if (initialEnrollmentId) {
      setSelectedId(initialEnrollmentId);
    }
  }, [initialEnrollmentId]);

  const tutors = useMemo(
    () => users.filter((u) => u.activo && u.rol_codigo === 'TUTOR'),
    [users]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrollments.filter((e) => {
      if (riskFilter && e.riesgo_nivel !== riskFilter) return false;
      if (!q) return true;
      return (
        e.postulante_nombre.toLowerCase().includes(q) ||
        e.postulante_correo.toLowerCase().includes(q) ||
        e.curso_nombre.toLowerCase().includes(q) ||
        e.programa_nombre.toLowerCase().includes(q)
      );
    });
  }, [enrollments, search, riskFilter]);

  const selected = useMemo(
    () =>
      filtered.find((e) => e.id_inscripcion === selectedId) ||
      enrollments.find((e) => e.id_inscripcion === selectedId) ||
      filtered[0] ||
      null,
    [filtered, enrollments, selectedId]
  );

  const handleAssignTutor = async (enrollmentId: string, tutorId: string) => {
    setBusy(`assign-${enrollmentId}`);
    setFeedback(null);
    try {
      await api.assignTutor(enrollmentId, tutorId || null);
      setFeedback({ type: 'ok', text: 'Tutor asignado correctamente.' });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo asignar tutor.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleReviewEvidence = async (
    evidenceId: string,
    decision: 'Aprobada' | 'Rechazada'
  ) => {
    const note = (reviewNotes[evidenceId] || '').trim();
    if (decision === 'Rechazada' && note.length < 5) {
      setFeedback({
        type: 'err',
        text: 'Debe ingresar observaciones del revisor (mínimo 5 caracteres) al rechazar una evidencia.',
      });
      return;
    }
    setBusy(`rev-${evidenceId}`);
    setFeedback(null);
    try {
      await api.reviewEvidence(evidenceId, {
        estado: decision,
        observaciones_revisor: note,
      });
      setFeedback({
        type: 'ok',
        text: `Evidencia marcada como ${decision}. Se recalculó el avance ponderado y se notificó al postulante.`,
      });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo registrar la revisión.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleOpenEvidence = async (evidenceId: string, fileName: string) => {
    setBusy(`dl-${evidenceId}`);
    try {
      const { downloadUrl } = await api.getEvidenceDownloadUrl(evidenceId);
      triggerPresignedUrlDownload(downloadUrl, fileName);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo abrir el documento.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleOpenFollowupAttachment = async (s3Key: string, fileName?: string | null) => {
    setBusy(`dl-key-${s3Key}`);
    try {
      const { downloadUrl } = await api.getS3KeyDownloadUrl(s3Key, fileName || undefined);
      triggerPresignedUrlDownload(downloadUrl, fileName || undefined);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo abrir el adjunto de seguimiento.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusy('followup');
    setFeedback(null);

    try {
      let adjuntoS3Key: string | null = null;
      let adjuntoNombre: string | null = null;

      // Si el tutor adjunta evidencia opcional, primero se sube por maestrias-evidences-s3-prod
      if (attachedFile) {
        const encoded = await fileToBase64(attachedFile);
        const upRes = await api.uploadEvidence({
          id_inscripcion: selected.id_inscripcion,
          scope: 'followup',
          ...encoded,
        });
        adjuntoS3Key = upRes.s3_key || null;
        adjuntoNombre = upRes.nombre_archivo || attachedFile.name;
      }

      const res = await api.createFollowup({
        id_inscripcion: selected.id_inscripcion,
        fecha_contacto: fechaContacto,
        hora_contacto: horaContacto,
        tipo_contacto: tipoContacto,
        accion_realizada: accionRealizada,
        resultado,
        compromisos,
        observaciones,
        recomendaciones,
        respuesta_postulante: respuestaPostulante,
        proxima_accion: proximaAccion,
        estado_caso: estadoCaso,
        adjunto_s3_key: adjuntoS3Key,
        adjunto_nombre: adjuntoNombre,
      });

      setAccionRealizada('');
      setCompromisos('');
      setObservaciones('');
      setRecomendaciones('');
      setRespuestaPostulante('');
      setProximaAccion('');
      setAttachedFile(null);
      setFeedback({
        type: 'ok',
        text: `Seguimiento ${res.followup.numero_seguimiento} registrado correctamente.`,
      });
      await refreshAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo registrar el seguimiento.',
      });
    } finally {
      setBusy(null);
    }
  };

  const contactTypes = catalogs?.tiposContacto?.length
    ? catalogs.tiposContacto
    : ([
        'Llamada telefónica',
        'Correo electrónico',
        'WhatsApp',
        'Videoconferencia',
        'Reunión presencial',
      ] as ContactType[]);

  const resultOptions = catalogs?.resultadosSeguimiento?.length
    ? catalogs.resultadosSeguimiento
    : ([
        'Contactado efectivo',
        'Compromiso adquirido',
        'Sin respuesta',
        'Caso regularizado',
        'Escalado a Coordinación',
      ] as FollowupResult[]);

  const caseStatuses = catalogs?.estadosCaso?.length
    ? catalogs.estadosCaso
    : ([
        'Abierto',
        'En monitoreo',
        'En riesgo',
        'Cerrado — Aprobado',
        'Cerrado — Desistimiento',
      ] as CaseStatus[]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F265C]">
            Seguimiento
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Revisión de evidencias y registro de gestiones con postulantes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar postulante o curso..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md w-56"
            />
          </div>
          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value as '' | RiskLevel)}
            className="px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-md"
          >
            <option value="">Todos los riesgos</option>
            <option value="Alto">Riesgo Alto</option>
            <option value="Medio">Riesgo Medio</option>
            <option value="Bajo">Riesgo Bajo</option>
          </select>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-md border text-sm bg-white flex items-center gap-2 ${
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Lista de expedientes */}
        <div className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden h-fit">
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8F9FA] text-xs font-semibold text-slate-600 flex justify-between">
            <span>Expedientes en Seguimiento</span>
            <span className="font-mono tabular-nums">{filtered.length}</span>
          </div>
          <div className="divide-y divide-[#E2E8F0] max-h-[680px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No existen expedientes que coincidan con el filtro aplicado.
              </div>
            ) : (
              filtered.map((enr) => {
                const isSelected = selected?.id_inscripcion === enr.id_inscripcion;
                return (
                  <button
                    key={enr.id_inscripcion}
                    type="button"
                    onClick={() => setSelectedId(enr.id_inscripcion)}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected ? 'bg-[#0F265C]/5' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#0F265C]">
                          {enr.postulante_nombre}
                        </div>
                        <div className="text-xs text-slate-500">{enr.curso_nombre}</div>
                      </div>
                      <RiskIndicator level={enr.riesgo_nivel} />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between text-xs text-slate-600">
                      <span className="font-mono tabular-nums font-semibold">
                        Avance: {enr.avance_ponderado_pct}% ({enr.actividades_completadas}/
                        {enr.total_actividades})
                      </span>
                      <span className="font-mono tabular-nums">Límite: {enr.fecha_limite}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>Tutor: {enr.tutor_nombre || 'Sin asignar'}</span>
                      <EnrollmentStatusText status={enr.estado} />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Detalle del expediente seleccionado */}
        <div className="xl:col-span-7 space-y-5">
          {!selected ? (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-10 text-center text-sm text-slate-500">
              Seleccione un postulante para revisar sus evidencias y registrar seguimientos.
            </div>
          ) : (
            <>
              {/* Cabecera del expediente */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-slate-500">
                      {selected.programa_codigo} · {selected.convocatoria_codigo} ·{' '}
                      {selected.curso_codigo}
                    </div>
                    <h2 className="text-lg font-display font-bold text-[#0F265C]">
                      {selected.postulante_nombre}
                    </h2>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {selected.postulante_correo} · Sede {selected.postulante_sede}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <RiskIndicator level={selected.riesgo_nivel} />
                    <EnrollmentStatusText status={selected.estado} />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-[#E2E8F0] text-xs">
                  <div>
                    <span className="text-slate-500 block">Avance ponderado</span>
                    <span className="font-mono font-bold text-base tabular-nums text-[#0F265C]">
                      {selected.avance_ponderado_pct}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Días restantes</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {selected.dias_restantes} d
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Días inactivo</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {selected.dias_inactividad} d
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Seguimientos</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {selected.seguimientos_total}
                    </span>
                  </div>
                </div>

                {selected.riesgo_motivos.length > 0 && (
                  <div className="text-xs text-slate-600 bg-[#F8F9FA] border border-[#E2E8F0] rounded-md p-3">
                    <span className="font-semibold text-[#0F265C]">Motivo del nivel de riesgo: </span>
                    {selected.riesgo_motivos.join(' · ')}
                  </div>
                )}

                {canAssignTutor && (
                  <div className="flex items-center gap-3 pt-2 border-t border-[#E2E8F0]">
                    <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                      Tutor asignado:
                    </label>
                    <select
                      value={selected.id_tutor || ''}
                      disabled={busy === `assign-${selected.id_inscripcion}`}
                      onChange={(e) => handleAssignTutor(selected.id_inscripcion, e.target.value)}
                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
                    >
                      <option value="">Sin tutor asignado</option>
                      {tutors.map((t) => (
                        <option key={t.id_usuario} value={t.id_usuario}>
                          {t.nombre_completo} ({t.correo})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Revisión de Evidencias */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-[#910048]" />
                  <h3 className="text-sm font-display font-bold text-[#0F265C]">
                    Evidencias Cargadas ({selected.evidences?.length || 0})
                  </h3>
                </div>
                <div className="divide-y divide-[#E2E8F0]">
                  {(selected.evidences || []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      El postulante aún no ha cargado evidencias en este curso.
                    </div>
                  ) : (
                    (selected.evidences || []).map((ev) => {
                      const act = (selected.activities || []).find(
                        (a) => a.id_actividad === ev.id_actividad
                      );
                      return (
                        <div key={ev.id_evidencia} className="p-4 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-sm font-semibold text-slate-900">
                                {act?.titulo || ev.nombre_archivo}
                              </div>
                              <div className="text-xs font-mono text-slate-500">
                                {ev.nombre_archivo} · v{ev.version} · Peso{' '}
                                {act ? `${Number(act.ponderacion_pct)}%` : '—'}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <EvidenceStatusText status={ev.estado} />
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenEvidence(ev.id_evidencia, ev.nombre_archivo)
                                }
                                className="px-2.5 py-1 text-xs font-semibold text-[#0F265C] border border-[#E2E8F0] hover:bg-slate-50 rounded inline-flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Ver archivo</span>
                              </button>
                            </div>
                          </div>

                          {ev.observaciones_postulante && (
                            <p className="text-xs text-slate-600">
                              Nota del postulante: {ev.observaciones_postulante}
                            </p>
                          )}

                          {ev.observaciones_revisor && (
                            <p className="text-xs text-slate-700 bg-[#F8F9FA] p-2 rounded border border-[#E2E8F0]">
                              Observación revisor: {ev.observaciones_revisor}
                            </p>
                          )}

                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <input
                              type="text"
                              placeholder="Observaciones de revisión (obligatorias si rechaza)..."
                              value={reviewNotes[ev.id_evidencia] ?? ev.observaciones_revisor ?? ''}
                              onChange={(e) =>
                                setReviewNotes((prev) => ({
                                  ...prev,
                                  [ev.id_evidencia]: e.target.value,
                                }))
                              }
                              className="flex-1 px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md"
                            />
                            <button
                              type="button"
                              disabled={busy === `rev-${ev.id_evidencia}`}
                              onClick={() => handleReviewEvidence(ev.id_evidencia, 'Aprobada')}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-md"
                            >
                              Aprobar
                            </button>
                            <button
                              type="button"
                              disabled={busy === `rev-${ev.id_evidencia}`}
                              onClick={() => handleReviewEvidence(ev.id_evidencia, 'Rechazada')}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md"
                            >
                              Rechazar
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Formulario de Nuevo Seguimiento Tutorial */}
              <form
                onSubmit={handleCreateFollowup}
                className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5"
              >
                <div className="flex items-center gap-2">
                  <MessageSquarePlus className="w-4 h-4 text-[#910048]" />
                  <h3 className="text-sm font-display font-bold text-[#0F265C]">
                    Registrar seguimiento
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Fecha</label>
                    <input
                      type="date"
                      required
                      value={fechaContacto}
                      onChange={(e) => setFechaContacto(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Hora</label>
                    <input
                      type="time"
                      required
                      value={horaContacto}
                      onChange={(e) => setHoraContacto(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tipo de contacto
                    </label>
                    <select
                      value={tipoContacto}
                      onChange={(e) => setTipoContacto(e.target.value as ContactType)}
                      className="w-full px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-md"
                    >
                      {contactTypes.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Resultado
                    </label>
                    <select
                      value={resultado}
                      onChange={(e) => setResultado(e.target.value as FollowupResult)}
                      className="w-full px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-md"
                    >
                      {resultOptions.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Estado del caso
                    </label>
                    <select
                      value={estadoCaso}
                      onChange={(e) => setEstadoCaso(e.target.value as CaseStatus)}
                      className="w-full px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-md"
                    >
                      {caseStatuses.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Acción realizada
                  </label>
                  <input
                    required
                    minLength={3}
                    value={accionRealizada}
                    onChange={(e) => setAccionRealizada(e.target.value)}
                    placeholder="Ej. Llamada de seguimiento por actividad pendiente..."
                    className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Observaciones
                    </label>
                    <textarea
                      required
                      minLength={3}
                      rows={2}
                      value={observaciones}
                      onChange={(e) => setObservaciones(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Compromisos acordados
                    </label>
                    <textarea
                      rows={2}
                      value={compromisos}
                      onChange={(e) => setCompromisos(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Respuesta del postulante
                    </label>
                    <input
                      value={respuestaPostulante}
                      onChange={(e) => setRespuestaPostulante(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Próxima acción / fecha
                    </label>
                    <input
                      value={proximaAccion}
                      onChange={(e) => setProximaAccion(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0]">
                  <label className="text-xs text-slate-600 inline-flex items-center gap-2 cursor-pointer">
                    <FileUp className="w-4 h-4 text-[#0F265C]" />
                    <span>
                      {attachedFile
                        ? `Adjunto listo: ${attachedFile.name}`
                        : 'Adjuntar archivo opcional (máx. 5 MB)'}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => setAttachedFile(e.target.files?.[0] || null)}
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={busy === 'followup'}
                    className="px-4 py-2 bg-[#910048] hover:bg-[#730039] text-white text-sm font-semibold rounded-md"
                  >
                    {busy === 'followup' ? 'Registrando...' : 'Guardar seguimiento'}
                  </button>
                </div>
              </form>

              {/* Historial de seguimientos del expediente */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E8F0]">
                  <h3 className="text-sm font-display font-bold text-[#0F265C]">
                    Bitácora de Seguimientos ({selected.followups?.length || 0})
                  </h3>
                </div>
                <div className="divide-y divide-[#E2E8F0]">
                  {(selected.followups || []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Sin seguimientos registrados aún.
                    </div>
                  ) : (
                    (selected.followups || []).map((f) => (
                      <div key={f.id_seguimiento} className="p-4 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#910048]">
                              {f.numero_seguimiento}
                            </span>
                            <span className="font-semibold text-[#0F265C]">{f.tipo_contacto}</span>
                            <span className="text-slate-500">· {f.resultado}</span>
                          </div>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {String(f.fecha_contacto).slice(0, 10)} {String(f.hora_contacto).slice(0, 5)}
                          </span>
                        </div>
                        <div className="text-slate-800">{f.accion_realizada}</div>
                        <div className="text-slate-600">{f.observaciones}</div>
                        {f.compromisos && (
                          <div className="text-slate-700">
                            <span className="font-semibold">Compromisos:</span> {f.compromisos}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                          <span>
                            Tutor: {f.tutor_nombre} · Caso: {f.estado_caso}
                          </span>
                          {f.adjunto_s3_key && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenFollowupAttachment(f.adjunto_s3_key!, f.adjunto_nombre)
                              }
                              className="text-[#0F265C] hover:text-[#910048] font-semibold inline-flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              <span>{f.adjunto_nombre || 'Ver adjunto'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
