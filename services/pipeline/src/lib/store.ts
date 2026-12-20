import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { Recipe, RecipeDraft, RecipeStatus, SegmentAnalysis, Window } from '@andaaz/core';
import { ddb } from './clients';
import { env } from './env';

/**
 * Single-table layout:
 *   pk = RECIPE#<id>, sk = META        one record per recipe
 *   pk = RECIPE#<id>, sk = SEG#<wid>   one analysed window each
 * New item types (users, collections, ...) get their own pk/sk prefixes.
 */
export interface RecipeRecord {
  id: string;
  status: RecipeStatus;
  filename: string;
  videoKey: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
  durationSec?: number;
  windows?: Window[];
  draft?: RecipeDraft;
  recipe?: Recipe;
  /** Step Functions task token while waiting for the browser to upload frames. */
  taskToken?: string;
  ttl: number;
}

const pk = (id: string) => `RECIPE#${id}`;
const THIRTY_DAYS_SEC = 30 * 24 * 3600;

export async function createRecipe(id: string, filename: string, videoKey: string): Promise<RecipeRecord> {
  const now = new Date().toISOString();
  const record: RecipeRecord = {
    id,
    status: 'created',
    filename,
    videoKey,
    createdAt: now,
    updatedAt: now,
    ttl: Math.floor(Date.now() / 1000) + THIRTY_DAYS_SEC,
  };
  await ddb.send(
    new PutCommand({ TableName: env.table, Item: { pk: pk(id), sk: 'META', ...record }, ConditionExpression: 'attribute_not_exists(pk)' }),
  );
  return record;
}

export async function getRecipe(id: string): Promise<RecipeRecord | undefined> {
  const res = await ddb.send(new GetCommand({ TableName: env.table, Key: { pk: pk(id), sk: 'META' } }));
  if (!res.Item) return undefined;
  const { pk: _pk, sk: _sk, ...record } = res.Item;
  return record as RecipeRecord;
}

export async function patchRecipe(id: string, patch: Partial<Omit<RecipeRecord, 'id'>>, removeKeys: Array<keyof RecipeRecord> = []): Promise<void> {
  const entries = Object.entries({ ...patch, updatedAt: new Date().toISOString() }).filter(([, v]) => v !== undefined);
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets = entries.map(([k, v], i) => {
    names[`#k${i}`] = k;
    values[`:v${i}`] = v;
    return `#k${i} = :v${i}`;
  });
  const removes = removeKeys.map((k, i) => {
    names[`#r${i}`] = k;
    return `#r${i}`;
  });
  const expression = `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`;
  await ddb.send(
    new UpdateCommand({
      TableName: env.table,
      Key: { pk: pk(id), sk: 'META' },
      UpdateExpression: expression,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ConditionExpression: 'attribute_exists(pk)',
    }),
  );
}

export async function putSegment(id: string, segment: SegmentAnalysis): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      Item: { pk: pk(id), sk: `SEG#${segment.windowId}`, ttl: Math.floor(Date.now() / 1000) + THIRTY_DAYS_SEC, ...segment },
    }),
  );
}

export async function listSegments(id: string): Promise<SegmentAnalysis[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :sk)',
      ExpressionAttributeValues: { ':pk': pk(id), ':sk': 'SEG#' },
    }),
  );
  return (res.Items ?? []).map(({ pk: _pk, sk: _sk, ttl: _ttl, ...seg }) => seg as SegmentAnalysis);
}
