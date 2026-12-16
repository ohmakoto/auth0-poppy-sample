// The storefront on its own. It reaches the Carts API at web.cartsApiUrl from the config: the DriftBeanApi stack's
// ApiUrl or an API hosted anywhere else. No cross-stack reference, so either stack can be deployed or deleted alone.
import { CfnOutput, RemovalPolicy, SecretValue, Stack, type StackProps } from 'aws-cdk-lib';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import type { WebSettings } from './config.js';
import { FargateSite } from './fargate-site.js';
import { appImage } from './images.js';

export interface WebStackProps extends StackProps {
  auth0Domain: string;
  auth0Audience: string;
  web: WebSettings;
}

/** What the client-secret secret holds until the developer sets it. Sign-in fails until then. */
export const CLIENT_SECRET_PLACEHOLDER = 'set-me-with-put-secret-value';

export class WebStack extends Stack {
  readonly site: FargateSite;

  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);

    const { web } = props;
    // Public values only: the build writes them into poppy.json, which the store publishes. The store's URL is known
    // only after the first deployment; scripts/aws-deploy.mjs then records it and builds again.
    const buildArgs: Record<string, string> = {
      AUTH0_DOMAIN: props.auth0Domain,
      AUTH0_CLIENT_ID: web.auth0ClientId,
      AUTH0_AUDIENCE: props.auth0Audience,
      CARTS_API_URL: web.cartsApiUrl,
      ...(web.storeUrl ? { APP_BASE_URL: web.storeUrl } : {}),
    };

    this.site = new FargateSite(this, 'Web', {
      image: appImage('web', buildArgs),
      containerPort: 3000,
      // A static file: it shows Next is serving without depending on the Carts API or Auth0 being reachable.
      healthCheckPath: '/llms.txt',
      cpu: 512,
      memoryLimitMiB: 1024,
      cachedPaths: ['/_next/static/*'],
    });

    // AUTH0_SECRET encrypts the session cookie: a fresh random value for this deployment, never the development one.
    const authSecret = new secretsmanager.Secret(this, 'AuthSecret', {
      description: 'Drift Bean Demo storefront AUTH0_SECRET (session cookie encryption)',
      generateSecretString: { passwordLength: 64, excludePunctuation: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // The Regular Web Application's client secret. Not in the config file or the template: the developer stores it
    // with `aws secretsmanager put-secret-value` (docs/deploy.md#aws-cdk) and restarts the service.
    const clientSecret = new secretsmanager.Secret(this, 'ClientSecret', {
      description: 'Drift Bean Demo storefront AUTH0_CLIENT_SECRET: set it with put-secret-value',
      secretStringValue: SecretValue.unsafePlainText(CLIENT_SECRET_PLACEHOLDER),
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const { container } = this.site;
    container.addEnvironment('AUTH0_DOMAIN', props.auth0Domain);
    container.addEnvironment('AUTH0_CLIENT_ID', web.auth0ClientId);
    container.addEnvironment('AUTH0_AUDIENCE', props.auth0Audience);
    // The store's own CloudFront URL, resolved at deployment, so sign-in callbacks and Poppy discovery are right
    // from the first deployment.
    container.addEnvironment('APP_BASE_URL', this.site.url);
    container.addEnvironment('POPPY_DOMAIN', this.site.domainName);
    container.addEnvironment('CARTS_API_URL', web.cartsApiUrl);
    container.addSecret('AUTH0_SECRET', ecs.Secret.fromSecretsManager(authSecret));
    container.addSecret('AUTH0_CLIENT_SECRET', ecs.Secret.fromSecretsManager(clientSecret));

    new CfnOutput(this, 'StoreUrl', { value: this.site.url, description: 'The storefront public origin (APP_BASE_URL)' });
    new CfnOutput(this, 'ClientSecretArn', { value: clientSecret.secretArn, description: 'Store the web application client secret here' });
    new CfnOutput(this, 'ClusterName', { value: this.site.cluster.clusterName });
    new CfnOutput(this, 'ServiceName', { value: this.site.service.serviceName });
  }
}
