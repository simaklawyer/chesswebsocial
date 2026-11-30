import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabasePublicConfig {
  url: string;
  anonKey: string;
}

/** Validate public browser configuration without throwing during local-only development. */
export function resolveSupabasePublicConfig(
  urlValue: unknown,
  keyValue: unknown,
): SupabasePublicConfig | null {
  if (typeof urlValue !== 'string' || typeof keyValue !== 'string') return null;
  const url = urlValue.trim();
  const anonKey = keyValue.trim();
  if (!url || !anonKey) return null;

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

  return { url: url.replace(/\/$/, ''), anonKey };
}

const config = resolveSupabasePublicConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);

let client: SupabaseClient | null = config
  ? createClient(config.url, config.anonKey, {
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
    super('Онлайн-режим не настроен: добавьте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY в переменные окружения сборки.');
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
