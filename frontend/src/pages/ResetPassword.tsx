import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, ErrorBanner, Field, FullPageSpinner, Input } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';
import { fieldErrors, friendlyAuthError, resetSchema } from '@/lib/validation';
import { errorMessage } from '@/lib/api';
import { useToast } from '@/components/Toast';

export default function ResetPassword() {
  const { user, loading, updatePassword, profile } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <FullPageSpinner />;

  if (!user) {
    return (
      <AuthLayout
        title="Reset link expired"
        subtitle="This password reset link is invalid or has expired. Request a new one."
        footer={<Link to="/login" className="font-semibold text-accent hover:underline">Back to log in</Link>}
      >
        <Link to="/forgot-password" className="block">
          <Button className="w-full" size="lg">Request a new link</Button>
        </Link>
      </AuthLayout>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const errs = fieldErrors(resetSchema, { password, confirm });
    setErrors(errs ?? {});
    if (errs) return;
    setBusy(true);
    try {
      await updatePassword(password);
      toast.success('Password updated.');
      navigate(profile?.status === 'approved' ? '/dashboard' : '/pending');
    } catch (err) {
      setFormError(friendlyAuthError(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Choose a new password" subtitle="Pick something strong that you don't use elsewhere.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner message={formError} />
        <Field label="New password" htmlFor="password" error={errors.password} hint="At least 10 characters, with a letter and a number.">
          <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!errors.password} />
        </Field>
        <Field label="Confirm new password" htmlFor="confirm" error={errors.confirm}>
          <Input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!errors.confirm} />
        </Field>
        <Button type="submit" loading={busy} className="w-full" size="lg">Update password</Button>
      </form>
    </AuthLayout>
  );
}
