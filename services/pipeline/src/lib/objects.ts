import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { s3 } from './clients';
import { env } from './env';

export async function getJson<T>(key: string): Promise<T> {
  const res = await s3.send(new GetObjectCommand({ Bucket: env.bucket, Key: key }));
  const text = await res.Body!.transformToString();
  return JSON.parse(text) as T;
}

export async function putJson(key: string, value: unknown): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: env.bucket, Key: key, Body: JSON.stringify(value), ContentType: 'application/json' }));
}

export async function getBytes(key: string): Promise<Uint8Array> {
  const res = await s3.send(new GetObjectCommand({ Bucket: env.bucket, Key: key }));
  return res.Body!.transformToByteArray();
}

export async function listKeys(prefix: string, max = 10): Promise<string[]> {
  const res = await s3.send(new ListObjectsV2Command({ Bucket: env.bucket, Prefix: prefix, MaxKeys: max }));
  return (res.Contents ?? []).map((o) => o.Key!).filter(Boolean).sort();
}

/** Size in bytes, or undefined when the object does not exist. */
export async function objectSize(key: string): Promise<number | undefined> {
  try {
    const res = await s3.send(new HeadObjectCommand({ Bucket: env.bucket, Key: key }));
    return res.ContentLength ?? 0;
  } catch (err) {
    if (err instanceof Error && (err.name === 'NotFound' || err.name === 'NoSuchKey')) return undefined;
    throw err;
  }
}
