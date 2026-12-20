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
  upload(url: string, body: Blob, contentType: string, onProgress?: (pct: number) => void): Promise<void>;
  start(id: string): Promise<void>;
  get(id: string): Promise<PublicRecipe>;
  frameUrls(id: string, windowId: string, count: number): Promise<string[]>;
  framesReady(id: string): Promise<void>;
  confirm(id: string, ingredientId: string, choice: Choice): Promise<void>;
  readonly mock: boolean;
}

async function request<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

function putWithProgress(url: string, body: Blob, contentType: string, onProgress?: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Upload failed (network error)'));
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
  cached ??= loadConfig().then((c) => (c.mock ? createMockApi() : createHttpApi(c.apiUrl)));
  return cached;
}
