/**
 * Start-up check that the database has been migrated far enough for this version of the backend.
 * A missing migration otherwise shows up later as confusing "column does not exist" job failures.
 */
/** table.column pairs added by migrations; the value is the migration file that adds them. */
export const REQUIRED_COLUMNS: Record<string, string> = {
  'processing_jobs.options': '0004_exports.sql',
  'exports.id': '0004_exports.sql',
  'generated_clips.keywords': '0005_clip_keywords.sql',
  'exports.heartbeat_at': '0006_hardening.sql',
  'generated_clips.analysis': '0007_clip_intelligence.sql',
  'projects.analysis_summary': '0007_clip_intelligence.sql',
  'projects.progress_detail': '0007_clip_intelligence.sql',
  'processing_jobs.detail': '0007_clip_intelligence.sql',
};

/** Returns the migration files that still need to be run, given the columns that exist (as "table.column"). */
export function missingMigrations(existing: Iterable<string>): string[] {
  const have = new Set(existing);
  const files = new Set<string>();
  for (const [col, file] of Object.entries(REQUIRED_COLUMNS)) if (!have.has(col)) files.add(file);
  return [...files].sort();
}

export async function findMissingMigrations(): Promise<string[]> {
  const { query } = await import('./supabase.ts'); // loaded lazily so the pure helpers above can be unit-tested without a database
  const rows = await query<{ c: string }>(
    `select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public'`,
  );
  return missingMigrations(rows.map((r) => r.c));
}
