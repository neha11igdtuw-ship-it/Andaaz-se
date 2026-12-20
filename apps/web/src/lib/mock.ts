import { SAMPLE_RECIPE, applyConfirmation, type PublicRecipe, type Recipe, type RecipeStatus, type Window } from '@andaaz/core';
import type { Api } from './api';

const WINDOWS: Window[] = [
  { id: 'w1', startSec: 18, endSec: 27, phrases: ['acha sa'] },
  { id: 'w2', startSec: 66, endSec: 75, phrases: ['thoda sa'] },
];

/** Time-driven stand-in for the real pipeline, so the UI can be built and demoed without AWS. */
export function createMockApi(): Api {
  const jobs = new Map<string, { startedAt: number; framesAt?: number; recipe: Recipe; filename: string }>();

  // [status, seconds it lasts]. "awaiting_frames" lasts until framesReady() is called.
  const TIMELINE: Array<[RecipeStatus, number]> = [
    ['transcribing', 2.5],
    ['planning', 1],
    ['drafting', 2],
    ['awaiting_frames', Infinity],
  ];
  const AFTER_FRAMES: Array<[RecipeStatus, number]> = [
    ['analyzing', 2.5],
    ['assembling', 1],
  ];

  function statusOf(job: { startedAt: number; framesAt?: number }): RecipeStatus {
    const t = (Date.now() - job.startedAt) / 1000;
    let acc = 0;
    for (const [status, len] of TIMELINE) {
      if (status === 'awaiting_frames' && job.framesAt === undefined) return status;
      if (status === 'awaiting_frames') break;
      acc += len;
      if (t < acc) return status;
    }
    const since = (Date.now() - (job.framesAt as number)) / 1000;
    let a = 0;
    for (const [status, len] of AFTER_FRAMES) {
      a += len;
      if (since < a) return status;
    }
    return 'done';
  }

  return {
    mock: true,
    async createRecipe(filename) {
      const id = crypto.randomUUID();
      jobs.set(id, { startedAt: 0, recipe: structuredClone(SAMPLE_RECIPE), filename });
      return { id, uploadUrl: 'mock://upload' };
    },
    async upload(_url, _body, _type, onProgress) {
      for (const pct of [20, 55, 100]) {
        onProgress?.(pct);
        await new Promise((r) => setTimeout(r, 250));
      }
    },
    async start(id) {
      const job = jobs.get(id);
      if (job) job.startedAt = Date.now();
    },
    async get(id): Promise<PublicRecipe> {
      const job = jobs.get(id);
      if (!job) throw new Error('Recipe not found');
      const status = statusOf(job);
      const now = new Date().toISOString();
      return {
        id,
        status,
        filename: job.filename,
        createdAt: now,
        updatedAt: now,
        windows: status === 'transcribing' || status === 'planning' ? undefined : WINDOWS,
        recipe: status === 'done' ? job.recipe : undefined,
      };
    },
    async frameUrls(_id, _windowId, count) {
      return Array.from({ length: count }, (_, i) => `mock://frame/${i}`);
    },
    async framesReady(id) {
      const job = jobs.get(id);
      if (job) job.framesAt = Date.now();
    },
    async confirm(id, ingredientId, choice) {
      const job = jobs.get(id);
      if (job) job.recipe = applyConfirmation(job.recipe, ingredientId, choice);
    },
  };
}
