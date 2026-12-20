import * as cdk from 'aws-cdk-lib';
import { AndaazStack } from '../lib/andaaz-stack';

const app = new cdk.App();

new AndaazStack(app, 'AndaazSe', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1',
  },
  // Pick a Bedrock model that is enabled in your account and supports images via Converse.
  // Pass with: cdk deploy -c modelId=<id>   (or export BEDROCK_MODEL_ID)
  bedrockModelId: app.node.tryGetContext('modelId') ?? process.env.BEDROCK_MODEL_ID ?? 'apac.amazon.nova-lite-v1:0',
});
