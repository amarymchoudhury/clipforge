/** Public, build-time configuration (Vite injects VITE_* values). Contains no secrets. */
const raw = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  apiUrl: import.meta.env.VITE_API_URL as string | undefined,
};

export const missingEnv: string[] = [];
if (!raw.supabaseUrl) missingEnv.push('VITE_SUPABASE_URL');
if (!raw.supabaseAnonKey) missingEnv.push('VITE_SUPABASE_ANON_KEY');
if (!raw.apiUrl) missingEnv.push('VITE_API_URL');

export const isConfigured = missingEnv.length === 0;

export const env = {
  supabaseUrl: raw.supabaseUrl ?? 'http://localhost:54321',
  supabaseAnonKey: raw.supabaseAnonKey ?? 'missing-anon-key',
  apiUrl: (raw.apiUrl ?? '').replace(/\/+$/, ''),
  /** Where Supabase emails (confirmation, reset) should send people back to. */
  siteUrl: `${window.location.origin}${import.meta.env.BASE_URL}`,
};
