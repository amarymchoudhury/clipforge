import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { Ban, Clock, LogOut, PauseCircle } from 'lucide-react';
import { AuthLayout } from '@/components/AuthLayout';
import { Badge, Button } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';

export default function Pending() {
  const { profile, refreshProfile, signOut, profileError, user } = useAuth();

  // Re-check periodically so approval is picked up without a manual refresh.
  useEffect(() => {
    const id = window.setInterval(() => void refreshProfile(), 15_000);
    return () => window.clearInterval(id);
  }, [refreshProfile]);

  if (profile?.status === 'approved') return <Navigate to="/dashboard" replace />;

  if (profileError || !profile) {
    return (
      <AuthLayout title="Account problem" subtitle={profileError ?? 'We could not load your account.'}>
        <Button onClick={() => void signOut()} variant="outline" className="w-full"><LogOut className="h-4 w-4" /> Sign out</Button>
      </AuthLayout>
    );
  }

  const content = {
    pending_approval: {
      icon: <Clock className="h-7 w-7" />,
      tone: 'warning' as const,
      badge: 'PENDING APPROVAL',
      text: 'Your registration is waiting for an administrator to review it. You will get a notification here as soon as your account is approved, and you can then use the platform straight away.',
    },
    rejected: {
      icon: <Ban className="h-7 w-7" />,
      tone: 'danger' as const,
      badge: 'REJECTED',
      text: profile.rejection_reason
        ? `Your registration was not approved. Reason given: ${profile.rejection_reason}`
        : 'Your registration request was not approved by an administrator. If you think this is a mistake, please contact the site owner.',
    },
    suspended: {
      icon: <PauseCircle className="h-7 w-7" />,
      tone: 'danger' as const,
      badge: 'SUSPENDED',
      text: 'Your account is currently suspended. Please contact the site owner if you need access restored.',
    },
    approved: { icon: null, tone: 'success' as const, badge: 'APPROVED', text: '' },
  }[profile.status];

  return (
    <AuthLayout title="Account status" subtitle={user?.email ?? undefined}>
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-elevated text-muted">{content.icon}</div>
        <Badge tone={content.tone} className="px-3 py-1 text-xs tracking-wider">{content.badge}</Badge>
        <p className="text-sm text-muted">{content.text}</p>
        <div className="mt-2 flex w-full gap-2">
          <Button variant="outline" className="flex-1" onClick={() => void refreshProfile()}>Check again</Button>
          <Button variant="ghost" className="flex-1" onClick={() => void signOut()}><LogOut className="h-4 w-4" /> Sign out</Button>
        </div>
      </div>
    </AuthLayout>
  );
}
