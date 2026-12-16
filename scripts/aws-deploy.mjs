#!/usr/bin/env node
// Deploys Drift Bean Demo to AWS with the CDK app in infra/: the Carts API and the storefront are separate stacks, and
// either can be deployed alone.
//
//   npm run aws:deploy -- api      the Carts API only (DriftBeanApi); then a storefront on localhost can call it
//   npm run aws:deploy -- web      the storefront only (DriftBeanWeb), against web.cartsApiUrl
//   npm run aws:deploy -- all      the API, then the storefront
//   add --diff to show `cdk diff` and change nothing; other --flags (such as --profile <name>) go to the CDK CLI
//
// After a deployment it records the public URLs in infra/aws.config.json: the API's as web.cartsApiUrl, the store's as
// web.storeUrl. The storefront's build writes its URLs into poppy.json, and a CloudFront URL is known only once the
// distribution exists, so the first storefront deployment is followed by a second build with the real URL.
// Only public URLs and resource names are printed; secret values never pass through this script.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const infraDir = fileURLToPath(new URL('../infra/', import.meta.url));
const configPath = `${infraDir}aws.config.json`;
export const STACKS = { api: 'DriftBeanApi', web: 'DriftBeanWeb' };

/** Thrown for a problem the developer can fix; `fix` is printed as a FIX: line. */
export class DeployError extends Error {
  constructor(message, fix) {
    super(message);
    this.fix = fix;
  }
}

const USAGE = 'npm run aws:deploy -- api|web|all [--diff] [cdk flags]';

/** Parses the command line: the target, --diff, and any other arguments for the CDK CLI. */
export function parseArgs(argv) {
  const rest = [...argv];
  const target = rest.shift();
  if (!['api', 'web', 'all'].includes(target)) {
    throw new DeployError(`Say which stack to deploy${target ? `, not "${target}"` : ''}.`, USAGE);
  }
  const diff = rest.includes('--diff');
  return { target, diff, cdkArgs: rest.filter((a) => a !== '--diff') };
}

/** Problems that stop a storefront deployment before the CDK runs, or null. */
export function webProblem(config) {
  if (!config?.web) {
    return new DeployError('infra/aws.config.json has no web section.', 'Add one with auth0ClientId (see infra/aws.config.example.json).');
  }
  const url = typeof config.web.cartsApiUrl === 'string' ? config.web.cartsApiUrl.trim() : '';
  if (!url.startsWith('https://')) {
    return new DeployError(
      'The storefront needs the Carts API\'s https URL in web.cartsApiUrl.',
      'Run npm run aws:deploy -- api first (it fills web.cartsApiUrl in), or set it to your API\'s https URL.'
    );
  }
  return null;
}

/** The config with the API's URL recorded for the storefront. Returns { config, changed }. */
export function withApiUrl(config, apiUrl) {
  if (!config.web || config.web.cartsApiUrl === apiUrl) return { config, changed: false };
  return { config: { ...config, web: { ...config.web, cartsApiUrl: apiUrl } }, changed: true };
}

/** The config with the store's URL recorded for its next build. Returns { config, changed }. */
export function withStoreUrl(config, storeUrl) {
  if (config.web?.storeUrl === storeUrl) return { config, changed: false };
  return { config: { ...config, web: { ...config.web, storeUrl } }, changed: true };
}

/** One stack's outputs from `cdk deploy --outputs-file`. */
export function stackOutputs(outputs, stack) {
  const values = outputs?.[stack];
  if (!values) throw new DeployError(`cdk deploy wrote no outputs for ${stack}.`, 'Check the cdk deploy output above.');
  return values;
}

function readConfig() {
  if (!existsSync(configPath)) {
    throw new DeployError('infra/aws.config.json does not exist.', 'Copy infra/aws.config.example.json to infra/aws.config.json and fill it in.');
  }
  try {
    return JSON.parse(readFileSync(configPath, 'utf8'));
  } catch {
    throw new DeployError('infra/aws.config.json is not valid JSON.', 'Fix its syntax (see infra/aws.config.example.json).');
  }
}

const writeConfig = (config) => writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

function cdk(args) {
  const result = spawnSync('npx', ['cdk', ...args], { cwd: infraDir, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new DeployError(`cdk ${args[0]} failed.`, 'Read the CDK output above. docs/deploy.md#aws-cdk lists the prerequisites (credentials, cdk bootstrap, Docker).');
  }
}

/** Deploys one stack and returns its outputs. */
function deploy(name, cdkArgs) {
  const outputsFile = `cdk.out/outputs-${name}.json`;
  cdk(['deploy', STACKS[name], '-c', `stacks=${name}`, '--outputs-file', outputsFile, ...cdkArgs]);
  return stackOutputs(JSON.parse(readFileSync(`${infraDir}${outputsFile}`, 'utf8')), STACKS[name]);
}

function deployApi(cdkArgs) {
  const { ApiUrl: apiUrl } = deploy('api', cdkArgs);
  const { config, changed } = withApiUrl(readConfig(), apiUrl);
  if (changed) writeConfig(config);
  console.log(`\n✓ Carts API: ${apiUrl}`);
  if (changed) console.log('  Recorded as web.cartsApiUrl in infra/aws.config.json.');
  console.log(`  Storefront on localhost: set CARTS_API_URL=${apiUrl} in .env.local, with the same AUTH0_AUDIENCE, and restart npm run dev.`);
}

function deployWeb(cdkArgs) {
  const problem = webProblem(readConfig());
  if (problem) throw problem;
  let outputs = deploy('web', cdkArgs);
  const { config, changed } = withStoreUrl(readConfig(), outputs.StoreUrl);
  if (changed) {
    writeConfig(config);
    console.log(`\nThe store's URL is ${outputs.StoreUrl}. Building the storefront again so its poppy.json carries it.`);
    outputs = deploy('web', cdkArgs);
  }
  console.log(`\n✓ Storefront: ${outputs.StoreUrl}`);
  console.log('  Before signing in, store the web application\'s client secret (it is not in the config) and restart the task:');
  console.log(`    aws secretsmanager put-secret-value --secret-id ${outputs.ClientSecretArn} --secret-string "$AUTH0_CLIENT_SECRET"`);
  console.log(`    aws ecs update-service --cluster ${outputs.ClusterName} --service ${outputs.ServiceName} --force-new-deployment`);
  console.log('  Then add the store URL to the Auth0 application and Poppy setup: docs/tenant-setup.md#4-enable-poppy-for-a-public-store');
}

export function main(argv = process.argv.slice(2)) {
  const { target, diff, cdkArgs } = parseArgs(argv);
  if (!existsSync(`${infraDir}node_modules`)) {
    throw new DeployError('infra/ has no node_modules.', 'Run npm run install:infra.');
  }
  const names = target === 'all' ? ['api', 'web'] : [target];
  if (diff) {
    for (const name of names) cdk(['diff', STACKS[name], '-c', `stacks=${name}`, ...cdkArgs]);
    return;
  }
  if (names.includes('api')) deployApi(cdkArgs);
  if (names.includes('web')) deployWeb(cdkArgs);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    if (!(error instanceof DeployError)) throw error;
    console.error(`✗ ${error.message}`);
    if (error.fix) console.error(`FIX: ${error.fix}`);
    process.exit(1);
  }
}
