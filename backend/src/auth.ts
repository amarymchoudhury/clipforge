import type { NextFunction, Request, Response } from 'express';
import { admin, query } from './supabase.ts';
import { UserError } from './log.ts';

export interface AuthedRequest extends Request {
  userId: string;
  email: string;
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  return h.slice(7).trim() || null;
}

/**
 * Verifies the Supabase access token with the Auth server (so revoked/expired tokens are rejected),
 * then loads the account status from the database. Only APPROVED accounts get through.
 */
export async function requireApproved(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = bearer(req);
    if (!token) throw new UserError('Please log in to continue.', 401, 'unauthenticated');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) throw new UserError('Your session has expired. Please log in again.', 401, 'unauthenticated');

    const rows = await query<{ status: string }>('select status from public.profiles where id = $1', [data.user.id]);
    const status = rows[0]?.status;
    if (status !== 'approved') {
      throw new UserError(
        status === 'pending_approval' ? 'Your account is still waiting for approval.' : 'Your account does not have access.',
        403,
        'not_approved',
      );
    }
    (req as AuthedRequest).userId = data.user.id;
    (req as AuthedRequest).email = data.user.email ?? '';
    next();
  } catch (e) {
    next(e);
  }
}

/** Must be chained AFTER requireApproved. Checks the admin_roles table server-side. */
export async function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  try {
    const uid = (req as AuthedRequest).userId;
    const rows = await query('select 1 from public.admin_roles where user_id = $1', [uid]);
    if (rows.length === 0) throw new UserError('Administrator access required.', 403, 'forbidden');
    next();
  } catch (e) {
    next(e);
  }
}

export const uid = (req: Request) => (req as AuthedRequest).userId;
