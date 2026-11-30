import { createClient } from '@supabase/supabase-js';
import { legacyCrmConfig } from './cacador-legacy-config';

// Resolve the authenticated principal from a trusted provider endpoint.
// Never trust an owner_id supplied by the browser.
export async function getCacadorUserId(headers: Headers): Promise<string | null> {
  const legacyToken = headers.get('x-nuvem-session');
  const legacy = legacyCrmConfig();
  if (legacyToken) {
    if (!legacy.key) return null;
    try {
      const response = await fetch(`${legacy.url}/auth/v1/user`, {
        headers: { apikey: legacy.key, Authorization: `Bearer ${legacyToken}` },
        signal: AbortSignal.timeout(8000), redirect: 'manual',
      });
      if (!response.ok) return null;
      const user: { id?: unknown } = await response.json();
      return typeof user.id === 'string' && user.id.length > 0 ? user.id : null;
    } catch { return null; }
  }
  const authorization = headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_PUBLISHABLE_KEY'];
  if (!url || !key) return null;
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const { data, error } = await client.auth.getUser(authorization.slice(7));
    return !error && data.user?.id ? data.user.id : null;
  } catch { return null; }
}

export async function verifyCacadorSession(headers: Headers) {
  return Boolean(await getCacadorUserId(headers));
}
