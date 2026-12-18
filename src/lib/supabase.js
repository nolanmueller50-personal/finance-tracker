import { createClient } from '@supabase/supabase-js';

// Only the public (publishable / anon) key belongs here. Row Level Security in the
// database keeps each user's data private. Never put the service_role key in this app.
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const configured = Boolean(url && key);

export const supabase = configured
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

/** Throw on Supabase errors so callers can use try/catch. */
export function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

/** Supabase returns at most 1000 rows per request; page through everything. */
export async function fetchAll(makeQuery, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const page = check(await makeQuery().range(from, from + pageSize - 1));
    out.push(...page);
    if (page.length < pageSize) return out;
  }
}

/** Split large inserts so a single request never gets too big. */
export async function inChunks(rows, size, fn) {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(...((await fn(rows.slice(i, i + size))) || []));
  return out;
}
