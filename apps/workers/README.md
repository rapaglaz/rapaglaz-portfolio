# Cloudflare Workers

The Workers behind `rapaglaz.de`. Each folder holds one Worker, and its `wrangler.jsonc` is the
source of truth for this Worker. In Cloudflare the Workers of this repository carry the prefix
`rapaglaz-` (for example `rapaglaz-cv-download`), so that they stand apart from the Workers of other
sites in the same account; the folders and Nx projects keep the short names. `site-fallback` keeps
its old name, because it has no routes and is removed after the rollback window.

| Worker                                        | Endpoint                         | Bindings and settings                                                                                                                                                       |
| --------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`cv-download`](./cv-download/)               | `GET /download?file=cv/<name>`   | R2 `PORTFOLIO_FILES` (`portfolio-files`), secret `TURNSTILE_SECRET`, rate limiter `DOWNLOAD_RATE_LIMITER` (10 per 60 s per IP); optional and not set: var `ALLOWED_ORIGINS` |
| [`feature-flag`](./feature-flag/)             | `GET /feature-flag/<name>`       | KV `KV` (namespace `PORTFOLIO_FLAGS`), values `true` or `false`                                                                                                             |
| [`portfolio-settings`](./portfolio-settings/) | `GET` or `HEAD /config`          | none; the Turnstile site key is public by design                                                                                                                            |
| [`site-fallback`](./site-fallback/)           | none since 2026-12-15            | none; no routes since the cutover to `site`, see [Offline page](#offline-page)                                                                                              |
| [`site`](./site/)                             | all other paths of `rapaglaz.de` | none; Workers Static Assets with the app build, not an Nx project, see [Static site](#static-site)                                                                          |

## Offline page

The portfolio pages come from a separate web host, not from Cloudflare. When this host is down,
Cloudflare answers with its own error page (for example 521). `site-fallback` replaces such an error
with a page of the portfolio, so that a visitor sees a clear message instead of a technical one.

- The Worker passes every request to the origin. For a `GET` or `HEAD` request, an answer with
  status 500 or higher (or a failed request) becomes the page in
  [`site-fallback/offline.html`](./site-fallback/offline.html), with status 503, `Retry-After` and
  `Cache-Control: no-store`, so that crawlers and caches do not keep it. Other answers and other
  methods are not changed.
- The page has only inline CSS and an inline font (Manrope 700, latin, as a data URI from
  `@fontsource/manrope`), because nothing else is available during the outage. The language follows
  the path (`/de`, otherwise English).
- The one script is [`reload-script.ts`](./site-fallback/reload-script.ts). Every minute, and when the
  tab becomes visible, it asks the same address with `HEAD` and reloads the page only when the answer
  is no longer a server error, so a reader is not interrupted while the origin is down. The Worker
  puts the text into the page and computes the SHA-256 hash for the Content-Security-Policy from the
  same text, so `script-src` allows only this script and `connect-src` only the own address.
- The texts are in [`index.ts`](./site-fallback/index.ts) and fill the `[[tokens]]` of the HTML file.
  Transloco is not available in a Worker, so these two languages are kept by hand.
- Routes are added in the dashboard (Workers Routes), only for the pages and not for the assets, so
  that the daily request limit of the Free plan is not used for every image or script:
  `rapaglaz.de/en*` and `rapaglaz.de/de*`. The routes of the
  other Workers (`/config`, `/feature-flag/*`, `/download`) are more specific and stay unchanged.
  Until the routes exist, a deploy of this Worker has no effect on the site.
- The routes were removed at the cutover to [`site`](#static-site) on 2026-12-15: the pages no
  longer come from netcup, so there is no origin that can fail. The Worker stays until the netcup
  web host is cancelled, as the rollback of the cutover needs its routes.
- Preview: open `offline.html` in a browser; the tokens stay visible there. The specs check the
  finished page for both languages.

The frontend validates `/config` and `/feature-flag` with Valibot and reads `/download` as a blob.
The download flow is described in [Security notes](../../docs/SECURITY.md).

## Static site

Since 2026-12-15 the Worker `site` serves the portfolio instead of the web host at netcup. Its
[`wrangler.jsonc`](./site/wrangler.jsonc) has no code and no bindings: Workers Static Assets serve
`dist/apps/rapaglaz-portfolio/browser`, and asset requests do not count against the daily request
limit of the Free plan.

- `site` is not an Nx project. The assets directory exists only after the app build, so the `check`
  and `deploy` targets of the other Workers would fail for it. The job `deploy-site-worker` in the
  main workflow downloads the build artifact, copies `index.csr.html` to `404.html` and deploys.
  The repository variable `DEPLOY_SITE_WORKER` must be `true`; a missing variable deploys nothing.
- The FTPS deploy to netcup keeps running until the cutover is final, so a rollback serves the
  current build.
- The dashboard rules run in front of the Worker: the Redirect Rules for `/` (by `Accept-Language`)
  and for `www.rapaglaz.de` (301 to the apex, path and query kept), the URL Rewrite Rules that map
  `/en`, `/en/`, `/de` and `/de/` to their `index.html`, and the header Transform Rule.
  `html_handling` is `none`, because the automatic trailing-slash handling would redirect the
  rewritten `/en/index.html` back to `/en`.
- `workers_dev` is `false`: the build was checked on workers.dev before the cutover only.
- `public/.assetsignore` keeps `.htaccess`, which only netcup reads, out of the upload.

Cutover on 2026-12-15 in the dashboard: the route `rapaglaz.de/*` for `site` was added and the
routes `rapaglaz.de/en*` and `rapaglaz.de/de*` of `site-fallback` were removed, as they would still
fetch the pages from netcup. The routes of the other Workers are more specific and stay. Rollback
while netcup still runs: remove the route of `site` and add the two routes of `site-fallback` again.

## Renaming the Workers

On 2026-12-16 the Workers got the prefix `rapaglaz-`. `wrangler deploy` with a new name creates a
new Worker and leaves the old one with its routes, so the switch happens in the dashboard:

1. Before the merge: `npx --yes wrangler@4.151.1 secret put TURNSTILE_SECRET --name rapaglaz-cv-download`
   (wrangler offers to create the Worker). The deploy of `rapaglaz-cv-download` fails without it.
2. After the merge, CI deploys the renamed Workers without routes; production does not change.
3. In the dashboard, move each route to the Worker with the new name and check the endpoint.
4. Rollback: move the routes back to the old Workers, which stay until the check is done.

## Configuration

- The routes are managed in the Cloudflare dashboard. The configs have no route keys and set
  `workers_dev` to `false`, so `wrangler deploy` does not change the routes.
- Bindings and vars are in `wrangler.jsonc`, and a deploy replaces the values in the dashboard.
- Secrets are set with `wrangler secret put`, and a deploy does not change them. `cv-download`
  marks `TURNSTILE_SECRET` as required, so its deploy fails without this secret.

## Nx targets

Each Worker is an Nx project with `test`, `typecheck`, `check` (`wrangler deploy --dry-run`, no
login needed), `deploy` and `lint`. `check` and `deploy` are defined once in `nx.json`. The lint
config [`eslint.config.mjs`](./eslint.config.mjs) does not extend the root config. It uses the same
TypeScript presets and shares the boundary rule.

## TypeScript

The Workers are written in TypeScript. Wrangler bundles `index.ts` itself, so the Workers need no
separate build step.

[`tsconfig.base.json`](./tsconfig.base.json) replaces the browser types of the root config with the
runtime types from `@cloudflare/workers-types` (`lib: es2022`, no DOM), so that `Request`,
`Response` and the bindings have the types of the Workers runtime. The package describes the latest
runtime, not the `compatibility_date` of a Worker. The `Env` type in each `index.ts` is written by
hand from the binding types of the package (`KVNamespace`, `R2Bucket`, `RateLimit`). Cloudflare
recommends `wrangler types` instead, but it writes about 600 kB of runtime types per Worker into the
repository.

The code can read only the names that `Env` lists. The wrangler-config spec checks that the spec
knows every `env` name that the code reads, and that `wrangler.jsonc` declares the bindings that the
Worker needs. `pnpm run typecheck` checks the sources and the specs.

## Deploy from CI

`deploy-workers` in `.github/workflows/main-branch-ci-cd.yaml` deploys from `main` after lint,
tests, the build and E2E pass. It deploys only the Workers that `nx affected` reports since the last
green run on `main`, so the changes of a canceled or failed run are not lost. Nx selects them by the
`workerSource` inputs of the `deploy` target, so a change of a spec file alone deploys nothing.
The Workers import no npm package, so `workerSource` lists no external dependency and a dependency
update alone deploys nothing either. A Worker that imports a package must add it to the
`externalDependencies` of `workerSource` in `nx.json`. It uses the secrets
`CLOUDFLARE_API_TOKEN` (Edit Cloudflare Workers) and `CLOUDFLARE_ACCOUNT_ID` of the `production`
environment.

Each deploy tags the Worker version with the short commit SHA and the commit subject, so
`wrangler deployments status` shows which commit is live.

## First deploy of a Worker

`wrangler deploy` replaces the bindings and vars of a Worker with the values in its
`wrangler.jsonc`. It does not merge them with the dashboard. On 2026-10-17, a deploy of
`feature-flag` from a config without bindings removed its KV binding, and the endpoint returned 500
until a rollback.

Steps before the first deploy:

1. Add every binding and var that the Worker uses to its `wrangler.jsonc`.
   `wrangler versions view <ID> --name <worker>` shows them for the active version, and
   `wrangler deployments status` shows the ID.
2. Run `pnpm run test:workers`. It fails when a config does not have a binding that the code needs,
   when the code reads an `env` name that the test does not know, or when `vars` sets
   `ALLOW_TEST_TOKEN`.
3. Run `pnpm run workers:check` and compare the bindings in its output with the active version.
4. Deploy with `pnpm nx deploy <worker>` and check that the output lists the same bindings. After a
   failed deploy, `wrangler rollback` in the Worker folder restores the previous version. Use the
   wrangler version from `nx.json`, the same version that the deploy target runs.

`site-fallback` has no bindings, so steps 1 and 3 have nothing to compare. The other three Workers went through these steps before `DEPLOY_WORKERS` was set to `true` on
2026-10-17. A new Worker goes through them before its first deploy from CI.

## Stopping deploys

The repository variable `DEPLOY_WORKERS` stops the Worker deploys. While it has any value other
than `true`, `deploy-workers` is skipped, for example during an incident or during a change of a
binding in the dashboard. A run with the skipped job is still green and becomes the base for the
next comparison. For this reason, Worker changes merged while the switch is off are not deployed
when it is on again. Deploy them manually:

```bash
pnpm nx deploy <worker>
```
