# ADR-0011: The SPA is served from Cloudflare Workers static assets

Status: Accepted

Date: 2026-12-06

Supersedes: [ADR-0001 (static SPA on Firebase Hosting)](0001-static-spa-firebase-hosting.md) for hosting.

## Context

On 2026-12-06 the SPA was live in three places: Firebase Hosting (`hyperdatalab-paragraph-lab.web.app`, deployed by
`scripts/deploy.sh`), Vercel (`paper-lab.vercel.app`, the Vercel GitHub integration and `vercel.json`) and Cloudflare
Workers static assets (`paperlab.hyperdatalab.org`, PR #264, built from the `production` branch without a CSP). The
lab's rule is to use only Firebase and Cloudflare, and every backend piece (worker, D1, R2, Vectorize, GROBID
container) already runs on Cloudflare.

## Decision

The owner decided on 2026-12-06:

1. The SPA runs only on Cloudflare Workers static assets: Worker `hyperdatalab-paperlab`, custom domain
   `paperlab.hyperdatalab.org`, config in `wrangler.jsonc`, SPA fallback through `not_found_handling`.
2. Firebase Hosting is dropped. Application data already lives in the worker's D1 and R2 (ADR-0007), so no data
   moves. The unused Firebase client SDK is removed from the SPA, which signs in only through HyperDataLab SSO.
3. Deploys use `wrangler deploy`, through `scripts/deploy.sh`, which still requires green CI on the `main` commit.

Vercel is removed: `vercel.json` is deleted and the Vercel project is disconnected from the repository.

## Consequences

- Security headers (CSP and others) move from `firebase.json` to `public/_headers`; a test checks the CSP lists the
  origins the build uses.
- `localStorage` settings (9router key, scholar email, OpenAlex key) are per origin: users of the old web.app or
  vercel.app addresses enter them again on `paperlab.hyperdatalab.org`.
- The worker keeps verifying Firebase ID tokens for lab integrations (idea2hypothesis, Paper Fetch Hub, Writing Bank)
  under ADR-0009; only Firebase Hosting and the SPA's Firebase SDK go.
- Published JSON Schema `$id`s and Lab KG IRIs keep their `hyperdatalab-paragraph-lab.web.app` form: they are
  identifiers that consumers (Writing Bank, idea2hypothesis) already store. They stop resolving once Firebase
  Hosting is retired; moving them is a versioned contract change of its own.
- Owner actions outside the repo: disconnect and delete the Vercel project; retire the Firebase Hosting site (a 301
  redirect to `paperlab.hyperdatalab.org` for a few weeks, then disable); make sure `paperlab.hyperdatalab.org` is an
  allowed redirect/callback for the HyperDataLab SSO client and an allowed ResearchHub origin.
