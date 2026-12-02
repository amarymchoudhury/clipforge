import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { FullPageSpinner } from '@/components/ui';

/** Signed in (any account status). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

/** Signed in AND approved by an administrator. Everything else goes to /pending. */
export function RequireApproved({ children }: { children: ReactNode }) {
  const { user, profile, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!profile || profile.status !== 'approved') return <Navigate to="/pending" replace />;
  return <>{children}</>;
}

/**
 * UI-level admin gate. The real protection is server-side (RLS + admin RPCs +
 * backend role checks); this only hides screens from non-admins.
 */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { isAdmin, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (!isAdmin) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/** Login / register pages: bounce signed-in users onward. */
export function PublicOnly({ children }: { children: ReactNode }) {
  const { user, profile, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={profile?.status === 'approved' ? '/dashboard' : '/pending'} replace />;
  return <>{children}</>;
}
