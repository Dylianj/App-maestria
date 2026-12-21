export const DEFAULT_RISK_CONFIG = {
  plazo_maximo_dias: 45,
  dias_inactividad_riesgo_alto: 7,
  seguimientos_sin_respuesta_alto: 2,
  avance_minimo_riesgo_medio: 60,
  dias_proximidad_riesgo_medio: 10,
  dias_proximidad_riesgo_alto: 5,
  porcentaje_aprobacion_default: 80,
  dias_alertas_vencimiento: [15, 10, 5, 3, 1],
};

/**
 * Calcula días enteros restantes hasta una fecha YYYY-MM-DD (UTC).
 */
export function daysRemaining(deadlineDate) {
  if (!deadlineDate) return 0;
  const iso =
    deadlineDate instanceof Date
      ? deadlineDate.toISOString().slice(0, 10)
      : String(deadlineDate).slice(0, 10);
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return 0;

  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

/**
 * Calcula días enteros transcurridos desde una marca temporal.
 */
export function daysSince(timestamp) {
  if (!timestamp) return 0;
  const ms = timestamp instanceof Date ? timestamp.getTime() : Date.parse(String(timestamp));
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24)));
}

/**
 * Calcula el avance ponderado (%) y conteos enteros de actividades realizadas/pendientes.
 */
export function computeWeightedProgress(activities = [], evidences = [], minApprovalPct = 80) {
  const totalActivities = activities.length;
  if (totalActivities === 0) {
    return {
      progressPct: 0,
      completedActivities: 0,
      pendingActivities: 0,
      totalActivities: 0,
      rejectedCount: 0,
      meetsApproval: false,
    };
  }

  let totalWeight = 0;
  let earnedWeight = 0;
  let completedActivities = 0;
  let rejectedCount = 0;
  let allMandatoryApproved = true;

  for (const act of activities) {
    const weight = Number(act.ponderacion_pct || 0);
    totalWeight += weight;
    const ev = evidences.find((item) => item.id_actividad === act.id_actividad);
    if (ev?.estado === 'Aprobada') {
      earnedWeight += weight;
      completedActivities += 1;
    } else {
      if (act.obligatoria) {
        allMandatoryApproved = false;
      }
      if (ev?.estado === 'Rechazada') {
        rejectedCount += 1;
      }
    }
  }

  const progressPct = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;
  const pendingActivities = Math.max(0, totalActivities - completedActivities);
  const meetsApproval = progressPct >= Number(minApprovalPct || 80) && allMandatoryApproved;

  return {
    progressPct,
    completedActivities,
    pendingActivities,
    totalActivities,
    rejectedCount,
    meetsApproval,
  };
}

/**
 * Cuenta cuántos seguimientos consecutivos recientes terminaron en "Sin respuesta".
 */
export function countConsecutiveNoResponse(followups = []) {
  let count = 0;
  for (const f of followups) {
    if (f.resultado === 'Sin respuesta') {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

/**
 * Clasificación determinista del semáforo de riesgo (Alto / Medio / Bajo)
 * utilizando exclusivamente los umbrales configurables de config_riesgo.
 */
export function evaluateRisk(metrics, rawConfig = DEFAULT_RISK_CONFIG) {
  const cfg = {
    dias_inactividad_riesgo_alto: Number(rawConfig?.dias_inactividad_riesgo_alto ?? 7),
    seguimientos_sin_respuesta_alto: Number(rawConfig?.seguimientos_sin_respuesta_alto ?? 2),
    avance_minimo_riesgo_medio: Number(rawConfig?.avance_minimo_riesgo_medio ?? 60),
    dias_proximidad_riesgo_medio: Number(rawConfig?.dias_proximidad_riesgo_medio ?? 10),
    dias_proximidad_riesgo_alto: Number(rawConfig?.dias_proximidad_riesgo_alto ?? 5),
  };

  if (metrics.estado === 'Aprobado') {
    return { nivel: 'Bajo', motivos: ['Curso preparatorio aprobado satisfactoriamente.'] };
  }
  if (metrics.estado === 'No aprobado' || metrics.estado === 'Retirado') {
    return { nivel: 'Alto', motivos: ['Expediente cerrado sin aprobación.'] };
  }

  const remaining = Number(metrics.diasRestantes ?? daysRemaining(metrics.fechaLimite));
  const inactiveDays = Number(metrics.diasInactividad ?? daysSince(metrics.ultimaActividadEn));
  const noResponseCount = Number(metrics.sinRespuestaConsecutivos ?? 0);
  const progressPct = Number(metrics.progressPct ?? 0);
  const rejectedCount = Number(metrics.rejectedCount ?? 0);
  const pendingActivities = Number(metrics.pendingActivities ?? 0);

  const highReasons = [];
  const mediumReasons = [];

  if (remaining < 0 && progressPct < 100) {
    highReasons.push(`Plazo vencido hace ${Math.abs(remaining)} días.`);
  }
  if (inactiveDays >= cfg.dias_inactividad_riesgo_alto) {
    highReasons.push(
      `Sin actividad en ${inactiveDays} días (umbral Alto: ${cfg.dias_inactividad_riesgo_alto} días).`
    );
  }
  if (noResponseCount >= cfg.seguimientos_sin_respuesta_alto) {
    highReasons.push(`${noResponseCount} seguimientos consecutivos sin respuesta.`);
  }
  if (progressPct === 0 && remaining <= cfg.dias_proximidad_riesgo_alto) {
    highReasons.push(
      `Sin evidencias aprobadas a ${Math.max(0, remaining)} días de la fecha límite.`
    );
  }

  if (highReasons.length > 0) {
    return { nivel: 'Alto', motivos: highReasons };
  }

  if (progressPct < cfg.avance_minimo_riesgo_medio && remaining <= cfg.dias_proximidad_riesgo_medio) {
    mediumReasons.push(
      `Avance del ${progressPct}% (inferior al ${cfg.avance_minimo_riesgo_medio}%) con ${remaining} días restantes.`
    );
  }
  if (rejectedCount > 0) {
    mediumReasons.push(`${rejectedCount} evidencia(s) rechazada(s) pendiente(s) de subsanación.`);
  }
  if (pendingActivities > 0 && remaining <= cfg.dias_proximidad_riesgo_medio) {
    mediumReasons.push(`${pendingActivities} actividad(es) pendiente(s) próximas al cierre.`);
  }

  if (mediumReasons.length > 0) {
    return { nivel: 'Medio', motivos: mediumReasons };
  }

  return { nivel: 'Bajo', motivos: ['Avance acorde al cronograma establecido.'] };
}
