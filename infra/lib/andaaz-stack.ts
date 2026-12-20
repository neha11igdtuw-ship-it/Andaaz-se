import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Api } from './api';
import { Pipeline } from './pipeline';
import { Storage } from './storage';
import { WebHosting } from './web-hosting';

export interface AndaazStackProps extends cdk.StackProps {
  modelId: string;
  transcriber: 'aws' | 'gemini';
  apiKeyParam: string;
}

export class AndaazStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AndaazStackProps) {
    super(scope, id, props);

    const storage = new Storage(this, 'Storage');
    const pipeline = new Pipeline(this, 'Pipeline', { storage, modelId: props.modelId, transcriber: props.transcriber, apiKeyParam: props.apiKeyParam });
    const api = new Api(this, 'Api', { handler: pipeline.apiFunction });
    const web = new WebHosting(this, 'Web', { apiUrl: api.url, hosting: this.node.tryGetContext('hosting') === 'cloudfront' ? 'cloudfront' : 's3' });

    new cdk.CfnOutput(this, 'ApiUrl', { value: api.url });
    new cdk.CfnOutput(this, 'SiteUrl', { value: web.url });
    new cdk.CfnOutput(this, 'BucketName', { value: storage.bucket.bucketName });
    new cdk.CfnOutput(this, 'StateMachineArn', { value: pipeline.stateMachine.stateMachineArn });
  }
}
