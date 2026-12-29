# LLM Tracker

What Claude, OpenAI and Gemini offer today, what it costs and what changed, read from each
provider's own pages. It is live at **[llm.raizhost.com](https://llm.raizhost.com)** and runs on AWS.

[![CI](https://github.com/JadenRazo/llm-tracker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JadenRazo/llm-tracker/actions/workflows/ci.yml)
[![Deploy](https://github.com/JadenRazo/llm-tracker/actions/workflows/deploy.yml/badge.svg)](https://github.com/JadenRazo/llm-tracker/actions/workflows/deploy.yml)

[![The LLM Tracker home page: a chart of the best Claude, OpenAI and Gemini model over one year, measured by the Epoch Capabilities Index](https://cdn.jsdelivr.net/gh/JadenRazo/llm-tracker@d418af4d54114eaaf1bd88f4ecb57e8c39ba43d0/docs/previews/home-2026-12-28.png)](https://llm.raizhost.com)

*The home page on 28 December 2026. Scores: Epoch Capabilities Index by Epoch AI, CC BY 4.0.*

## At a glance

- **34 sources, three schedules.** 8 are read every 10 minutes, 15 every 30 minutes and 11 every 2 hours
  ([registry](src/lib/sources/registry.ts)).
- **New models appear without a release.** By calculation it takes at most about 14.5 minutes from the
  provider's page to the home page, and usually 5 to 8
  ([how that was worked out](docs/model-discovery-runbook.md#latency-provider-publishes---visible-on-the-home-page)).
- **Nothing is guessed.** Every specification carries its source and the date it was checked. A value that
  cannot be read says "Pending verification" or keeps its last verified value.
- **A broken source raises an alarm.** A workflow opens one GitHub issue per source that stays broken and
  closes it when the source reads well again
  ([past alerts](https://github.com/JadenRazo/llm-tracker/issues?q=label%3Asource-alert)).
- **A deploy must prove itself.** The run fails when a live page answers 200 but shows no data.

## Architecture

[![Architecture: visitors reach a Next.js Lambda function through CloudFront and API Gateway, three scheduled poller functions read public sources, and both sides share one PostgreSQL database](https://cdn.jsdelivr.net/gh/JadenRazo/llm-tracker@d418af4d54114eaaf1bd88f4ecb57e8c39ba43d0/docs/diagrams/architecture.png)](docs/diagrams/architecture.svg)

| Part | What it does |
| --- | --- |
| CloudFront | Serves pages from its cache for 1 to 60 minutes, depending on the page, and scripts and styles from S3 |
| Web function | Next.js 15 in an arm64 container on Lambda, behind API Gateway. It renders data pages from the database on each request |
| Poller functions | Three Lambda functions, started by EventBridge. Sources in a group run side by side, so one failure does not stop the others |
| PostgreSQL | On EC2, behind PgBouncer. Holds releases, models, lineups, benchmark results and the outcome of every poller run |
| GitHub Actions | Tests and deploys every change, and watches the public [health report](https://llm.raizhost.com/api/health) |

## How a new model reaches the site

[![Process: discover a model every 10 minutes, fill in its details every 2 hours, and notice and repair a source that breaks](https://cdn.jsdelivr.net/gh/JadenRazo/llm-tracker@d418af4d54114eaaf1bd88f4ecb57e8c39ba43d0/docs/diagrams/polling.png)](docs/diagrams/polling.svg)

1. **Discover.** A model is published only when the provider lists it and the model's own page says it is
   generally available. If that page is silent, a new model is held until the page is clear or a person decides.
2. **Fill in the details.** Price, context, limits and access are read one by one. One unreadable field never
   removes the others.
3. **Notice and repair.** The failed run is recorded, the health report gives the reason and an issue opens.
   The changed page becomes a test case before the reader is fixed.

The rules, and what to do when a provider rewrites its documentation, are in the
[model discovery runbook](docs/model-discovery-runbook.md). Benchmark sources and the rules for naming a
leader are in [benchmarks](docs/benchmarks.md).

## Delivery

[![Delivery pipeline: checks without AWS access, a deploy that updates and runs the pollers before the web function, and checks against the live site](https://cdn.jsdelivr.net/gh/JadenRazo/llm-tracker@d418af4d54114eaaf1bd88f4ecb57e8c39ba43d0/docs/diagrams/delivery.png)](docs/diagrams/delivery.svg)

1. **Check.** [`ci.yml`](.github/workflows/ci.yml) runs types, lint, regression tests, a build without a
   database and a poller build.
2. **Deploy.** [`deploy.yml`](.github/workflows/deploy.yml) signs in to AWS with OIDC, so GitHub stores no AWS
   key. It updates the pollers and runs each once before it switches the web function.
3. **Prove.** It then reads ten live pages, the feed and the health report, and compares each provider's
   flagship with the database. There is no automatic rollback: a failed run needs a person.

Rules for changing the deployment are in [docs/deployment.md](docs/deployment.md).

## Problems solved

| What broke | Why | What changed |
| --- | --- | --- |
| Pages showed "No events yet" for weeks while every check was green | The build has no database, so prebuilt pages were empty. Lambda's read-only disk could not replace them, and the CDN was allowed to keep them for a year | Data pages render on request, the cache time is short, CI refuses a prebuilt data page and the deploy looks for real rows |
| Poller fixes in this repository never reached production | The poller functions had been uploaded by hand and had no deploy path | They are built, updated and run in the same deploy as the site |
| Every scheduled run did nothing useful, although the test run passed | The test sent an empty event. The real schedule event has a `source` field, which the code took for its own setting | The setting has another name, and the deploy sends a real schedule event ([`lambda.ts`](src/lib/poller/lambda.ts)) |
| All Gemini details failed at once on 15 December 2026 | Google changed the form of all its model pages | The site kept its last verified values, three issues opened that day and [#41](https://github.com/JadenRazo/llm-tracker/pull/41) closed them on 18 December (UTC) |

## Run it yourself

You need Node 22.12 or newer and PostgreSQL.

```bash
cp .env.example .env            # fill in DATABASE_URL and ADMIN_TOKEN
npm install
createdb claude_tracker         # the database keeps its original name
npm run db:push                 # create the tables
npm run dev                     # http://localhost:3200
```

`npm run dev` also starts the pollers, which read the live sources. Use `DISABLE_CRON=1 npm run dev` to work on
the pages alone.

Pages also open without a database. They then say "temporarily unavailable", which is not the same as an empty
list. The code keeps the two apart, so an outage never looks like a site with nothing to show.

To run one source by hand, on your own machine only:

```bash
curl -X POST "http://localhost:3200/api/admin/run-poller?source=npm_claude_code" \
     -H "X-Admin-Token: $ADMIN_TOKEN"
```

To add a tip or guide, create `content/tips/my-tip.md` or `content/guides/my-guide.md` with the
[frontmatter described here](content/tips/README.md). It appears with the next build.

## Feeds and health

- `/rss.xml` holds all providers. `/claude/rss.xml`, `/openai/rss.xml` and `/gemini/rss.xml` hold one each. A feed
  that cannot be read answers 503 and is not cached.
- `GET /api/health` reports the database, the age of the last poller run and every source that fails, is out of
  date or has never run. It always answers HTTP 200, because Lambda uses it to see if the function is ready. A
  monitor must look for `"ok": true` in the body.

## Known limits

- The alert workflow asks for a run every 15 minutes, but GitHub starts scheduled runs late. From 15 to 28 December
  2026 it ran about four times a day, so an issue can open several hours after a source breaks.
- GitHub calls are made without an account in production, which allows 60 requests an hour. Bursts can be refused
  until the hour is over.
- When a provider rewrites its documentation, a person has to update the reader.

## Documentation

| Topic | Page |
| --- | --- |
| Model discovery, alerts and repair | [model-discovery-runbook.md](docs/model-discovery-runbook.md) |
| Benchmark sources and comparison rules | [benchmarks.md](docs/benchmarks.md) |
| Release dates and older models | [model-history.md](docs/model-history.md) |
| Deployment rules | [deployment.md](docs/deployment.md) |
| Layout rules for phones | [mobile-layout.md](docs/mobile-layout.md) |
| Security reports | [SECURITY.md](SECURITY.md) |

Built with Next.js 15, React 19, TypeScript, Tailwind CSS 4, PostgreSQL, Drizzle ORM and cheerio. The project is
not affiliated with Anthropic, OpenAI or Google.
