import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Bell, FolderOpen, LayoutDashboard, LogOut, Menu, Settings, Shield, Upload, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { Logo } from '@/components/Logo';
import { LinkButton } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import type { NotificationRow } from '@shared/types';

const nav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/upload', label: 'New video', icon: Upload },
  { to: '/library', label: 'Clip library', icon: FolderOpen },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function NotificationsBell() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const { data = [] } = useQuery({
    queryKey: ['notifications', user?.id],
    enabled: !!user,
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(15);
      if (error) throw error;
      return data as NotificationRow[];
    },
  });

  const unread = data.filter((n) => !n.read_at).length;

  async function markAllRead() {
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null);
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function openNotification(n: NotificationRow) {
    setOpen(false);
    if (!n.read_at) {
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id);
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    }
    if (n.project_id) navigate(`/projects/${n.project_id}`);
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-xl border border-line p-2 text-muted hover:bg-elevated hover:text-ink"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-ink">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-30 cursor-default" aria-label="Close notifications" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-2 w-80 max-w-[85vw] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-sm font-semibold">Notifications</span>
              {unread > 0 && (
                <button className="text-xs text-accent hover:underline" onClick={markAllRead}>
                  Mark all read
                </button>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto">
              {data.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted">You're all caught up.</p>
              ) : (
                data.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => openNotification(n)}
                    className={cn('block w-full border-b border-line/60 px-4 py-3 text-left hover:bg-elevated', !n.read_at && 'bg-accent/5')}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-medium">{n.title}</span>
                      <span className="shrink-0 text-[11px] text-muted">{timeAgo(n.created_at)}</span>
                    </div>
                    {n.body && <p className="mt-0.5 text-xs text-muted">{n.body}</p>}
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function AppShell() {
  const { profile, isAdmin, signOut, user } = useAuth();
  const [menu, setMenu] = useState(false);
  const items = isAdmin ? [...nav, { to: '/admin', label: 'Admin', icon: Shield }] : nav;

  const links = (
    <nav className="flex flex-col gap-1">
      {items.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={() => setMenu(false)}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
              isActive ? 'bg-accent/15 text-ink' : 'text-muted hover:bg-elevated hover:text-ink',
            )
          }
        >
          <Icon className="h-4 w-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );

  const account = (
    <div className="space-y-3 border-t border-line pt-4">
      <div className="px-1">
        <p className="truncate text-sm font-semibold">{profile?.display_name || user?.email}</p>
        {profile?.display_name && <p className="truncate text-xs text-muted">{user?.email}</p>}
      </div>
      <button
        onClick={() => void signOut()}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted hover:bg-elevated hover:text-ink"
      >
        <LogOut className="h-4 w-4" /> Sign out
      </button>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen flex-col justify-between border-r border-line bg-surface/60 p-5 backdrop-blur lg:flex">
        <div className="space-y-8">
          <Logo to="/dashboard" />
          <LinkButton to="/upload" className="w-full">
            <Upload className="h-4 w-4" /> Upload video
          </LinkButton>
          {links}
        </div>
        {account}
      </aside>

      {/* Mobile top bar */}
      <header className="glass sticky top-0 z-30 flex items-center justify-between border-b border-line px-4 py-3 lg:hidden">
        <Logo to="/dashboard" />
        <div className="flex items-center gap-2">
          <NotificationsBell />
          <button onClick={() => setMenu(true)} className="rounded-xl border border-line p-2 text-muted" aria-label="Open menu">
            <Menu className="h-4 w-4" />
          </button>
        </div>
      </header>

      {menu && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-black/70" aria-label="Close menu" onClick={() => setMenu(false)} />
          <div className="absolute right-0 top-0 flex h-full w-72 flex-col justify-between bg-surface p-5 shadow-2xl">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <Logo to="/dashboard" />
                <button onClick={() => setMenu(false)} aria-label="Close menu" className="rounded-lg p-1 text-muted">
                  <X className="h-5 w-5" />
                </button>
              </div>
              {links}
            </div>
            {account}
          </div>
        </div>
      )}

      <div className="min-w-0">
        <div className="hidden items-center justify-end gap-3 px-8 pt-6 lg:flex">
          <NotificationsBell />
        </div>
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
