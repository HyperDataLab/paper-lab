# PaperLab

Evaluate and revise one English scientific paragraph at the paragraph and sentence level, based on
Joshua Schimel, _Writing Science_ (2012), Ch. 11–16. Part of HyperDataLab's paper-understanding toolset.

- Spec: [docs/PRD.md](docs/PRD.md) · Roadmap: [docs/ROADMAP.md](docs/ROADMAP.md) · Decisions: [docs/adr](docs/adr)
- Engineering rules: [AGENTS.md](AGENTS.md) · UI rules: [DESIGN.md](DESIGN.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

PaperLab uses HyperDataLab SSO to open a ResearchHub project. The existing API Workers store lab data in Cloudflare D1 and R2. AI requests use the owner's 9router.

> Scores and thresholds are product heuristics that need empirical calibration; they are not claims made by the book.

## Deploy to Cloudflare Workers

`hyperdatalab-paperlab` serves the SPA at `paperlab.hyperdatalab.org` using Cloudflare Workers static assets. `wrangler.jsonc` configures the custom domain and SPA fallback. Public build values live in `.env.production`, and response headers live in `public/_headers`.

- Run `npm run preview` to build and serve the SPA locally with Wrangler.
- For an owner-approved release, authenticate GitHub CLI and Wrangler, then run `npm run deploy` from a clean `main`. It runs `scripts/deploy.sh`, which pulls with `--ff-only`, requires successful CI on the exact commit, builds the SPA and runs `npx wrangler deploy`.
