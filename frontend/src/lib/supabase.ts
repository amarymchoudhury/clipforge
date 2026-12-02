import { createClient } from '@supabase/supabase-js';
import { env } from './env';

// PKCE keeps auth codes in the query string instead of the URL hash, which
// would otherwise collide with HashRouter on GitHub Pages.
export const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey, {
  auth: {
    flowType: 'pkce',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
