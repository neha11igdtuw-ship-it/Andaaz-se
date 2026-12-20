import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';

export interface ApiProps {
  handler: lambda.IFunction;
}

/** HTTP API in front of one routing Lambda. Add routes here and in the handler's ROUTES map. */
export class Api extends Construct {
  readonly httpApi: apigw.HttpApi;

  constructor(scope: Construct, id: string, props: ApiProps) {
    super(scope, id);

    this.httpApi = new apigw.HttpApi(this, 'Http', {
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST, apigw.CorsHttpMethod.OPTIONS],
        allowHeaders: ['content-type'],
      },
    });

    const integration = new HttpLambdaIntegration('ApiIntegration', props.handler);
    const route = (path: string, method: apigw.HttpMethod) => this.httpApi.addRoutes({ path, methods: [method], integration });

    route('/recipes', apigw.HttpMethod.POST);
    route('/recipes/{id}', apigw.HttpMethod.GET);
    route('/recipes/{id}/start', apigw.HttpMethod.POST);
    route('/recipes/{id}/frames', apigw.HttpMethod.POST);
    route('/recipes/{id}/frames-ready', apigw.HttpMethod.POST);
    route('/recipes/{id}/confirm', apigw.HttpMethod.POST);

    // No auth yet (add Cognito before real traffic). Throttle so a stray client cannot run up a model bill.
    const stage = this.httpApi.defaultStage!.node.defaultChild as apigw.CfnStage;
    // Kept low on purpose: it caps worst-case spend while running on free-tier credits.
    stage.defaultRouteSettings = { throttlingRateLimit: 2, throttlingBurstLimit: 4 };
  }

  get url(): string {
    return this.httpApi.apiEndpoint;
  }
}
