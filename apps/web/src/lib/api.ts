import type { PublicRecipe, Unit } from '@andaaz/core';
import { loadConfig } from './config';
import { createMockApi } from './mock';

export interface Choice {
  low: number;
  high: number;
  unit: Unit;
}

/** Everything the UI needs from a backend. The mock and the real HTTP client both implement it. */
export interface Api {
  createRecipe(filename: string, contentType: string): Promise<{ id: string; uploadUrl: string }>;
  upload(url: string, body: Blob, contentType: string, onProgress?: (pct: number) => void, signal?: AbortSignal): Promise<void>;
  start(id: string): Promise<void>;
  get(id: string): Promise<PublicRecipe>;
  frameUrls(id: string, windowId: string, count: number): Promise<string[]>;
  framesReady(id: string): Promise<void>;
  confirm(id: string, ingredientId: string, choice: Choice): Promise<void>;
  readonly mock: boolean;
}

const REQUEST_TIMEOUT_MS = 20_000;

async function request<T>(base: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    // Only send a content-type when there is a body: it avoids a needless CORS preflight on GETs.
    headers: init.body ? { 'content-type': 'application/json', ...(init.headers ?? {}) } : init.headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* an HTML error page from a gateway or CDN: reported below by status */
  }
  if (!res.ok) {
    const message = (data as { error?: string }).error;
    throw new Error(message ?? `The server returned an error (${res.status}). Please try again.`);
  }
  return data as T;
}

function putWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Upload failed (network error)'));
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

function createHttpApi(base: string): Api {
  const post = <T>(path: string, body?: unknown) => request<T>(base, path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
  return {
    mock: false,
    createRecipe: (filename, contentType) => post('/recipes', { filename, contentType }),
    upload: putWithProgress,
    start: async (id) => void (await post(`/recipes/${id}/start`)),
    get: (id) => request<PublicRecipe>(base, `/recipes/${id}`),
    frameUrls: async (id, windowId, count) => (await post<{ urls: string[] }>(`/recipes/${id}/frames`, { windowId, count })).urls,
    framesReady: async (id) => void (await post(`/recipes/${id}/frames-ready`)),
    confirm: async (id, ingredientId, choice) => void (await post(`/recipes/${id}/confirm`, { ingredientId, ...choice })),
  };
}

let cached: Promise<Api> | undefined;

export function getApi(): Promise<Api> {
  cached ??= loadConfig()
    .then((c) => (c.mock ? createMockApi() : createHttpApi(c.apiUrl)))
    .catch((err) => {
      cached = undefined; // allow a retry instead of failing until reload
      throw err;
    });
  return cached;
}
