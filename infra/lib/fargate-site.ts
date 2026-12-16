// One public https site: a single Fargate task behind an internal ALB, published through a CloudFront VPC origin.
// Each stack builds its own (VPC included), so the API and the storefront deploy, update and delete independently.
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

export interface FargateSiteProps {
  /** The container image. */
  image: ecs.ContainerImage;
  /** The port the app listens on (it is also passed as PORT). */
  containerPort: number;
  /** The ALB health check path. */
  healthCheckPath: string;
  /** Status codes the health check accepts. @default '200' */
  healthyHttpCodes?: string;
  cpu: number;
  memoryLimitMiB: number;
  /** Extra CloudFront behaviors, by path pattern, that may be cached. */
  cachedPaths?: string[];
}

export class FargateSite extends Construct {
  readonly distribution: cloudfront.Distribution;
  readonly container: ecs.ContainerDefinition;
  readonly taskDefinition: ecs.FargateTaskDefinition;
  readonly service: ecs.FargateService;
  readonly cluster: ecs.Cluster;
  /** The site's public origin, `https://<id>.cloudfront.net`: a token until deployment. */
  readonly url: string;
  /** The site's public host name, without a scheme. */
  readonly domainName: string;

  constructor(scope: Construct, id: string, props: FargateSiteProps) {
    super(scope, id);

    // No NAT gateway: tasks sit in public subnets with a public IP so they can reach Auth0 and ECR, and accept
    // traffic only from the ALB. The ALB sits in isolated subnets, reachable only through CloudFront's VPC origin.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'origin', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    this.cluster = new ecs.Cluster(this, 'Cluster', { vpc });

    // CloudFront VPC origins connect from network interfaces CloudFront creates inside this VPC, so the VPC's own
    // range is the only source the ALB needs to accept.
    const albSecurityGroup = new ec2.SecurityGroup(this, 'AlbSecurityGroup', {
      vpc,
      description: 'Internal ALB: HTTP from CloudFront VPC origin interfaces in this VPC',
      allowAllOutbound: false,
    });
    albSecurityGroup.addIngressRule(ec2.Peer.ipv4(vpc.vpcCidrBlock), ec2.Port.tcp(80), 'CloudFront VPC origin');

    const alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc,
      internetFacing: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroup: albSecurityGroup,
    });

    const logGroup = new logs.LogGroup(this, 'Logs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.taskDefinition = new ecs.FargateTaskDefinition(this, 'Task', {
      cpu: props.cpu,
      memoryLimitMiB: props.memoryLimitMiB,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });
    this.container = this.taskDefinition.addContainer('App', {
      image: props.image,
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: id.toLowerCase() }),
      portMappings: [{ containerPort: props.containerPort }],
      environment: { PORT: String(props.containerPort), NODE_ENV: 'production' },
    });

    const taskSecurityGroup = new ec2.SecurityGroup(this, 'TaskSecurityGroup', {
      vpc,
      description: 'App task: traffic from the ALB only',
    });
    taskSecurityGroup.addIngressRule(albSecurityGroup, ec2.Port.tcp(props.containerPort), 'ALB');
    albSecurityGroup.addEgressRule(taskSecurityGroup, ec2.Port.tcp(props.containerPort), 'App task');

    // One task. Carts, orders and Poppy sessions live in the task's memory unless shared storage is configured, so a
    // second task would see different data. A deployment or restart starts with empty memory.
    this.service = new ecs.FargateService(this, 'Service', {
      cluster: this.cluster,
      taskDefinition: this.taskDefinition,
      desiredCount: 1,
      // Start the replacement before stopping the old task, so a deployment doesn't take the site down.
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [taskSecurityGroup],
      circuitBreaker: { rollback: true },
    });

    const listener = alb.addListener('Http', { port: 80, open: false });
    listener.addTargets('App', {
      port: props.containerPort,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [this.service],
      deregistrationDelay: Duration.seconds(10),
      healthCheck: {
        path: props.healthCheckPath,
        healthyHttpCodes: props.healthyHttpCodes ?? '200',
        interval: Duration.seconds(15),
        healthyThresholdCount: 2,
      },
    });

    const origin = origins.VpcOrigin.withApplicationLoadBalancer(alb, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
      httpPort: 80,
    });
    // Nothing is cached by default: every response depends on the caller. ALL_VIEWER forwards the viewer's Host,
    // cookies, query strings and headers (Authorization, DPoP and Poppy's signature headers) unchanged. Next.js
    // refuses a Server Action whose Origin doesn't match the Host, so the Host must be the public one.
    this.distribution = new cloudfront.Distribution(this, 'Cdn', {
      comment: `Drift Bean Demo ${id}`,
      defaultBehavior: {
        origin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
      },
      additionalBehaviors: Object.fromEntries(
        (props.cachedPaths ?? []).map((path) => [
          path,
          {
            origin,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          },
        ])
      ),
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_ALL,
    });

    this.domainName = this.distribution.distributionDomainName;
    this.url = `https://${this.domainName}`;
  }
}
