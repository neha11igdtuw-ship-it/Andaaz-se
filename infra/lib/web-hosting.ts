import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

const WEB_DIST = path.resolve(import.meta.dirname, '../../apps/web/dist');

export interface WebHostingProps {
  apiUrl: string;
  /**
   * 'cloudfront' (HTTPS, private bucket) needs a verified AWS account; brand-new accounts get a 403 until
   * Support verifies them. 's3' serves the site from an S3 website endpoint (HTTP only) and works immediately.
   */
  hosting: 'cloudfront' | 's3';
}

/**
 * Static hosting for the React app (S3 + CloudFront).
 * The API URL is written to /config.json at deploy time, so one build works in any environment.
 */
export class WebHosting extends Construct {
  readonly distribution?: cloudfront.Distribution;

  readonly url: string;

  constructor(scope: Construct, id: string, props: WebHostingProps) {
    super(scope, id);

    const useCdn = props.hosting === 'cloudfront';
    const bucket = new s3.Bucket(this, 'Site', {
      ...(useCdn
        ? { blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, enforceSSL: true }
        : {
            // Public static site: only the built web assets live here (no user data).
            websiteIndexDocument: 'index.html',
            websiteErrorDocument: 'index.html',
            publicReadAccess: true,
            blockPublicAccess: new s3.BlockPublicAccess({ blockPublicAcls: false, ignorePublicAcls: false, blockPublicPolicy: false, restrictPublicBuckets: false }),
          }),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    if (useCdn) {
      this.distribution = new cloudfront.Distribution(this, 'Cdn', {
        defaultRootObject: 'index.html',
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        // Single-page app: unknown paths fall back to index.html.
        errorResponses: [403, 404].map((httpStatus) => ({ httpStatus, responseHttpStatus: 200, responsePagePath: '/index.html' })),
      });
      this.url = `https://${this.distribution.distributionDomainName}`;
    } else {
      this.url = bucket.bucketWebsiteUrl;
    }

    if (!fs.existsSync(WEB_DIST)) {
      cdk.Annotations.of(this).addWarning('apps/web/dist not found: run `npm run build:web` first. Deploying infrastructure only.');
      return;
    }

    new deploy.BucketDeployment(this, 'Deploy', {
      destinationBucket: bucket,
      distribution: this.distribution,
      sources: [deploy.Source.asset(WEB_DIST), deploy.Source.jsonData('config.json', { apiUrl: props.apiUrl })],
    });
  }
}
