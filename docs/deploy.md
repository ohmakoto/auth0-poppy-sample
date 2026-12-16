# Deploy

Drift Bean Demo is two Node apps: a storefront and its API. Locally, `npm run dev` starts both. On Vercel, deploy them as **two projects connected to one repository**. The deploy button starts the API setup; it does not configure the tenant or deploy both apps in one click. On AWS, a CDK app deploys them as **two independent stacks**, so the API can run on AWS while the storefront runs on localhost.

[Requirements](#what-every-host-needs) · [Vercel](#vercel) · [AWS (CDK)](#aws-cdk) · [Keep deployments updated](#keep-your-deployment-up-to-date) · [Production checklist](#production-checklist)

## What every host needs

1. **Public https URLs.** Agents refuse plain http. Both apps need one: the storefront (`https://store.example.com`) and the API (`https://api.example.com`).
2. **Environment variables** (below). Never commit them.
3. **Tenant configuration.** Complete [tenant setup](tenant-setup.md), then use the production hosts in [Enable Poppy for a public store](tenant-setup.md#4-enable-poppy-for-a-public-store). Review its dry-run plan before applying it, preserve existing callback/logout/web-origin entries, and [register each allowed agent](tenant-setup.md#5-register-an-agent) with explicit scopes and DPoP. Run `auth0 poppy doctor <store-host>` after deployment.
4. **Shared storage** before you run more than one instance (see the [checklist](#production-checklist)).

## Deploy settings

| | Storefront | Carts API |
|---|---|---|
| Directory | `apps/web` | `apps/carts-api` |
| Install | `npm ci` | `npm ci` |
| Build | `npm run build` | none |
| Start | `npm start` | `npm start` |
| Port | `PORT`, default 3000 | `PORT`, default 4001 |
| Node | 22 | 22 |

Use the repository root as the build context, even when the app's working directory is a subdirectory. On Vercel, enable **Include source files outside of the Root Directory** so the monorepo's shared files are available. The container images for [AWS](#aws-cdk) are the exception: each app's `Dockerfile` builds from its own folder, which holds everything the app runs.

## Environment

| Variable | Storefront | API | Value |
|---|---|---|---|
| `AUTH0_DOMAIN` | yes | yes | Your tenant or its custom domain. Must match `auth.issuer` in `apps/web/poppy.json` |
| `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` | yes | | The storefront's Regular Web Application |
| `AUTH0_SECRET` | yes | | A new `openssl rand -hex 32`. Never reuse the development one |
| `APP_BASE_URL` | yes | | `https://` plus your store host |
| `AUTH0_AUDIENCE` | yes | yes | The API identifier. Local testing uses `http://localhost:4000`; for a public store use an https identifier such as `https://api.<your-store>`, because Poppy publishes it as a protected resource and the Poppy specification requires https URLs there. It is a name, not a URL that's fetched |
| `CARTS_API_URL` | yes | | The API's URL as the storefront reaches it. Use an internal address if both run in the same network |
| `PUBLIC_ORIGIN` | | yes | The API's public https origin. Agents sign it into every request, so it must match exactly |
| `POPPY_AGENTS` | | yes | Only the agents you allow, comma-separated |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | | optional | [Upstash Redis](https://upstash.com) credentials (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` also work). With them, carts, orders and Poppy Sessions are shared by every instance. Without them, the API keeps them in memory |
| `POPPY_DOMAIN` | optional | | Your store host (no scheme or port) if it differs from `APP_BASE_URL` |
| `PORT` | optional | optional | Listen port |

Never set `POPPY_TEST_AGENT` in production. The API refuses to start test-agent mode when `NODE_ENV=production`.

The storefront imports `apps/web/poppy.json`, the document `auth0 poppy setup --out apps/web/poppy.json` writes, and hands it to the SDK as it is. The file is gitignored, so a hosted build writes it from `apps/web/poppy.example.json` with `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID` and your public host (`POPPY_DOMAIN`, else `APP_BASE_URL`), plus `CARTS_API_URL` for the `apis` entry when it is https: set them at **build** time as well as at run time. To serve your own edited document instead, commit it under another name and copy it to `apps/web/poppy.json` in the build command.

---

## Vercel

Choose how to get your repository first:

- **Stay close to the sample:** [fork the sample](https://github.com/atko-cic/auth0-poppy-sample/fork), then import your fork into Vercel. This preserves the upstream relationship and makes [updates](#keep-your-deployment-up-to-date) easier.
- **Start an independent copy:** use the deploy button below. It creates a repository and the API project. It is a starting snapshot, not a subscription to future sample changes.

[![Deploy the API to Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fatko-cic%2Fauth0-poppy-sample&root-directory=apps%2Fcarts-api&project-name=driftbean-carts-api&repository-name=driftbean-poppy-sample&env=AUTH0_DOMAIN%2CAUTH0_AUDIENCE%2CPOPPY_AGENTS&envDescription=Your%20Auth0%20tenant%20domain%2C%20the%20API%20identifier%2C%20and%20the%20agents%20you%20allow&envLink=https%3A%2F%2Fgithub.com%2Fatko-cic%2Fauth0-poppy-sample%2Fblob%2FHEAD%2Fdocs%2Fdeploy.md%23environment)

1. **Deploy the API.** For a fork, choose **Add New → Project** in Vercel and import your fork; for a copy, use the button. Set Root Directory to `apps/carts-api`, enable **Include source files outside of the Root Directory**, and supply the API [environment variables](#environment). Copy the resulting API URL. The API uses Vercel's production hostname as its public origin; set `PUBLIC_ORIGIN` when using a custom domain.
2. **Deploy the storefront from the same repository.** Choose **Add New → Project**, import that repository again, and set Root Directory to `apps/web`. Enable **Include source files outside of the Root Directory**. Supply the storefront [environment variables](#environment), including `CARTS_API_URL` from step 1 and its expected `APP_BASE_URL`. Verify the actual hostname after deployment; correct `APP_BASE_URL` and redeploy if Vercel assigned a different one.
3. **Configure Auth0 for those hosts.** Follow [public-store setup](tenant-setup.md#4-enable-poppy-for-a-public-store) and [agent registration](tenant-setup.md#5-register-an-agent), preserving existing tenant URLs. Run `auth0 poppy doctor <store-host>` and the [browser and real-agent walkthroughs](testing.md).
4. **Check both Git connections.** Both Vercel projects should follow the same repository and production branch. Changes to an app then deploy from your repository; a deployment does not change Auth0 configuration for you.

Do not use a second clone button for the storefront: that creates a second repository and makes the two apps harder to keep together.

**Deployment Protection.** New Vercel projects can require a Vercel login to view them. That also blocks agents and Auth0's hand-off. Turn it off for the storefront and the API (Project → Settings → Deployment Protection) when you test with a real agent.

**Storage.** Vercel runs the API as functions, with separate memory for each instance. Configure the included Redis adapter or implement the storage contracts with your database before retaining customer data. Carts, orders and Poppy sessions can use shared storage; rate limits and activity history still need separate shared implementations. See the [production checklist](#production-checklist).

## AWS (CDK)

The CDK app in `infra/` deploys each app as its own stack. Each stack has a single Fargate task (ARM64) behind an internal load balancer, published over https by CloudFront at a `*.cloudfront.net` address:

| Stack | App | Public URL output |
|---|---|---|
| `DriftBeanApi` | Carts API | `ApiUrl`, which the stack also sets as the API's `PUBLIC_ORIGIN` |
| `DriftBeanWeb` | Storefront | `StoreUrl`, which the stack also sets as `APP_BASE_URL` and `POPPY_DOMAIN` |

The stacks share nothing: each has its own VPC, cluster and CloudFront distribution, and neither reads the other's outputs. Deploy, update or delete either one alone. The storefront finds the API through `web.cartsApiUrl` in the config, so it can also use an API hosted somewhere else.

### Before you start

- AWS credentials for the target account (`aws sts get-caller-identity` works), and the account and region bootstrapped once: `npx --prefix infra cdk bootstrap`.
- Docker running. `cdk deploy` builds the images for ARM64; on an x86 machine Docker needs QEMU emulation (Docker Desktop includes it).
- [Tenant setup](tenant-setup.md) completed, with an https API identifier (see `AUTH0_AUDIENCE` in [Environment](#environment)).
- `npm run install:infra`.

Copy `infra/aws.config.example.json` to `infra/aws.config.json` (gitignored) and fill it in. It holds only public values: the tenant domain, the API identifier, the allowed agents and the storefront's client ID. Leave out the section of a stack you don't deploy. Secrets never go in this file.

| Field | Used by | Value |
|---|---|---|
| `region` | both | AWS region. Defaults to your CLI's |
| `auth0Domain`, `auth0Audience` | both | As `AUTH0_DOMAIN` and `AUTH0_AUDIENCE` in [Environment](#environment) |
| `api.poppyAgents` | API | As `POPPY_AGENTS` |
| `api.upstashSecretName` | API | Optional. The name of a Secrets Manager secret you created, holding `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Without it, the API keeps data in its task's memory |
| `web.auth0ClientId` | storefront | The storefront's Regular Web Application |
| `web.cartsApiUrl` | storefront | The API's https URL. `npm run aws:deploy -- api` fills it in |
| `web.storeUrl` | storefront | Leave it empty. `npm run aws:deploy -- web` fills it in |

Run `npm run aws:deploy -- api --diff` (or `web`, or `all`) to review the changes before you deploy. CloudFront takes several minutes to create a distribution.

### API on AWS, storefront on localhost

```sh
npm run aws:deploy -- api
```

The command prints the `ApiUrl`. Set `CARTS_API_URL` to it in `.env.local`, keep `AUTH0_AUDIENCE` equal to `auth0Audience`, and restart `npm --prefix apps/web run dev`. Agents call the API at its public URL, which matches its `PUBLIC_ORIGIN`. Register them with that API's identifier as in [agent registration](tenant-setup.md#5-register-an-agent). The storefront itself stays on `http://localhost:3000`: you can sign in and shop in a browser, but agents reach a store only at a public https URL.

### Both apps on AWS

```sh
npm run aws:deploy -- all
```

This deploys the API, records its URL as `web.cartsApiUrl`, and then deploys the storefront. The storefront's build writes `poppy.json` with the store's own URL, and a CloudFront URL exists only after the first deployment. So the first storefront deployment is followed by a second build that carries the real URL; later deployments build once.

Then:

1. **Store the client secret.** The stack creates two secrets. `AUTH0_SECRET` is generated for you. `AUTH0_CLIENT_SECRET` holds a placeholder until you replace it, and sign-in fails until then. The command prints the secret's ARN and the service names. Run these from a shell where `AUTH0_CLIENT_SECRET` holds the web application's client secret:

   ```sh
   aws secretsmanager put-secret-value --secret-id <ClientSecretArn> --secret-string "$AUTH0_CLIENT_SECRET"
   aws ecs update-service --cluster <ClusterName> --service <ServiceName> --force-new-deployment
   ```

2. **Configure Auth0 for the store URL.** Follow [public-store setup](tenant-setup.md#4-enable-poppy-for-a-public-store) with the `StoreUrl` host and [register each agent](tenant-setup.md#5-register-an-agent), preserving existing tenant URLs. Review the dry-run plan before applying it.
3. **Check it.** Run `auth0 poppy doctor <store-host>` and the [browser and real-agent walkthroughs](testing.md).

### What to know

- **One task, in memory.** Each stack runs exactly one task. Without `api.upstashSecretName`, carts, orders and Poppy sessions live in the API task's memory, and every deployment or restart empties it. Do not raise the task count without shared storage (see the [checklist](#production-checklist)).
- **Network.** The load balancers have no public address; only CloudFront reaches them, through a VPC origin. There is no NAT gateway: tasks sit in public subnets with a public IP, so that they can reach Auth0 and pull their images, and accept connections only from their load balancer. CloudFront caches nothing except the storefront's `/_next/static/*`, and passes the viewer's host and headers through, including the Poppy signature and DPoP headers.
- **Cost.** Each stack runs a load balancer and a Fargate task around the clock, plus CloudFront traffic and two Secrets Manager secrets for the storefront. Delete a stack you no longer need.
- **Delete.** `npx --prefix infra cdk destroy DriftBeanWeb` (or `DriftBeanApi`). This also deletes the stack's secrets and logs. The tenant's callback and Poppy settings stay as they are until you change them.
- **Custom domains** are not set up by the stack. To use one, add it to the CloudFront distribution with an ACM certificate, then set it in the tenant and in `PUBLIC_ORIGIN` or `APP_BASE_URL`.

## Keep your deployment up to date

**Vercel automatically deploys commits from your connected repository. It does not automatically pull changes from the original sample into your fork or deploy-button copy.** Updating code and deploying that code are two separate steps.

### Recommended: fork, review, deploy

```text
Sample repository → update pull request in your fork → review and checks
                 → merge into your production branch → Vercel deploys each affected app
```

1. Fork the sample and connect both Vercel projects to that fork as described above.
2. When the sample changes, open the fork in GitHub and use **Sync fork → Update branch**, or open an upstream-update pull request when you need to review or reconcile local changes. Use GitHub's [fork-sync guide](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/working-with-forks/syncing-a-fork). **Syncing the production branch directly can deploy immediately**; use a review branch and pull request for production stores.
3. Run the repository checks, review both apps' preview deployments, and test sign-in, guest-cart merge, agent approval, checkout and disconnect before merging. A preview hostname needs its own matching Auth0/Poppy configuration; a successful build alone does not verify these flows.
4. Merge the update into the branch both Vercel projects track. Vercel deploys projects affected by the change; a docs-only update may be skipped by monorepo build settings. If both apps changed, verify both deployments. Their deployments are independent, not atomic.

Local customizations can conflict with upstream changes. Resolve those conflicts in the update branch; do not reset or force-push over the developer's work. Environment variables and Auth0 settings are not synced from Git: read any setup changes and apply them separately, with approval. Updates to stored data may also need a migration or backup before rollout.

### Can it be automatic?

Yes. An **opt-in scheduled GitHub Action in the developer's fork** can fetch a selected upstream branch or release and open or refresh an update pull request. Keep the merge manual by default. Require CI and the app checks above, give the updater only the repository permissions it needs, and keep tenant credentials out of the sync job. Make sure the PR creation mechanism triggers the required CI and Vercel checks; do not assume updates created with `GITHUB_TOKEN` trigger every downstream workflow.

An untouched demo can explicitly opt into auto-merge after required checks. Do not enable that by default for customized or production deployments: upstream code changes could otherwise change authentication, data handling or behavior without the developer's review.

**This repository does not currently install or enable a scheduled updater.** The deploy button only creates the copy and starts deployment; following this guide does not silently authorize future upstream changes.

### Already used the deploy button?

Your copy will still redeploy when you push changes to it. For upstream updates, compare and port changes into a review branch, or create a fresh fork and deliberately move your customizations before reconnecting both Vercel projects. Do not assume a deploy-button copy is a GitHub fork or that it shares mergeable history; review its history before adding an upstream remote or merging.

See [Vercel's Git deployment behavior](https://vercel.com/docs/deployments/git) and [Deploy Button documentation](https://vercel.com/docs/deploy-button).


## Plain Node (a VM, bare metal, or a buildpack host)

Install with `npm run install:all`. Run each service from a separate terminal or process manager, with the repository root as the working directory:

```sh
# API
PUBLIC_ORIGIN=https://api.example.com npm --prefix apps/carts-api start
```

```sh
# Storefront
npm --prefix apps/web run build
npm --prefix apps/web start
```

Put a reverse proxy or load balancer with TLS in front of each. Both apps honor `PORT`.

---

## Production checklist

- [ ] **https everywhere.** Agents reject http.
- [ ] **Tenant URLs.** Run `auth0 poppy setup` and `auth0 apps update` with your hosts (above).
- [ ] **`PUBLIC_ORIGIN` is right.** It must be the API's exact public https origin. A mismatch gives `claim_mismatch` for every agent.
- [ ] **Shared storage.** Set the Redis credentials (above) so carts, orders and Poppy Sessions are shared and survive restarts, or replace the stores in `apps/carts-api/src/storage/` with your own database. Without either, each instance has its own memory and a restart loses it.
- [ ] **Rate limits.** The limit in `policy.ts` is still per instance. Use a shared counter (for example Redis) when you scale out.
- [ ] **Activity log.** It is still in memory per instance. `GET /activity` shows every request only in development; in production it shows a signed-in customer their own entries. Send the log to your logging service as well.
- [ ] **Discovery.** `https://<store>/.well-known/poppy.json` answers with your production `issuer`. Check it with `auth0 poppy doctor <store host>`.
- [ ] **Agents.** [Register each agent](tenant-setup.md#5-register-an-agent) with the API, required scopes and `--require-dpop`, and list its metadata URL in `POPPY_AGENTS`.
- [ ] **Order limit.** Review `maxOrderCents` in `policy.ts`.
- [ ] **Secrets.** `AUTH0_SECRET` and the client secret come from your host's secret store, not the repo.
