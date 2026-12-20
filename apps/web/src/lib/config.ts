export interface AppConfig {
  apiUrl: string;
  mock: boolean;
}

/**
 * Production: /config.json is written by CDK with the real API URL (one build, any environment).
 * Local dev: VITE_API_URL, or VITE_MOCK=1 for a self-contained mock pipeline.
 */
export async function loadConfig(): Promise<AppConfig> {
  if (import.meta.env.VITE_MOCK === '1') return { apiUrl: '', mock: true };

  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { apiUrl?: string };
      if (json.apiUrl) return { apiUrl: json.apiUrl.replace(/\/$/, ''), mock: false };
    }
  } catch {
    /* dev server returns index.html for unknown paths: fall through */
  }

  const apiUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (!apiUrl) throw new Error('No API configured. Set VITE_API_URL, or run with VITE_MOCK=1.');
  return { apiUrl: apiUrl.replace(/\/$/, ''), mock: false };
}
