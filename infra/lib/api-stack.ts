// The Carts API on its own: deployable without the storefront, for example while the storefront runs on localhost and
// calls this API (set CARTS_API_URL in .env.local to the ApiUrl output).
import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import type { ApiSettings } from './config.js';
import { FargateSite } from './fargate-site.js';
import { appImage } from './images.js';

export interface ApiStackProps extends StackProps {
  auth0Domain: string;
  auth0Audience: string;
  api: ApiSettings;
}

export class ApiStack extends Stack {
  readonly site: FargateSite;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    this.site = new FargateSite(this, 'Api', {
      image: appImage('carts-api'),
      containerPort: 4001,
      healthCheckPath: '/health',
      cpu: 256,
      memoryLimitMiB: 512,
    });

    const { container } = this.site;
    container.addEnvironment('AUTH0_DOMAIN', props.auth0Domain);
    container.addEnvironment('AUTH0_AUDIENCE', props.auth0Audience);
    // Agents sign the API's public origin into every request, so it must be exactly the URL they call: this stack's
    // own CloudFront URL, resolved at deployment.
    container.addEnvironment('PUBLIC_ORIGIN', this.site.url);
    container.addEnvironment('CARTS_API_URL', this.site.url);
    if (props.api.poppyAgents) container.addEnvironment('POPPY_AGENTS', props.api.poppyAgents);
    // POPPY_TEST_AGENT is never set here: it is development-only, and the API refuses it under NODE_ENV=production.

    if (props.api.upstashSecretName) {
      // Shared storage for carts, orders and Poppy sessions. The secret is created outside this stack, holding
      // KV_REST_API_URL and KV_REST_API_TOKEN; its values reach only the task, never the template.
      const redis = secretsmanager.Secret.fromSecretNameV2(this, 'UpstashRedis', props.api.upstashSecretName);
      container.addSecret('KV_REST_API_URL', ecs.Secret.fromSecretsManager(redis, 'KV_REST_API_URL'));
      container.addSecret('KV_REST_API_TOKEN', ecs.Secret.fromSecretsManager(redis, 'KV_REST_API_TOKEN'));
    }

    new CfnOutput(this, 'ApiUrl', { value: this.site.url, description: 'The Carts API public origin (PUBLIC_ORIGIN, and CARTS_API_URL for a storefront)' });
    new CfnOutput(this, 'ClusterName', { value: this.site.cluster.clusterName });
    new CfnOutput(this, 'ServiceName', { value: this.site.service.serviceName });
  }
}
