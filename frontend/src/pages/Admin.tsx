import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pause, Play, Search, Trash2, X } from 'lucide-react';
import { Badge, Button, Card, EmptyState, ErrorBanner, Input, Modal, Segmented, Skeleton, Textarea } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { api, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import type { AccountStatus, Profile } from '@shared/types';

type Tab = 'all' | AccountStatus;

const TONE: Record<AccountStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
  pending_approval: 'warning',
  approved: 'success',
  rejected: 'danger',
  suspended: 'danger',
};
const LABEL: Record<AccountStatus, string> = {
  pending_approval: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
};

export default function Admin() {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('pending_approval');
  const [search, setSearch] = useState('');
  const [rejectTarget, setRejectTarget] = useState<Profile | null>(null);
  const [reason, setReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null);

  const users = useQuery({
    queryKey: ['admin-users'],
    queryFn: async () => {
      const [p, a] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('admin_roles').select('user_id'),
      ]);
      if (p.error) throw p.error;
      if (a.error) throw a.error;
      return { profiles: p.data as Profile[], admins: new Set((a.data ?? []).map((r) => r.user_id as string)) };
    },
    refetchInterval: 20_000,
  });

  const setStatus = useMutation({
    mutationFn: async (v: { id: string; status: AccountStatus; reason?: string }) => {
      const { error } = await supabase.rpc('admin_set_user_status', {
        target_user: v.id,
        new_status: v.status,
        reason: v.reason ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const del = useMutation({
    mutationFn: async (id: string) => api(`/api/admin/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      toast.success('Account deleted.');
      setDeleteTarget(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const rows = users.data?.profiles ?? [];
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: rows.length, pending_approval: 0, approved: 0, rejected: 0, suspended: 0 };
    rows.forEach((r) => (c[r.status] += 1));
    return c;
  }, [rows]);

  const visible = rows.filter((r) => (tab === 'all' || r.status === tab) && (!search.trim() || r.email.includes(search.trim().toLowerCase()) || (r.display_name ?? '').toLowerCase().includes(search.trim().toLowerCase())));

  async function act(p: Profile, status: AccountStatus, okMsg: string) {
    await setStatus.mutateAsync({ id: p.id, status });
    toast.success(okMsg);
  }

  async function confirmReject() {
    if (!rejectTarget) return;
    await setStatus.mutateAsync({ id: rejectTarget.id, status: 'rejected', reason: reason.trim() || undefined });
    toast.success('Account rejected.');
    setRejectTarget(null);
    setReason('');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight">Administration</h1>
        <p className="mt-1 text-muted">Approve, reject, suspend or remove accounts. All actions are checked on the server.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {(['pending_approval', 'approved', 'rejected', 'suspended'] as AccountStatus[]).map((s) => (
          <Card key={s} className="p-4">
            <p className="font-display text-2xl font-extrabold tabular-nums">{counts[s]}</p>
            <p className="text-xs text-muted">{LABEL[s]}</p>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="overflow-x-auto">
          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'pending_approval', label: `Pending (${counts.pending_approval})` },
              { value: 'approved', label: `Approved (${counts.approved})` },
              { value: 'rejected', label: `Rejected (${counts.rejected})` },
              { value: 'suspended', label: `Suspended (${counts.suspended})` },
              { value: 'all', label: `All (${counts.all})` },
            ]}
          />
        </div>
        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input className="pl-10" placeholder="Search email or name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />
        </div>
      </div>

      <ErrorBanner message={users.error ? errorMessage(users.error) : null} />

      {users.isLoading ? (
        <Skeleton className="h-64" />
      ) : visible.length === 0 ? (
        <EmptyState icon={<Check className="h-6 w-6" />} title="Nothing here" description="No accounts match this view." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Registered</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.map((p) => {
                  const isAdminUser = users.data?.admins.has(p.id) ?? false;
                  const isSelf = p.id === user?.id;
                  const locked = isAdminUser || isSelf;
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium">{p.email}</p>
                        <p className="text-xs text-muted">{p.display_name ?? 'No name'}{isAdminUser && ' · Administrator'}</p>
                      </td>
                      <td className="px-4 py-3 text-muted">{formatDate(p.created_at)}</td>
                      <td className="px-4 py-3">
                        <Badge tone={TONE[p.status]}>{LABEL[p.status]}</Badge>
                        {p.status === 'rejected' && p.rejection_reason && <p className="mt-1 max-w-xs truncate text-xs text-muted" title={p.rejection_reason}>{p.rejection_reason}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          {(p.status === 'pending_approval' || p.status === 'rejected') && (
                            <Button size="sm" onClick={() => void act(p, 'approved', 'Account approved.')} disabled={setStatus.isPending}><Check className="h-3.5 w-3.5" /> Approve</Button>
                          )}
                          {p.status === 'pending_approval' && (
                            <Button size="sm" variant="outline" onClick={() => { setRejectTarget(p); setReason(''); }} disabled={locked}><X className="h-3.5 w-3.5" /> Reject</Button>
                          )}
                          {p.status === 'approved' && (
                            <Button size="sm" variant="outline" onClick={() => void act(p, 'suspended', 'Account suspended.')} disabled={locked || setStatus.isPending}><Pause className="h-3.5 w-3.5" /> Suspend</Button>
                          )}
                          {p.status === 'suspended' && (
                            <Button size="sm" variant="outline" onClick={() => void act(p, 'approved', 'Account reactivated.')} disabled={setStatus.isPending}><Play className="h-3.5 w-3.5" /> Reactivate</Button>
                          )}
                          <Button size="sm" variant="danger" onClick={() => setDeleteTarget(p)} disabled={locked} aria-label={`Delete ${p.email}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title="Reject registration"
        footer={<><Button variant="ghost" onClick={() => setRejectTarget(null)}>Cancel</Button><Button variant="danger" onClick={confirmReject} loading={setStatus.isPending}>Reject account</Button></>}
      >
        <p className="mb-3 text-sm text-muted">{rejectTarget?.email} will see that their registration was not approved. You can add a reason they will see.</p>
        <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Optional reason" aria-label="Rejection reason" />
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete account?"
        footer={<><Button variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</Button><Button variant="danger" onClick={() => deleteTarget && del.mutate(deleteTarget.id)} loading={del.isPending}>Delete permanently</Button></>}
      >
        <p className="text-sm text-muted">
          This permanently deletes <span className="font-semibold text-ink">{deleteTarget?.email}</span>, together with all of their projects, videos and clips. This cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
