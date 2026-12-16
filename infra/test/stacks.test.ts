// Template checks for the two AWS stacks. Synthesis only: no AWS credentials, Docker or deployment needed.
//   npm --prefix infra test
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, test } from 'vitest';
import { ApiStack } from '../lib/api-stack.js';
import { ConfigError, parseConfig } from '../lib/config.js';
import { WebStack } from '../lib/web-stack.js';

const shared = { auth0Domain: 'example.us.auth0.com', auth0Audience: 'https://api.driftbean.example' };
const API_URL = 'https://d111111abcdef8.cloudfront.net';

// Each stack in an App of its own: neither may need the other to synthesize.
function apiTemplate(api: ConstructorParameters<typeof ApiStack>[2]['api'] = { poppyAgents: 'https://agent.example/agent.json' }) {
  return Template.fromStack(new ApiStack(new App(), 'DriftBeanApi', { ...shared, api }));
}
function webTemplate() {
  return Template.fromStack(
    new WebStack(new App(), 'DriftBeanWeb', { ...shared, web: { auth0ClientId: 'abc123', cartsApiUrl: API_URL } })
  );
}

/** The single container's environment, as name → value. */
function environment(template: Template): Record<string, unknown> {
  const [task] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
  const env = task?.Properties.ContainerDefinitions[0].Environment as { Name: string; Value: unknown }[];
  return Object.fromEntries(env.map((e) => [e.Name, e.Value]));
}

/** The CloudFront distribution's logical ID. */
function distributionId(template: Template): string {
  const [id] = Object.keys(template.findResources('AWS::CloudFront::Distribution'));
  return id!;
}

describe.each([
  ['DriftBeanApi', apiTemplate],
  ['DriftBeanWeb', webTemplate],
])('%s', (_name, build) => {
  const template = build();

  test('stands alone: no exports or imports between stacks', () => {
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toContain('Fn::ImportValue');
    for (const output of Object.values(template.toJSON().Outputs as Record<string, { Export?: unknown }>)) {
      expect(output.Export).toBeUndefined();
    }
  });

  test('one ARM64 task, replaced before the old one stops', () => {
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      RuntimePlatform: { CpuArchitecture: 'ARM64', OperatingSystemFamily: 'LINUX' },
    });
    template.hasResourceProperties('AWS::ECS::Service', {
      DesiredCount: 1,
      DeploymentConfiguration: Match.objectLike({ MinimumHealthyPercent: 100, DeploymentCircuitBreaker: { Enable: true, Rollback: true } }),
    });
  });

  test('the ALB is internal and reached through a CloudFront VPC origin', () => {
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', { Scheme: 'internal' });
    template.resourceCountIs('AWS::CloudFront::VpcOrigin', 1);
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
      }),
    });
  });

  test('no NAT gateway', () => {
    template.resourceCountIs('AWS::EC2::NatGateway', 0);
  });

  test('runs in production mode and never enables the test agent', () => {
    const env = environment(template);
    expect(env.NODE_ENV).toBe('production');
    expect(env).not.toHaveProperty('POPPY_TEST_AGENT');
  });
});

describe('DriftBeanApi', () => {
  test('PUBLIC_ORIGIN is its own CloudFront URL', () => {
    const template = apiTemplate();
    expect(environment(template).PUBLIC_ORIGIN).toEqual({
      'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [distributionId(template), 'DomainName'] }]],
    });
    template.hasOutput('ApiUrl', {});
  });

  test('passes the allowed agents and health-checks /health', () => {
    const template = apiTemplate();
    expect(environment(template).POPPY_AGENTS).toBe('https://agent.example/agent.json');
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', { HealthCheckPath: '/health' });
  });

  test('uses memory storage unless an Upstash secret is named', () => {
    const [task] = Object.values(apiTemplate().findResources('AWS::ECS::TaskDefinition'));
    expect(task?.Properties.ContainerDefinitions[0].Secrets).toBeUndefined();

    const withRedis = apiTemplate({ upstashSecretName: 'driftbean/upstash' });
    const [redisTask] = Object.values(withRedis.findResources('AWS::ECS::TaskDefinition'));
    const names = (redisTask?.Properties.ContainerDefinitions[0].Secrets as { Name: string }[]).map((s) => s.Name);
    expect(names).toEqual(['KV_REST_API_URL', 'KV_REST_API_TOKEN']);
  });
});

describe('DriftBeanWeb', () => {
  test('APP_BASE_URL and POPPY_DOMAIN are its own CloudFront URL; CARTS_API_URL comes from the config', () => {
    const template = webTemplate();
    const id = distributionId(template);
    const env = environment(template);
    expect(env.APP_BASE_URL).toEqual({ 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [id, 'DomainName'] }]] });
    expect(env.POPPY_DOMAIN).toEqual({ 'Fn::GetAtt': [id, 'DomainName'] });
    expect(env.CARTS_API_URL).toBe(API_URL);
    template.hasOutput('StoreUrl', {});
  });

  test('secrets come from Secrets Manager, not the environment', () => {
    const template = webTemplate();
    const env = environment(template);
    expect(env).not.toHaveProperty('AUTH0_SECRET');
    expect(env).not.toHaveProperty('AUTH0_CLIENT_SECRET');
    const [task] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
    const names = (task?.Properties.ContainerDefinitions[0].Secrets as { Name: string }[]).map((s) => s.Name);
    expect(names).toEqual(['AUTH0_SECRET', 'AUTH0_CLIENT_SECRET']);
    template.resourceCountIs('AWS::SecretsManager::Secret', 2);
  });

  test('caches only Next static assets', () => {
    webTemplate().hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: [Match.objectLike({ PathPattern: '/_next/static/*' })],
      }),
    });
  });
});

describe('parseConfig', () => {
  const base = { auth0Domain: 'https://example.us.auth0.com/', auth0Audience: 'https://api.driftbean.example' };

  test('reads only the selected stacks, so the API deploys before web.cartsApiUrl is known', () => {
    const raw = { ...base, api: {}, web: { auth0ClientId: 'abc123', cartsApiUrl: '' } };
    const config = parseConfig(raw, ['api']);
    expect(config.auth0Domain).toBe('example.us.auth0.com');
    expect(config.api).toEqual({ poppyAgents: undefined, upstashSecretName: undefined });
    expect(config.web).toBeUndefined();
    expect(() => parseConfig(raw)).toThrow(/web\.cartsApiUrl[\s\S]*FIX: Deploy the API first/);
  });

  test('requires an https audience and https API URL', () => {
    expect(() => parseConfig({ ...base, auth0Audience: 'http://localhost:4000', api: {} })).toThrow(ConfigError);
    expect(() =>
      parseConfig({ ...base, web: { auth0ClientId: 'abc123', cartsApiUrl: 'http://localhost:4001' } })
    ).toThrow(/web\.cartsApiUrl must be an https URL/);
  });

  test('rejects the example placeholders and an empty config', () => {
    expect(() => parseConfig({ ...base, auth0Domain: 'your-tenant.us.auth0.com', api: {} })).toThrow(/placeholder/);
    expect(() => parseConfig({ ...base, web: { auth0ClientId: 'YOUR_WEB_APP_CLIENT_ID', cartsApiUrl: API_URL } })).toThrow(
      /placeholder/
    );
    expect(() => parseConfig(base)).toThrow(/nothing to deploy/);
  });
});
