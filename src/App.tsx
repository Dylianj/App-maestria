import React, { useMemo, useState } from 'react';
import {
  Bell,
  BookOpen,
  ClipboardList,
  FileBarChart2,
  GraduationCap,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import { AppDataProvider, useAppData } from './context/AppDataContext';
import { AppErrorBoundary, UideBrandMark } from './components/UideBrand';
import { LoginScreen } from './components/LoginScreen';
import { DashboardView } from './views/DashboardView';
import { ProgramsCoursesView } from './views/ProgramsCoursesView';
import { ApplicantPortalView } from './views/ApplicantPortalView';
import { TutoringView } from './views/TutoringView';
import { NotificationsView } from './views/NotificationsView';
import { TraceabilityView } from './views/TraceabilityView';
import { ReportsView } from './views/ReportsView';
import { AdminSettingsView } from './views/AdminSettingsView';
import type { RoleCode } from './types';

type NavKey =
  | 'dashboard'
  | 'applicant'
  | 'programs'
  | 'tutoring'
  | 'notifications'
  | 'traceability'
  | 'reports'
  | 'admin';

interface NavItem {
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: RoleCode[];
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'dashboard',
    label: 'Indicadores',
    icon: LayoutDashboard,
    roles: ['ADMIN', 'COORDINADOR', 'TUTOR'],
  },
  {
    key: 'applicant',
    label: 'Mi Portal',
    icon: GraduationCap,
    roles: ['POSTULANTE'],
  },
  {
    key: 'programs',
    label: 'Programas y Cursos',
    icon: BookOpen,
    roles: ['ADMIN', 'COORDINADOR', 'TUTOR'],
  },
  {
    key: 'tutoring',
    label: 'Seguimiento',
    icon: ClipboardList,
    roles: ['ADMIN', 'COORDINADOR', 'TUTOR'],
  },
  {
    key: 'notifications',
    label: 'Notificaciones',
    icon: Bell,
    roles: ['ADMIN', 'COORDINADOR', 'TUTOR', 'POSTULANTE'],
  },
  {
    key: 'traceability',
    label: 'Registro de actividad',
    icon: History,
    roles: ['ADMIN', 'COORDINADOR', 'TUTOR', 'POSTULANTE'],
  },
  {
    key: 'reports',
    label: 'Reportes',
    icon: FileBarChart2,
    roles: ['ADMIN', 'COORDINADOR', 'TUTOR', 'POSTULANTE'],
  },
  {
    key: 'admin',
    label: 'Administración',
    icon: Settings,
    roles: ['ADMIN'],
  },
];

function AuthenticatedShell() {
  const { user, authLoading, apiError, unreadCount, logout } = useAppData();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState<string | null>(null);

  const visibleNav = useMemo(
    () => (user ? NAV_ITEMS.filter((item) => item.roles.includes(user.rol_codigo)) : []),
    [user]
  );

  const defaultTab: NavKey = user?.rol_codigo === 'POSTULANTE' ? 'applicant' : 'dashboard';
  const [activeTab, setActiveTab] = useState<NavKey>(defaultTab);

  const effectiveTab: NavKey = visibleNav.some((item) => item.key === activeTab)
    ? activeTab
    : defaultTab;

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center">
        <div className="text-center space-y-3">
          <UideBrandMark variant="positive" compact />
          <p className="text-sm text-slate-600">Cargando portal...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  const handleOpenEnrollmentFromDashboard = (enrollmentId: string) => {
    setSelectedEnrollmentId(enrollmentId);
    setActiveTab('tutoring');
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex">
      {/* Overlay móvil */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Barra lateral institucional UIDE (#0F265C) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 bg-[#0F265C] text-white flex flex-col justify-between transition-transform lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between">
            <UideBrandMark variant="negative" compact />
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden text-white/80 hover:text-white p-1"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="px-5 py-3 border-b border-white/10">
            <div className="text-[10px] font-mono uppercase tracking-widest text-[#FFC627]">
              Posgrados · Preparatorios
            </div>
          </div>

          <nav className="p-3 space-y-1" aria-label="Navegación principal">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const isActive = effectiveTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#910048] text-white'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.key === 'notifications' && unreadCount > 0 && (
                    <span className="font-mono text-xs font-bold text-[#FFC627] tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Pie del usuario autenticado */}
        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-white truncate">{user.nombre_completo}</div>
            <div className="text-[#FFC627] font-mono text-[11px] mt-0.5">{user.rol_nombre}</div>
            <div className="text-slate-300 truncate text-[11px]">{user.correo}</div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full py-2 px-3 rounded-md bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Área principal */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-[#E2E8F0] px-4 lg:px-8 h-14 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-[#0F265C]"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs font-mono uppercase tracking-wider text-slate-500">
              UIDE · Posgrados
            </span>
          </div>
          <div className="text-xs text-slate-600 hidden sm:block">
            Sede <span className="font-semibold text-[#0F265C]">{user.sede}</span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {apiError && (
            <div className="mb-5 p-3.5 rounded-md border border-[#B91C1C]/40 bg-white text-sm text-[#B91C1C]">
              {apiError}
            </div>
          )}

          {effectiveTab === 'dashboard' && (
            <DashboardView onSelectEnrollment={handleOpenEnrollmentFromDashboard} />
          )}
          {effectiveTab === 'applicant' && <ApplicantPortalView />}
          {effectiveTab === 'programs' && <ProgramsCoursesView />}
          {effectiveTab === 'tutoring' && (
            <TutoringView initialEnrollmentId={selectedEnrollmentId} />
          )}
          {effectiveTab === 'notifications' && <NotificationsView />}
          {effectiveTab === 'traceability' && <TraceabilityView />}
          {effectiveTab === 'reports' && <ReportsView />}
          {effectiveTab === 'admin' && <AdminSettingsView />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AppDataProvider>
        <AuthenticatedShell />
      </AppDataProvider>
    </AppErrorBoundary>
  );
}
