// Reads infra/aws.config.json: the deployment's non-secret settings. Secrets (the client secret, AUTH0_SECRET, Redis
// tokens) never go in this file: the stacks keep them in AWS Secrets Manager. Never log the file's values beyond the
// public URLs and names it holds.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CONFIG_PATH = fileURLToPath(new URL('../aws.config.json', import.meta.url));

/** Stack IDs. `cdk deploy <id>` and scripts/aws-deploy.mjs use them. */
export const API_STACK = 'DriftBeanApi';
export const WEB_STACK = 'DriftBeanWeb';

export interface ApiSettings {
  /** Comma-separated agent client metadata URLs the API accepts (POPPY_AGENTS). Empty leaves it unset. */
  poppyAgents?: string;
  /**
   * Name of an existing Secrets Manager secret holding KV_REST_API_URL and KV_REST_API_TOKEN (Upstash Redis). Without
   * it the API keeps carts, orders and Poppy sessions in the task's memory.
   */
  upstashSecretName?: string;
}

export interface WebSettings {
  /** The storefront's Regular Web Application. Public: it appears in the discovery document. */
  auth0ClientId: string;
  /** The Carts API's https URL: the DriftBeanApi stack's ApiUrl, or an API hosted elsewhere. */
  cartsApiUrl: string;
  /**
   * The storefront's own https URL, once known (scripts/aws-deploy.mjs writes the StoreUrl output here). Used only at
   * image build time, for the poppy.json written into the build; at run time the stack passes the real URL.
   */
  storeUrl?: string;
}

export interface DeployConfig {
  /** AWS region. Defaults to the CLI's (CDK_DEFAULT_REGION). */
  region?: string;
  /** Auth0 tenant domain or custom domain, without a scheme. */
  auth0Domain: string;
  /** The Carts API identifier (AUTH0_AUDIENCE). https, because Poppy publishes it as a protected resource. */
  auth0Audience: string;
  /** Present: the DriftBeanApi stack is part of the app. */
  api?: ApiSettings;
  /** Present: the DriftBeanWeb stack is part of the app. */
  web?: WebSettings;
}

/** A problem the developer can fix. `fix` is printed as a FIX: line. */
export class ConfigError extends Error {
  constructor(
    message: string,
    readonly fix: string
  ) {
    super(`${message}\nFIX: ${fix}`);
    this.name = 'ConfigError';
  }
}

const PLACEHOLDER = /YOUR_|your-tenant/;
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function required(value: unknown, name: string): string {
  const v = text(value);
  if (!v) throw new ConfigError(`infra/aws.config.json is missing ${name}.`, `Set ${name} (see infra/aws.config.example.json).`);
  if (PLACEHOLDER.test(v)) {
    throw new ConfigError(`infra/aws.config.json ${name} still holds the example's placeholder.`, `Replace ${name} with your own value.`);
  }
  return v;
}

function httpsUrl(value: string, name: string, fix: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`infra/aws.config.json ${name} is not a URL.`, fix);
  }
  if (url.protocol !== 'https:') throw new ConfigError(`infra/aws.config.json ${name} must be an https URL.`, fix);
  return value.replace(/\/+$/, '');
}

export type StackName = 'api' | 'web';

/**
 * Checks a parsed config and returns it normalized, or throws a ConfigError. Only the sections named in `stacks` are
 * read, so deploying the API alone works before web.cartsApiUrl is known.
 */
export function parseConfig(raw: unknown, stacks: readonly StackName[] = ['api', 'web']): DeployConfig {
  if (!isObject(raw)) {
    throw new ConfigError('infra/aws.config.json is not a JSON object.', 'Copy infra/aws.config.example.json to infra/aws.config.json.');
  }
  const config: DeployConfig = {
    region: text(raw.region) || undefined,
    auth0Domain: required(raw.auth0Domain, 'auth0Domain').replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    // Poppy's discovery document lists the API identifier as a protected resource, and Poppy requires https there.
    auth0Audience: httpsUrl(
      required(raw.auth0Audience, 'auth0Audience'),
      'auth0Audience',
      'Use an https identifier such as https://api.<your-store> for the Carts API (docs/deploy.md#environment). It is a name, not a URL that is fetched.'
    ),
  };

  if (raw.api !== undefined && stacks.includes('api')) {
    if (!isObject(raw.api)) throw new ConfigError('infra/aws.config.json api must be an object.', 'See infra/aws.config.example.json.');
    config.api = {
      poppyAgents: text(raw.api.poppyAgents) || undefined,
      upstashSecretName: text(raw.api.upstashSecretName) || undefined,
    };
  }

  if (raw.web !== undefined && stacks.includes('web')) {
    if (!isObject(raw.web)) throw new ConfigError('infra/aws.config.json web must be an object.', 'See infra/aws.config.example.json.');
    const cartsApiUrl = text(raw.web.cartsApiUrl);
    const apiFix =
      'Deploy the API first (npm run aws:deploy -- api writes web.cartsApiUrl), or set web.cartsApiUrl to your API\'s https URL.';
    if (!cartsApiUrl) throw new ConfigError('infra/aws.config.json is missing web.cartsApiUrl.', apiFix);
    const storeUrl = text(raw.web.storeUrl);
    config.web = {
      auth0ClientId: required(raw.web.auth0ClientId, 'web.auth0ClientId'),
      cartsApiUrl: httpsUrl(cartsApiUrl, 'web.cartsApiUrl', apiFix),
      storeUrl: storeUrl
        ? httpsUrl(storeUrl, 'web.storeUrl', 'Leave web.storeUrl empty; npm run aws:deploy -- web fills it in.')
        : undefined,
    };
  }

  if (!config.api && !config.web) {
    throw new ConfigError(
      `infra/aws.config.json has no ${stacks.join(' or ')} section, so there is nothing to deploy.`,
      'Add an api section, a web section, or both (see infra/aws.config.example.json).'
    );
  }
  return config;
}

/** Reads and checks infra/aws.config.json (or `path`). */
export function loadConfig(path = CONFIG_PATH, stacks?: readonly StackName[]): DeployConfig {
  if (!existsSync(path)) {
    throw new ConfigError(`${path} does not exist.`, 'Copy infra/aws.config.example.json to infra/aws.config.json and fill it in.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new ConfigError('infra/aws.config.json is not valid JSON.', 'Fix the JSON syntax (see infra/aws.config.example.json).');
  }
  return parseConfig(raw, stacks);
}
