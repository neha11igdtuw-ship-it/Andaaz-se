import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SFNClient } from '@aws-sdk/client-sfn';
import { TranscribeClient } from '@aws-sdk/client-transcribe';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

// Created once per execution environment and reused across invocations.
export const s3 = new S3Client({});
export const sfn = new SFNClient({});
export const transcribe = new TranscribeClient({});
// Bound each call so a hung request fails (and is retried by Step Functions) instead of eating the Lambda timeout.
export const bedrock = new BedrockRuntimeClient({ requestHandler: { requestTimeout: 90_000 } });
export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
