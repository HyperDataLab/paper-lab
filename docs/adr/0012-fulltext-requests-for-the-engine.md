# ADR-0012: Full-text requests from the engine, analysed on the server

Status: Accepted

Date: 2026-12-06

## Context

The idea2hypothesis engine (Full mode) needs the full text of the papers it picks. Today it can only read papers whose
PDF is already in R2 (`papers/<doiKey>.pdf`, read through `POST /grobid/fulltext`) or whose paper model someone already
published from the browser. Every other DOI ends up in `fulltext_missing_dois` and waits for a person.

Paper Fetch Hub (`HyperDataLab/paper-fetch-hub`) already queues and downloads PDFs (open sources first, then the lab's
library accounts) and exposes a lab API for PaperLab (its PRD §9I): `POST /lab/v1/requests`, `POST /lab/v1/status` and
`POST /lab/v1/pdf`, which copies a finished PDF to `paperlab/pdfs/{sha256}.pdf`. That API accepts only a signed-in
person's Firebase ID token, and the Hub's PRD says PaperLab polls only while a person has the page open.

The paper model (`paper-model-v1`) is built in the browser: `src/core/grobid/parseTei.ts` uses `DOMParser`, which
Cloudflare Workers do not provide.

## Decision

The owner decided on 2026-12-06:

1. **One pipeline in the worker.** `paperlab-pdf-worker` takes DOI lists from the engine (`/v1/fulltext/*`), records them
   in D1 `paperlab-data`, gets each PDF, analyses it and reports per-DOI state: `queued`, `downloading`, `analysing`,
   `ready`, `failed`, `not_found`.
2. **Lab store.** Full-text papers live in the lab scope (ADR-0008), so a later run that names the same DOI gets `ready`
   at once. A request records the engine's run id and, when given, its ResearchHub project, for tracing only.
3. **Analysis is parse, paper model and passage index only.** GROBID TEI, the same `src/core` code the browser uses to
   build the paper record and `paper-model-v1`, a size check (at least 2 sections and 3,000 characters, else `failed`
   with a reason), publish, then the existing passage index. No experiment facts or other LLM analysis in this phase.
4. **PDF sources, in order:** a PDF already in R2; the open-access copy through the existing OpenAlex route; Paper Fetch
   Hub; a manual upload in PaperLab.
5. **Paper Fetch Hub stays the downloader.** PaperLab does not run its own download queue. The worker's cron sends new
   DOIs to the Hub, polls the state of waiting DOIs at most every 10 minutes each, and takes finished PDFs.
6. **Worker-to-worker call.** The Hub adds a `WorkerEntrypoint` RPC with the three lab operations, reachable only over a
   service binding from `paperlab-pdf-worker` on the same Cloudflare account. No shared key is created. The `/lab/v1`
   HTTP routes stay as they are for the browser. The Hub records the engine user's email as the requester.
7. **Server-side parsing.** `parseTei` takes its XML parser as an argument: `DOMParser` in the browser, `linkedom` in the
   worker. A test builds the paper model from the same TEI fixtures in both and requires the same SHA-256.
8. **Analysis runs on Cloudflare Queues**, for retries and bounded concurrency in front of the GROBID container. The
   existing 5-minute cron does the Hub sync.

## Consequences

- New D1 migration (`fulltext_request`, `fulltext_item`, `fulltext_task`) and a Queues producer/consumer on the worker.
- `linkedom` becomes a worker dependency; the worker bundle size is checked in CI.
- A change in `paper-fetch-hub`: the RPC entrypoint and an edit to its PRD §9I polling rule. The Hub's acceptance tests
  PF-42..44 must still pass.
- The engine's stage 6 sends missing DOIs, waits for states, and blocks Full mode below 70 % `ready` (at least 5 papers).
- PaperLab gets an admin page (Quản trị → Full text) listing DOI states, with manual upload for `not_found` items.
- Library-account PDFs stay inside the lab: every route that returns a PDF or its text still needs a lab sign-in.
