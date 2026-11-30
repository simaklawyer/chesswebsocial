interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  /** Recommended Supabase browser key. It is intentionally public. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Legacy public key name supported for older Supabase projects. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_PLATFORM?: 'dev' | 'yandex' | 'vk';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
