import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  api,
  API_BASE_URL,
  clearSession,
  getStoredToken,
  setUnauthorizedListener,
} from '../api';
import type {
  CatalogsResponse,
  Cohort,
  CourseActivity,
  MasterProgram,
  NotificationItem,
  PrepCourse,
  RiskConfig,
  TrackedEnrollment,
  UserAccount,
} from '../types';

interface AppDataContextValue {
  user: UserAccount | null;
  authLoading: boolean;
  dataLoading: boolean;
  apiError: string | null;
  catalogs: CatalogsResponse | null;
  users: UserAccount[];
  programs: MasterProgram[];
  cohorts: Cohort[];
  courses: PrepCourse[];
  activities: CourseActivity[];
  enrollments: TrackedEnrollment[];
  notifications: NotificationItem[];
  unreadCount: number;
  riskConfig: RiskConfig | null;
  setAuthenticatedUser: (user: UserAccount) => void;
  logout: () => void;
  refreshAll: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserAccount | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const [catalogs, setCatalogs] = useState<CatalogsResponse | null>(null);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [programs, setPrograms] = useState<MasterProgram[]>([]);
  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  const [courses, setCourses] = useState<PrepCourse[]>([]);
  const [activities, setActivities] = useState<CourseActivity[]>([]);
  const [enrollments, setEnrollments] = useState<TrackedEnrollment[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [riskConfig, setRiskConfig] = useState<RiskConfig | null>(null);

  const logout = useCallback(() => {
    clearSession();
    setUser(null);
    setUsers([]);
    setPrograms([]);
    setCohorts([]);
    setCourses([]);
    setActivities([]);
    setEnrollments([]);
    setNotifications([]);
    setUnreadCount(0);
    setRiskConfig(null);
    setApiError(null);
  }, []);

  useEffect(() => {
    setUnauthorizedListener(() => {
      logout();
    });
    return () => setUnauthorizedListener(null);
  }, [logout]);

  // Cargar catálogos públicos y verificar sesión persistida en sessionStorage
  useEffect(() => {
    let active = true;

    async function bootstrapSession() {
      if (!API_BASE_URL) {
        if (active) setAuthLoading(false);
        return;
      }
      try {
        const cat = await api.getCatalogs();
        if (active) setCatalogs(cat);
      } catch {
        // LoginScreen manejará el aviso de conectividad
      }

      const token = getStoredToken();
      if (!token) {
        if (active) setAuthLoading(false);
        return;
      }

      try {
        const me = await api.getMe();
        if (active) setUser(me.user);
      } catch {
        clearSession();
        if (active) setUser(null);
      } finally {
        if (active) setAuthLoading(false);
      }
    }

    bootstrapSession();
    return () => {
      active = false;
    };
  }, []);

  const refreshNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.listNotifications({ limit: 150 });
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch {
      // No interrumpir navegación por error puntual de bandeja
    }
  }, [user]);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    setApiError(null);
    try {
      const requests: Array<Promise<unknown>> = [
        api.getCatalogs().then(setCatalogs),
        api.listPrograms().then((r) => setPrograms(r.programs)),
        api.listCohorts().then((r) => setCohorts(r.cohorts)),
        api.listCourses().then((r) => setCourses(r.courses)),
        api.listActivities().then((r) => setActivities(r.activities)),
        api
          .listTrackedEnrollments({ includeDetails: true })
          .then((r) => {
            setEnrollments(r.enrollments);
            setRiskConfig(r.riskConfig);
          }),
        api.listNotifications({ limit: 150 }).then((r) => {
          setNotifications(r.notifications);
          setUnreadCount(r.unreadCount);
        }),
      ];

      if (user.rol_codigo !== 'POSTULANTE') {
        requests.push(api.listUsers().then((r) => setUsers(r.users)));
      } else {
        setUsers([]);
      }

      await Promise.all(requests);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'No se pudieron cargar los datos.');
    } finally {
      setDataLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshAll();
    }
  }, [user, refreshAll]);

  const setAuthenticatedUser = useCallback((account: UserAccount) => {
    setUser(account);
  }, []);

  return (
    <AppDataContext.Provider
      value={{
        user,
        authLoading,
        dataLoading,
        apiError,
        catalogs,
        users,
        programs,
        cohorts,
        courses,
        activities,
        enrollments,
        notifications,
        unreadCount,
        riskConfig,
        setAuthenticatedUser,
        logout,
        refreshAll,
        refreshNotifications,
      }}
    >
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData(): AppDataContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) {
    throw new Error('useAppData debe usarse dentro de AppDataProvider.');
  }
  return ctx;
}
