import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';
import type { Storage } from './storage';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const HANDLERS = path.join(REPO_ROOT, 'services/pipeline/src/handlers');

export interface PipelineProps {
  storage: Storage;
  modelId: string;
  /** 'gemini' (default, no Transcribe access needed) or 'aws' (Amazon Transcribe). */
  transcriber: 'aws' | 'gemini';
  /** Name of the SSM SecureString holding the Gemini API key. */
  apiKeyParam: string;
}

/**
 * The processing pipeline:
 *   transcribe -> plan windows -> draft recipe -> (wait for frames) -> analyse windows -> assemble
 * Each step is its own small Lambda so it can be tested, retried and replaced alone.
 */
export class Pipeline extends Construct {
  readonly stateMachine: sfn.StateMachine;
  readonly apiFunction: NodejsFunction;
  readonly commonEnv: Record<string, string>;

  constructor(scope: Construct, id: string, props: PipelineProps) {
    super(scope, id);
    const { storage, modelId, apiKeyParam, transcriber } = props;

    this.commonEnv = {
      TABLE_NAME: storage.table.tableName,
      BUCKET_NAME: storage.bucket.bucketName,
      LLM_MODEL_ID: modelId,
      TRANSCRIBER: transcriber,
      LLM_API_KEY_PARAM: apiKeyParam,
      NODE_OPTIONS: '--enable-source-maps',
    };

    const fn = (name: string, file: string, opts: { timeout?: number; memory?: number } = {}) =>
      new NodejsFunction(this, name, {
        entry: path.join(HANDLERS, `${file}.ts`),
        projectRoot: REPO_ROOT,
        depsLockFilePath: path.join(REPO_ROOT, 'package-lock.json'),
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64,
        memorySize: opts.memory ?? 512,
        timeout: cdk.Duration.seconds(opts.timeout ?? 60),
        environment: this.commonEnv,
        logGroup: new logs.LogGroup(this, `${name}Logs`, { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: cdk.RemovalPolicy.DESTROY }),
        bundling: { minify: true, sourceMap: true, target: 'node22' },
      });

    const transcribeStart = fn('TranscribeStart', 'transcribe-start', { timeout: 600, memory: 2048 });
    const transcribePoll = fn('TranscribePoll', 'transcribe-poll');
    const planWindows = fn('PlanWindows', 'plan-windows');
    const draftRecipe = fn('DraftRecipe', 'draft-recipe', { timeout: 300 });
    const awaitFrames = fn('AwaitFrames', 'await-frames');
    const analyzeWindow = fn('AnalyzeWindow', 'analyze-window', { timeout: 180, memory: 1024 });
    const assemble = fn('Assemble', 'assemble');
    const markFailed = fn('MarkFailed', 'mark-failed');
    this.apiFunction = fn('Api', 'api');

    /* ---- permissions: least privilege per function ---- */
    const allFns = [transcribeStart, transcribePoll, planWindows, draftRecipe, awaitFrames, analyzeWindow, assemble, markFailed, this.apiFunction];
    allFns.forEach((f) => storage.table.grantReadWriteData(f));
    [transcribeStart, planWindows, draftRecipe, analyzeWindow, this.apiFunction].forEach((f) => storage.bucket.grantReadWrite(f));

    const stack = cdk.Stack.of(this);
    const jobArn = stack.formatArn({ service: 'transcribe', resource: 'transcription-job', resourceName: 'andaaz-*' });
    transcribeStart.addToRolePolicy(new iam.PolicyStatement({ actions: ['transcribe:StartTranscriptionJob'], resources: [jobArn] }));
    transcribePoll.addToRolePolicy(new iam.PolicyStatement({ actions: ['transcribe:GetTranscriptionJob'], resources: [jobArn] }));

    // The Gemini key is read at runtime from SSM (created by the user, never in the template).
    const keyPolicy = new iam.PolicyStatement({
      actions: ['ssm:GetParameter'],
      resources: [stack.formatArn({ service: 'ssm', resource: 'parameter', resourceName: apiKeyParam.replace(/^\//, '') })],
    });
    [draftRecipe, analyzeWindow, transcribeStart].forEach((f) => f.addToRolePolicy(keyPolicy));

    /* ---- state machine ---- */
    const invoke = (id: string, f: lambda.IFunction, extra: Partial<tasks.LambdaInvokeProps> = {}) =>
      new tasks.LambdaInvoke(this, id, {
        lambdaFunction: f,
        payloadResponseOnly: true,
        resultPath: sfn.JsonPath.DISCARD,
        retryOnServiceExceptions: true,
        ...extra,
      });

    const start = invoke('Start transcription', transcribeStart, { payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId' }) });
    const poll = invoke('Poll transcription', transcribePoll, {
      payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId' }),
      resultPath: '$.poll',
    });
    const wait = new sfn.Wait(this, 'Wait for transcript', { time: sfn.WaitTime.duration(cdk.Duration.seconds(10)) });
    const plan = invoke('Plan windows', planWindows, {
      payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId' }),
      resultPath: '$.plan',
    });
    const draft = invoke('Draft recipe', draftRecipe, { payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId' }) });
    const modelRetry: sfn.RetryProps = {
      errors: ['ThrottlingException', 'ModelTimeoutException', 'ServiceUnavailableException', 'ModelNotReadyException', 'Lambda.TooManyRequestsException'],
      interval: cdk.Duration.seconds(5),
      maxAttempts: 4,
      backoffRate: 2,
    };
    draft.addRetry(modelRetry);
    start.addRetry(modelRetry);

    const frames = new tasks.LambdaInvoke(this, 'Wait for frames', {
      lambdaFunction: awaitFrames,
      integrationPattern: sfn.IntegrationPattern.WAIT_FOR_TASK_TOKEN,
      payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId', taskToken: sfn.JsonPath.taskToken }),
      taskTimeout: sfn.Timeout.duration(cdk.Duration.minutes(30)),
      resultPath: sfn.JsonPath.DISCARD,
    });
    const analyzeOne = invoke('Analyze window', analyzeWindow, { retryOnServiceExceptions: true });
    analyzeOne.addRetry(modelRetry);
    const analyze = new sfn.Map(this, 'Analyze windows', {
      itemsPath: '$.plan.windows',
      itemSelector: { 'recipeId.$': '$.recipeId', 'window.$': '$$.Map.Item.Value' },
      maxConcurrency: 3,
      resultPath: sfn.JsonPath.DISCARD,
    }).itemProcessor(analyzeOne);
    const assembleTask = invoke('Assemble recipe', assemble, { payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId' }) });
    // Transcribe is polled every 10 s; give up after MAX_POLLS so a stuck job cannot hold the recipe forever.
    const MAX_POLLS = 90;
    const initCounter = new sfn.Pass(this, 'Init poll counter', { parameters: { 'recipeId.$': '$.recipeId', attempts: 0 } });
    const countAttempt = new sfn.Pass(this, 'Count attempt', {
      parameters: { 'recipeId.$': '$.recipeId', 'poll.$': '$.poll', 'attempts.$': 'States.MathAdd($.attempts, 1)' },
    });
    const failTranscribe = new sfn.Fail(this, 'Transcription failed', { error: 'TranscriptionFailed', causePath: '$.poll.reason' });
    const timedOut = new sfn.Fail(this, 'Transcription timed out', {
      error: 'TranscriptionTimedOut',
      cause: 'Transcription took too long. Try a shorter clip.',
    });

    // Windows are only worth waiting for if there were vague phrases to look at.
    const hasWindows = new sfn.Choice(this, 'Any vague phrases?')
      .when(sfn.Condition.isPresent('$.plan.windows[0]'), frames.next(analyze).next(assembleTask))
      .otherwise(assembleTask);

    const transcribed = new sfn.Choice(this, 'Transcript ready?')
      .when(sfn.Condition.stringEquals('$.poll.status', 'COMPLETED'), plan.next(draft).next(hasWindows))
      .when(sfn.Condition.stringEquals('$.poll.status', 'FAILED'), failTranscribe)
      .when(sfn.Condition.numberGreaterThanEquals('$.attempts', MAX_POLLS), timedOut)
      .otherwise(wait);

    // start -> wait -> poll -> transcribed?, which loops back to wait until Transcribe finishes.
    const main = start.next(initCounter).next(wait).next(poll).next(countAttempt).next(transcribed);

    const failed = invoke('Mark failed', markFailed, {
      payload: sfn.TaskInput.fromObject({ 'recipeId.$': '$.recipeId', 'error.$': '$.error' }),
    }).next(new sfn.Fail(this, 'Pipeline failed', { error: 'PipelineFailed' }));

    const guarded = new sfn.Parallel(this, 'Guarded run', { resultPath: sfn.JsonPath.DISCARD })
      .branch(main)
      .addCatch(failed, { resultPath: '$.error' });

    this.stateMachine = new sfn.StateMachine(this, 'Machine', {
      definitionBody: sfn.DefinitionBody.fromChainable(guarded),
      // Backstop only: a whole-execution timeout cannot be caught, so every step above has its own bound.
      timeout: cdk.Duration.hours(2),
      tracingEnabled: true,
      logs: {
        destination: new logs.LogGroup(this, 'MachineLogs', { retention: logs.RetentionDays.ONE_WEEK }),
        level: sfn.LogLevel.ERROR,
      },
    });

    /* ---- the API function starts executions and resumes them ---- */
    this.apiFunction.addEnvironment('STATE_MACHINE_ARN', this.stateMachine.stateMachineArn);
    this.stateMachine.grantStartExecution(this.apiFunction);
    // SendTaskSuccess does not support resource-level permissions.
    this.apiFunction.addToRolePolicy(new iam.PolicyStatement({ actions: ['states:SendTaskSuccess'], resources: ['*'] }));
  }
}
