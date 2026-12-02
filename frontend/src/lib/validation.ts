import { z } from 'zod';

export const emailSchema = z.string().trim().min(1, 'Enter your email address').email('Enter a valid email address');

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .regex(/[a-zA-Z]/, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');

/** Returns a map of field -> first error message. */
export function fieldErrors<T extends z.ZodTypeAny>(schema: T, value: unknown): Record<string, string> | null {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1, 'Enter your password') });

export const registerSchema = z
  .object({
    email: emailSchema,
    displayName: z.string().trim().max(80, 'Keep your name under 80 characters').optional(),
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { path: ['confirm'], message: 'Passwords do not match' });

export const resetSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((d) => d.password === d.confirm, { path: ['confirm'], message: 'Passwords do not match' });

/** Turns Supabase auth errors into clear, friendly messages. */
export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Incorrect email or password.';
  if (m.includes('email not confirmed')) return 'Please verify your email first. Check your inbox for the confirmation link.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'An account with this email already exists. Try logging in instead.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Too many attempts. Please wait a few minutes and try again.';
  if (m.includes('weak') || m.includes('password should')) return 'That password is too weak. Use a longer, less common password.';
  if (m.includes('same password')) return 'Choose a password different from your current one.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Network problem. Check your connection and try again.';
  return message;
}
