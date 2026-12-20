import { randomUUID } from 'node:crypto';
import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { SendTaskSuccessCommand, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { Unit, applyConfirmation, type PublicRecipe } from '@andaaz/core';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { s3, sfn } from '../lib/clients';
import { env, keys } from '../lib/env';
import { createRecipe, getRecipe, patchRecipe } from '../lib/store';

const UPLOAD_TTL_SEC = 15 * 60;
const MAX_FRAMES_PER_WINDOW = 6;
const VIDEO_TYPES = /^(video\/(mp4|quicktime|webm|x-matroska)|audio\/(mpeg|mp4|wav|x-wav|webm|ogg|flac))$/;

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
    z.object({ filename: z.string().min(1).max(200), contentType: z.string().regex(VIDEO_TYPES, 'Unsupported file type') }),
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
  await patchRecipe(id, { status: 'uploaded' });
  await sfn.send(
    new StartExecutionCommand({ stateMachineArn: env.stateMachineArn, name: `recipe-${id}`, input: JSON.stringify({ recipeId: id }) }),
  );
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
  await patchRecipe(id, { status: 'analyzing' }, ['taskToken']);
  await sfn.send(new SendTaskSuccessCommand({ taskToken: record.taskToken, output: JSON.stringify({ ok: true }) }));
  return json(202, { id, status: 'analyzing' });
};

/* POST /recipes/{id}/confirm  { ingredientId, low, high, unit } */
const confirm: Handler = async (event, id) => {
  const body = parseBody(event, z.object({ ingredientId: z.string(), low: z.number().positive(), high: z.number().positive(), unit: Unit }));
  const record = await mustGet(id);
  if (record.status !== 'done' || !record.recipe) throw new HttpError(409, 'Recipe is not ready');
  try {
    const recipe = applyConfirmation(record.recipe, body.ingredientId, body);
    await patchRecipe(id, { recipe });
    return json(200, { recipe });
  } catch (err) {
    throw new HttpError(404, err instanceof Error ? err.message : 'Unknown ingredient');
  }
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
