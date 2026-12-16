// Tests the pure parts of scripts/aws-deploy.mjs: argument parsing, the storefront's preconditions and how deployment
// outputs are recorded in infra/aws.config.json. Nothing here calls the CDK or AWS.
//
//   node --test scripts/test/

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DeployError, STACKS, parseArgs, stackOutputs, webProblem, withApiUrl, withStoreUrl } from '../aws-deploy.mjs';

const API_URL = 'https://d111111abcdef8.cloudfront.net';
const STORE_URL = 'https://d222222abcdef8.cloudfront.net';

describe('parseArgs', () => {
  test('takes a target, --diff and passes other flags to the CDK', () => {
    assert.deepEqual(parseArgs(['api']), { target: 'api', diff: false, cdkArgs: [] });
    assert.deepEqual(parseArgs(['all', '--diff', '--profile', 'demo']), { target: 'all', diff: true, cdkArgs: ['--profile', 'demo'] });
  });

  test('refuses a missing or unknown target', () => {
    assert.throws(() => parseArgs([]), DeployError);
    assert.throws(() => parseArgs(['both']), /not "both"/);
  });
});

describe('webProblem', () => {
  test('the storefront needs a web section with an https API URL', () => {
    assert.match(webProblem({}).message, /no web section/);
    assert.match(webProblem({ web: { cartsApiUrl: '' } }).fix, /aws:deploy -- api first/);
    assert.match(webProblem({ web: { cartsApiUrl: 'http://localhost:4001' } }).message, /https URL/);
    assert.equal(webProblem({ web: { cartsApiUrl: API_URL } }), null);
  });
});

describe('recording outputs', () => {
  const config = { auth0Domain: 'example.us.auth0.com', api: {}, web: { auth0ClientId: 'abc123', cartsApiUrl: '' } };

  test('the API URL becomes web.cartsApiUrl, without touching anything else', () => {
    const { config: next, changed } = withApiUrl(config, API_URL);
    assert.equal(changed, true);
    assert.deepEqual(next, { ...config, web: { ...config.web, cartsApiUrl: API_URL } });
    assert.equal(config.web.cartsApiUrl, '', 'the input is not modified');
    assert.equal(withApiUrl(next, API_URL).changed, false);
  });

  test('an API-only config gets no web section', () => {
    const apiOnly = { auth0Domain: 'example.us.auth0.com', api: {} };
    assert.deepEqual(withApiUrl(apiOnly, API_URL), { config: apiOnly, changed: false });
  });

  test('the store URL is recorded once, which triggers the second build', () => {
    const { config: next, changed } = withStoreUrl(config, STORE_URL);
    assert.equal(changed, true);
    assert.equal(next.web.storeUrl, STORE_URL);
    assert.equal(withStoreUrl(next, STORE_URL).changed, false);
  });

  test('reads one stack from the outputs file', () => {
    assert.deepEqual(stackOutputs({ [STACKS.api]: { ApiUrl: API_URL } }, STACKS.api), { ApiUrl: API_URL });
    assert.throws(() => stackOutputs({}, STACKS.web), /no outputs for DriftBeanWeb/);
  });
});
