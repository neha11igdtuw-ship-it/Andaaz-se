import { randomUUID } from 'node:crypto';
import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { SendTaskSuccessCommand, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { Unit, applyConfirmation, type PublicRecipe } from '@andaaz/core';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { s3, sfn } from '../lib/clients';
import { env, keys } from '../lib/env';
import { objectSize } from '../lib/objects';
import { StatusConflictError, createRecipe, getRecipe, patchRecipe } from '../lib/store';

const UPLOAD_TTL_SEC = 15 * 60;
const MAX_FRAMES_PER_WINDOW = 6;
// Containers Amazon Transcribe accepts: MP4, WebM, MP3, M4A, WAV, Ogg, FLAC.
const MEDIA_TYPES = /^(video\/(mp4|webm)|audio\/(mpeg|mp4|wav|x-wav|webm|ogg|flac))$/;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const json = (status: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode: status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

function parseBody<T>(event: APIGatewayProxyEventV2, schema: z.ZodType<T, any, any>): T {
  let raw: unknown;
  try {
    raw = event.body ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body) : {};
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return parsed.data;
}

async function mustGet(id: string) {
  const record = await getRecipe(id);
  if (!record) throw new HttpError(404, 'Recipe not found');
  return record;
}

/** What the browser is allowed to see: never the task token. */
function publicView(record: Awaited<ReturnType<typeof mustGet>>, videoUrl?: string): PublicRecipe {
  const { taskToken: _token, ttl: _ttl, draft: _draft, videoKey: _key, ...rest } = record;
  return { ...rest, videoUrl };
}

type Handler = (event: APIGatewayProxyEventV2, id: string) => Promise<APIGatewayProxyResultV2>;

/* POST /recipes */
const create = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const body = parseBody(
    event,
    z.object({ filename: z.string().min(1).max(200), contentType: z.string().regex(MEDIA_TYPES, 'Unsupported file type. Use MP4, WebM, MP3, M4A, WAV, Ogg or FLAC.') }),
  );
  const id = randomUUID();
  const key = keys.video(id, body.filename);
  await createRecipe(id, body.filename, key);
  const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: env.bucket, Key: key, ContentType: body.contentType }), {
    expiresIn: UPLOAD_TTL_SEC,
  });
  return json(201, { id, uploadUrl });
};

/* POST /recipes/{id}/start */
const start: Handler = async (_event, id) => {
  const record = await mustGet(id);
  if (record.status !== 'created') throw new HttpError(409, `Already ${record.status}`);

  // Refuse to start on a missing or oversized upload: it would only fail later, at cost.
  const size = await objectSize(record.videoKey);
  if (size === undefined) throw new HttpError(400, 'The upload has not finished. Please try again.');
  if (size > MAX_VIDEO_BYTES) throw new HttpError(413, 'That file is too large (limit 200 MB).');

  // Only one caller can move created -> uploaded.
  try {
    await patchRecipe(id, { status: 'uploaded' }, [], { onlyFrom: ['created'] });
  } catch (err) {
    if (err instanceof StatusConflictError) throw new HttpError(409, 'Already started');
    throw err;
  }

  try {
    await sfn.send(
      new StartExecutionCommand({ stateMachineArn: env.stateMachineArn, name: `recipe-${id}`, input: JSON.stringify({ recipeId: id }) }),
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'ExecutionAlreadyExists') return json(202, { id, status: 'uploaded' });
    // Do not strand the recipe: let the client retry.
    await patchRecipe(id, { status: 'created' }, [], { onlyFrom: ['uploaded'] }).catch(() => undefined);
    throw err;
  }
  return json(202, { id, status: 'uploaded' });
};

/* GET /recipes/{id} */
const get: Handler = async (_event, id) => {
  const record = await mustGet(id);
  const videoUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: env.bucket, Key: record.videoKey }), { expiresIn: UPLOAD_TTL_SEC });
  return json(200, publicView(record, videoUrl));
};

/* POST /recipes/{id}/frames  { windowId, count } -> presigned PUT urls */
const frameUrls: Handler = async (event, id) => {
  const body = parseBody(event, z.object({ windowId: z.string().min(1), count: z.number().int().min(1).max(MAX_FRAMES_PER_WINDOW) }));
  const record = await mustGet(id);
  if (record.status !== 'awaiting_frames') throw new HttpError(409, 'Not waiting for frames');
  if (!record.windows?.some((w) => w.id === body.windowId)) throw new HttpError(404, 'Unknown window');
  const urls = await Promise.all(
    Array.from({ length: body.count }, (_, i) =>
      getSignedUrl(s3, new PutObjectCommand({ Bucket: env.bucket, Key: keys.frame(id, body.windowId, i), ContentType: 'image/jpeg' }), {
        expiresIn: UPLOAD_TTL_SEC,
      }),
    ),
  );
  return json(200, { urls });
};

/* POST /recipes/{id}/frames-ready -> resume the state machine */
const framesReady: Handler = async (_event, id) => {
  const record = await mustGet(id);
  if (record.status !== 'awaiting_frames' || !record.taskToken) throw new HttpError(409, 'Not waiting for frames');

  // Claim the token: only one concurrent caller gets past this.
  try {
    await patchRecipe(id, { status: 'analyzing' }, ['taskToken'], { onlyFrom: ['awaiting_frames'] });
  } catch (err) {
    if (err instanceof StatusConflictError) throw new HttpError(409, 'Already resumed');
    throw err;
  }

  try {
    await sfn.send(new SendTaskSuccessCommand({ taskToken: record.taskToken, output: JSON.stringify({ ok: true }) }));
  } catch (err) {
    // The execution did not resume: put the token back so the client can retry, unless it is dead (timed out).
    const dead = err instanceof Error && ['TaskTimedOut', 'TaskDoesNotExist', 'InvalidToken'].includes(err.name);
    if (dead) {
      await patchRecipe(id, { status: 'failed', error: 'Processing timed out waiting for the video frames. Please try again.' }).catch(() => undefined);
      throw new HttpError(410, 'Processing already timed out');
    }
    await patchRecipe(id, { status: 'awaiting_frames', taskToken: record.taskToken }, [], { onlyFrom: ['analyzing'] }).catch(() => undefined);
    throw err;
  }
  return json(202, { id, status: 'analyzing' });
};

/* POST /recipes/{id}/confirm  { ingredientId, low, high, unit } */
const MAX_AMOUNT = 1000;
const confirm: Handler = async (event, id) => {
  const body = parseBody(
    event,
    z
      .object({
        ingredientId: z.string().max(200),
        low: z.number().positive().max(MAX_AMOUNT),
        high: z.number().positive().max(MAX_AMOUNT),
        unit: Unit,
      })
      .refine((b) => b.low <= b.high, { message: 'low must not exceed high' }),
  );

  // Two quick taps on different ingredients must not overwrite each other: retry on a lost race.
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = await mustGet(id);
    if (record.status !== 'done' || !record.recipe) throw new HttpError(409, 'Recipe is not ready');
    let recipe;
    try {
      recipe = applyConfirmation(record.recipe, body.ingredientId, body);
    } catch {
      throw new HttpError(404, 'Unknown ingredient');
    }
    try {
      await patchRecipe(id, { recipe }, [], { onlyFrom: ['done'], ifUpdatedAt: record.updatedAt });
      return json(200, { recipe });
    } catch (err) {
      if (!(err instanceof StatusConflictError)) throw err;
    }
  }
  throw new HttpError(409, 'Please try again');
};

const ROUTES: Record<string, Handler | ((e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyResultV2>)> = {
  'POST /recipes': create,
  'POST /recipes/{id}/start': start,
  'GET /recipes/{id}': get,
  'POST /recipes/{id}/frames': frameUrls,
  'POST /recipes/{id}/frames-ready': framesReady,
  'POST /recipes/{id}/confirm': confirm,
};

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  try {
    const route = ROUTES[event.routeKey];
    if (!route) throw new HttpError(404, 'Not found');
    const id = event.pathParameters?.id ?? '';
    return await (route as Handler)(event, id);
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error(err);
    return json(500, { error: 'Internal error' });
  }
}
