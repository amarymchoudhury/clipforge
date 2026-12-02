/**
 * Creates (or promotes) the first administrator.
 *
 *   BOOTSTRAP_ADMIN_EMAIL=you@example.com npm run bootstrap-admin
 *
 * The account must already exist: register it in the app first (and verify the email), then run this once.
 * It marks the profile APPROVED and inserts the admin_roles row using the service role key. Nothing in the
 * browser can do this, so ordinary users can never grant themselves administrator permissions.
 */
import { config } from '../config.ts';
import { pool } from '../supabase.ts';

async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL ?? config.BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (!email) {
    console.error('Set BOOTSTRAP_ADMIN_EMAIL to the email address of the account that should become administrator.');
    process.exit(1);
  }
  const rows = (await pool.query<{ id: string; status: string }>('select id, status from public.profiles where email = $1', [email])).rows;
  const profile = rows[0];
  if (!profile) {
    console.error(`No account with email ${email} exists yet. Register it in the app first, confirm the email, then run this again.`);
    process.exit(1);
  }
  await pool.query(`update public.profiles set status = 'approved', reviewed_at = now(), rejection_reason = null where id = $1`, [profile.id]);
  await pool.query('insert into public.admin_roles (user_id) values ($1) on conflict (user_id) do nothing', [profile.id]);
  console.log(`Done. ${email} is now an approved administrator. Log in and open the Admin page.`);
  await pool.end();
}

main().catch((e) => {
  console.error('Bootstrap failed:', e.message);
  process.exit(1);
});
