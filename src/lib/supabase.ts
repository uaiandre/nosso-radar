import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const REQUEST_TIMEOUT_MS = 15_000;
export const AUTH_STORAGE_KEY = 'nosso-radar-auth';

const PROJECT_HOST = /^[a-z0-9][a-z0-9-]{0,62}\.supabase\.co$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

export function validateSupabaseUrl(raw: string | undefined, allowLocal: boolean): string {
  if (!raw || !raw.trim()) throw new Error('VITE_SUPABASE_URL ausente.');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('VITE_SUPABASE_URL inválida.');
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('VITE_SUPABASE_URL deve ser só a origem do projeto, sem caminho, query ou credenciais.');
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (local) {
    if (!allowLocal) throw new Error('Supabase local só é permitido em desenvolvimento.');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Protocolo inválido para Supabase local.');
    return url.origin;
  }
  if (url.protocol !== 'https:' || url.port || !PROJECT_HOST.test(url.hostname)) {
    throw new Error('VITE_SUPABASE_URL deve ser https://<projeto>.supabase.co.');
  }
  return url.origin;
}

function decodeJwtRole(token: string): unknown {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return (JSON.parse(atob(padded)) as { role?: unknown }).role;
  } catch {
    return undefined;
  }
}

// Decoding here only rejects obviously wrong config; it is not authentication.
export function validatePublicKey(raw: string | undefined): string {
  const key = raw?.trim();
  if (!key) throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY ausente.');
  if (/^sb_secret_/i.test(key)) throw new Error('Chave secreta (sb_secret_) não pode ir para o cliente.');
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return key;
  const role = decodeJwtRole(key);
  if (role === 'anon') return key;
  if (role === 'service_role') throw new Error('Chave service_role não pode ir para o cliente.');
  throw new Error('Use a chave publishable (sb_publishable_…) ou a anon do projeto.');
}

export function withTimeout(baseFetch: typeof fetch, ms: number = REQUEST_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const timeout = AbortSignal.timeout(ms);
    const existing = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = existing ? AbortSignal.any([existing, timeout]) : timeout;
    return baseFetch(input, { ...init, signal });
  };
}

export interface SupabaseEnv { url?: string; key?: string; dev: boolean; }

export function createSupabase(env: SupabaseEnv): { client: SupabaseClient | null; error: string | null } {
  try {
    const url = validateSupabaseUrl(env.url, env.dev);
    const key = validatePublicKey(env.key);
    const client = createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: AUTH_STORAGE_KEY,
      },
      global: { fetch: withTimeout((...args) => fetch(...args)) },
    });
    return { client, error: null };
  } catch (error) {
    return { client: null, error: error instanceof Error ? error.message : 'Configuração do Supabase inválida.' };
  }
}

const created = createSupabase({
  url: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  key: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
  dev: Boolean(import.meta.env.DEV),
});

export const supabase: SupabaseClient | null = created.client;
export const configurationError: string | null = created.error;
