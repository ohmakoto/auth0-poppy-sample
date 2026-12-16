import { fileURLToPath } from 'node:url';
import * as ecrAssets from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';

/** The repository's apps/ folder. */
const appsDir = fileURLToPath(new URL('../../apps/', import.meta.url));

/**
 * An app's image, built by `cdk deploy` from apps/<app>/Dockerfile with that folder as the build context (its
 * .dockerignore keeps node_modules and env files out). Built for ARM64, the tasks' architecture: on an x86 machine
 * Docker needs QEMU/binfmt (Docker Desktop has it).
 */
export function appImage(app: 'web' | 'carts-api', buildArgs?: Record<string, string>): ecs.ContainerImage {
  return ecs.ContainerImage.fromAsset(`${appsDir}${app}`, {
    platform: ecrAssets.Platform.LINUX_ARM64,
    buildArgs,
  });
}
