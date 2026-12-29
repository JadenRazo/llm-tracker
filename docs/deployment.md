# Deployment rules

Production runs on AWS. A push to `main` runs CI, and a green CI run starts
`.github/workflows/deploy.yml`. The steps are drawn in
[diagrams/delivery.svg](diagrams/delivery.svg). This page holds what must stay true when you change them.

The SVG files in `docs/diagrams/` are the editable source of the pictures. The PNG files are made from them at
twice the size.

## The pollers ship with the site

The three scheduled poller functions (Zip, nodejs22.x, arm64, handler `index.handler`, group chosen by the `TIER`
variable) are built by `npm run build:poller`, an esbuild bundle of `src/lib/poller/lambda.ts`. The same deploy
job updates them and runs each once, so a bundling mistake fails the pipeline instead of showing up at the next
scheduled run.

Before this existed the pollers had **no deploy path at all**. They were uploaded by hand and last changed on
2026-06-22, while `deploy.yml` updated only the web image, so no source fix in this repository could reach them.
Do not remove those steps: a poller change that is not deployed looks exactly like a poller change that does not
work.

## The account number is a secret

`deploy.yml` reads the AWS account number from the repository secret `AWS_ACCOUNT_ID`. It is part of the image
address, the assets bucket and the deploy role. Without the secret, the deploy stops at the AWS sign-in, before
anything ships. GitHub also hides the number in the public logs.

## AWS resource names

The AWS resource names still contain `claude-tracker`, although this repository was renamed to `llm-tracker` on
2026-08-20. That is deliberate. Lambda functions, ECR repositories, S3 buckets and IAM roles cannot be renamed in
place, so a change means destroying and recreating roughly eighteen live resources with downtime, for names no
visitor sees. They are managed with Terraform outside this repository. Rename them there or not at all.

The database is still called `claude_tracker` for the same reason.

**The deploy role trusts only `main` of a repository with exactly this name.** Renaming the repository again
without widening that trust first breaks every deploy, because the token GitHub issues carries the new name.
Accept both names, rename, verify a deploy, then remove the old one.

## Rendering: do not bring back ISR

Every database-backed route sets `export const dynamic = "force-dynamic"` and gets an explicit `Cache-Control` in
`next.config.ts`. This is not a style preference:

- The Lambda runs a container image with a **read-only filesystem**, so Next's incremental cache cannot store a
  new version of a page. `cache-handler.cjs` keeps them in the memory of one container, and they are lost with it.
- CI builds with **no `DATABASE_URL`**, by design, because the build must not need the production database. A page
  prebuilt into the image is therefore empty.
- Together those meant that any container with a cold cache served empty pages, and CloudFront kept whichever
  answer it happened to get for up to a year, through Next's default `expireTime`
  (`stale-while-revalidate=31535700`).

`expireTime` is now capped at one hour, the CDN times are short and explicit, and the deploy fails if a page it
checks renders an empty state.

## The older path

`docker compose up -d --build` behind Caddy (`deploy/caddy/llm.raizhost.com.Caddyfile`) still works for local or
fallback hosting. That file also holds the redirect from `claude.raizhost.com`. It is **not** how production is
served.
