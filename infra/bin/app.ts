// CDK app for Drift Bean Demo on AWS: two independent stacks, DriftBeanApi (Carts API) and DriftBeanWeb (storefront).
// Each is created only when infra/aws.config.json has its section. `-c stacks=api` (or web) limits the app to one stack,
// so the API can be deployed before web.cartsApiUrl is known. scripts/aws-deploy.mjs passes it for you.
import { App } from 'aws-cdk-lib';
import { API_STACK, ConfigError, WEB_STACK, loadConfig, type StackName } from '../lib/config.js';
import { ApiStack } from '../lib/api-stack.js';
import { WebStack } from '../lib/web-stack.js';

const app = new App();

const selected = String(app.node.tryGetContext('stacks') ?? 'api,web')
  .split(',')
  .map((s) => s.trim())
  .filter((s): s is StackName => s === 'api' || s === 'web');

let config;
try {
  config = loadConfig(undefined, selected);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}

// The account comes from the credentials at deploy time. Leaving it out of the stacks keeps synthesis free of AWS
// lookups (the VPC picks its zones with Fn::GetAZs), so `cdk synth` and the tests run without credentials.
const env = { region: config.region ?? process.env.CDK_DEFAULT_REGION };
const shared = { env, auth0Domain: config.auth0Domain, auth0Audience: config.auth0Audience };

if (config.api) {
  new ApiStack(app, API_STACK, { ...shared, api: config.api, description: 'Drift Bean Demo: Carts API (ECS Fargate + CloudFront)' });
}
if (config.web) {
  new WebStack(app, WEB_STACK, { ...shared, web: config.web, description: 'Drift Bean Demo: storefront (ECS Fargate + CloudFront)' });
}
