import { Router } from 'express';
import { z } from 'zod';
import { admin, query } from '../supabase.ts';
import { removePrefix } from '../storage.ts';
import { UserError } from '../log.ts';
import { uid } from '../auth.ts';

export const adminRouter = Router();

/** Permanently delete a user: storage files first, then the auth user (profiles and all data cascade from it). */
adminRouter.delete('/users/:id', async (req, res) => {
  const target = z.string().uuid().parse(req.params.id);
  if (target === uid(req)) throw new UserError('You cannot delete your own account.', 400);
  const isAdmin = await query('select 1 from public.admin_roles where user_id = $1', [target]);
  if (isAdmin.length > 0) throw new UserError('Administrator accounts cannot be deleted here.', 400);
  const exists = await query('select 1 from public.profiles where id = $1', [target]);
  if (exists.length === 0) throw new UserError('User not found.', 404);

  await removePrefix('originals', target);
  await removePrefix('clips', target);
  const { error } = await admin.auth.admin.deleteUser(target);
  if (error) throw new Error(`Could not delete the user: ${error.message}`);
  res.json({ ok: true });
});
