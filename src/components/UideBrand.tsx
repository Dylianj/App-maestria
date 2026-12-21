import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import type { EnrollmentStatus, EvidenceStatus, RiskLevel } from '../types';

interface BrandProps {
  variant?: 'positive' | 'negative';
  compact?: boolean;
}

/**
 * Marca institucional UIDE con paleta oficial:
 * Vinotinto #910048, Azul Institucional #0F265C, Dorado #FFC627 (solo sobre fondos oscuros).
 */
export function UideBrandMark({ variant = 'negative', compact = false }: BrandProps) {
  const isNeg = variant === 'negative';
  const outerColor = isNeg ? '#FFFFFF' : '#910048';
  const innerAccent = isNeg ? '#FFC627' : '#0F265C';
  const wordColor = isNeg ? 'text-white' : 'text-[#910048]';
  const subColor = isNeg ? 'text-white/90' : 'text-[#0F265C]';

  return (
    <div className="inline-flex items-center gap-3 select-none shrink-0">
      <svg
        width={compact ? 30 : 38}
        height={compact ? 36 : 44}
        viewBox="0 0 40 48"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M4 4L16 9.2V28.5C16 33.4 19.2 36.8 24.4 36.8C29.4 36.8 33.3 33.8 35.4 29.2C34.2 38.4 27.6 44 19.6 44C10.5 44 4 37.3 4 27.4V4Z"
          fill={outerColor}
        />
        <path
          d="M21 11.4L34 16.8V26.4C34 31.1 30.8 34.4 26.8 34.4C23.1 34.4 21 31.6 21 27.4V11.4Z"
          fill={innerAccent}
        />
      </svg>
      <div className="leading-none">
        <div
          className={`font-display font-extrabold tracking-tight ${wordColor} ${
            compact ? 'text-xl' : 'text-2xl'
          }`}
        >
          UIDE
        </div>
        {!compact && (
          <div className={`mt-1 text-[10px] font-medium leading-tight ${subColor}`}>
            <span className="block opacity-90">Powered by</span>
            <span className="font-semibold">Arizona State University®</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function RiskIndicator({ level }: { level: RiskLevel }) {
  if (level === 'Alto') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C] whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>Riesgo Alto</span>
      </span>
    );
  }
  if (level === 'Medio') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309] whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>Riesgo Medio</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      <span>Riesgo Bajo</span>
    </span>
  );
}

export function EnrollmentStatusText({ status }: { status: EnrollmentStatus }) {
  const colorMap: Record<EnrollmentStatus, string> = {
    Aprobado: 'text-[#15803D] font-semibold',
    'En curso': 'text-[#0F265C] font-medium',
    'No aprobado': 'text-[#B91C1C] font-semibold',
    Retirado: 'text-slate-500 font-medium',
  };
  return <span className={`text-xs whitespace-nowrap ${colorMap[status]}`}>{status}</span>;
}

export function EvidenceStatusText({ status }: { status: EvidenceStatus | 'No cargada' }) {
  if (status === 'Aprobada') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D] whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Aprobada</span>
      </span>
    );
  }
  if (status === 'Rechazada') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B91C1C] whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>Rechazada</span>
      </span>
    );
  }
  if (status === 'Pendiente') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309] whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Pendiente</span>
      </span>
    );
  }
  return <span className="text-xs text-slate-400 whitespace-nowrap">No cargada</span>;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Error inesperado en la aplicación.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] p-6">
          <div className="max-w-lg w-full bg-white border border-[#E2E8F0] rounded-lg p-6">
            <UideBrandMark variant="positive" compact />
            <h2 className="mt-5 text-lg font-bold text-[#0F265C]">
              No se pudo completar la operación
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2 text-sm font-semibold text-white bg-[#910048] hover:bg-[#730039] rounded-md transition-colors"
            >
              Recargar plataforma
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
