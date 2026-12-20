import * as cdk from 'aws-cdk-lib';
import { AndaazStack } from '../lib/andaaz-stack';

const app = new cdk.App();

new AndaazStack(app, 'AndaazSe', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1',
  },
  // Gemini model used for recipe drafting and frame reading. Override: cdk deploy -c modelId=<id>
  modelId: app.node.tryGetContext('modelId') ?? process.env.LLM_MODEL_ID ?? 'gemini-3.5-flash',
  // SSM SecureString you create once: see README "Deploy".
  // -c transcriber=aws once Amazon Transcribe is enabled on the account.
  transcriber: app.node.tryGetContext('transcriber') === 'aws' ? 'aws' : 'gemini',
  apiKeyParam: '/andaaz/gemini-api-key',
});
