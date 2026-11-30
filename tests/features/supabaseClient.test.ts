import { describe, expect, it } from 'vitest';
import {
  isPublicSupabaseKey,
  resolveSupabasePublicConfig,
} from '../../src/services/supabase/client';

function jwtWithRole(role: string): string {
  const header = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({ role }));
  return `${header}.${payload}.`;
}

describe('Supabase browser configuration', () => {
  it('accepts a modern publishable key and normalizes the project URL', () => {
    expect(resolveSupabasePublicConfig(
      ' https://example.supabase.co/ ',
      ' sb_publishable_test_key ',
    )).toEqual({
      url: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_test_key',
    });
  });

  it('accepts a legacy anon JWT for projects that have not migrated API keys', () => {
    const anonKey = jwtWithRole('anon');
    expect(isPublicSupabaseKey(anonKey)).toBe(true);
    expect(resolveSupabasePublicConfig('https://example.supabase.co', anonKey)?.publishableKey)
      .toBe(anonKey);
  });

  it('rejects a service-role JWT before it can enter the browser bundle', () => {
    expect(isPublicSupabaseKey(jwtWithRole('service_role'))).toBe(false);
    expect(resolveSupabasePublicConfig(
      'https://example.supabase.co',
      jwtWithRole('service_role'),
    )).toBeNull();
  });

  it('rejects Supabase secret keys and incomplete configuration', () => {
    expect(isPublicSupabaseKey('sb_secret_test_key')).toBe(false);
    expect(resolveSupabasePublicConfig('https://example.supabase.co', '')).toBeNull();
    expect(resolveSupabasePublicConfig('', 'sb_publishable_test_key')).toBeNull();
  });

  it('rejects unsafe or credential-bearing project URLs', () => {
    expect(resolveSupabasePublicConfig('javascript:alert(1)', 'sb_publishable_test_key')).toBeNull();
    expect(resolveSupabasePublicConfig(
      'https://user:password@example.supabase.co',
      'sb_publishable_test_key',
    )).toBeNull();
  });
});
