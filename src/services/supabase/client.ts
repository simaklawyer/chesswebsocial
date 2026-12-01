import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
}

/**
 * A browser key is deliberately public, but a secret/service-role key is never
 * acceptable here. Legacy anon JWTs and modern sb_publishable_ keys are supported.
 */
export function isPublicSupabaseKey(key: string): boolean {
  const value = key.trim();
  if (!value || value.startsWith('sb_secret_')) return false;
  if (value.startsWith('sb_publishable_')) return true;

  const segments = value.split('.');
  if (segments.length === 3 && segments[1]) {
    try {
      const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
      const claims = JSON.parse(decoded) as { role?: unknown };
      if (typeof claims.role === 'string') return claims.role === 'anon';
    } catch {
      // A non-JWT legacy public key can still be passed through to Supabase.
    }
  }

  return true;
}

/** Validate public browser configuration without throwing during local-only development. */
export function resolveSupabasePublicConfig(
  urlValue: unknown,
  keyValue: unknown,
): SupabasePublicConfig | null {
  if (typeof urlValue !== 'string' || typeof keyValue !== 'string') return null;
  const url = urlValue.trim();
  const publishableKey = keyValue.trim();
  if (!url || !isPublicSupabaseKey(publishableKey)) return null;

  try {
    const parsed = new URL(url);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
  } catch {
    return null;
  }

  return { url: url.replace(/\/$/, ''), publishableKey };
}

const config = resolveSupabasePublicConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY,
);

let client: SupabaseClient | null = config
  ? createClient(config.url, config.publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

export class SupabaseNotConfiguredError extends Error {
  constructor() {
    super('Онлайн-режим не настроен: добавьте VITE_SUPABASE_URL и VITE_SUPABASE_PUBLISHABLE_KEY в переменные окружения сборки.');
    this.name = 'SupabaseNotConfiguredError';
  }
}

export function isSupabaseConfigured(): boolean {
  return client !== null;
}

export function getOptionalSupabaseClient(): SupabaseClient | null {
  return client;
}

export function getSupabaseClient(): SupabaseClient {
  if (!client) throw new SupabaseNotConfiguredError();
  return client;
}

/** Injection seam for tests and explicitly isolated clients; never reads service-role credentials. */
export function setSupabaseClientForTests(next: SupabaseClient | null): void {
  client = next;
}
