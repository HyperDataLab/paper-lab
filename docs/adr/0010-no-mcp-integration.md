# ADR-0010: PaperLab does not integrate with MCP servers

Status: Accepted

Date: 2026-12-06

Supersedes: the "Calling the tools" section of [TOPIC-CHECK.md](../plans/TOPIC-CHECK.md) (lab-research Worker
client), step 3 of [SEMANTIC_LAYER.md](../plans/SEMANTIC_LAYER.md) (MCP / agent tools) and the planned
`search_passages` MCP tool in [PASSAGE_INDEX.md](../plans/PASSAGE_INDEX.md).

## Context

Topic check, reference audit and the AutoResearch literature search called the lab's MCP server
(HyperDataLab/lab-research-mcp) through its JSON API `POST /v1/tools/{name}`. The Playground listed and ran its
tools, Vite proxied `/lab-research-mcp`, and the semantic registry was exported as a JSON file so the MCP server
could ship a copy. Those tools are thin wrappers over OpenAlex and Crossref.

The owner decided on 2026-12-06 that PaperLab no longer integrates with MCP. lab-research-mcp keeps running on
its own for other clients.

## Decision

- PaperLab does not call, proxy, configure or export anything for an MCP server.
- When PaperLab needs a capability an MCP tool offers, it integrates it directly: public scholarly APIs
  (OpenAlex, Crossref) from the browser, or a route of the PaperLab worker.
- Topic check (duplication test, gap saturation, debate map, citation trajectory), reference audit and the
  AutoResearch `search_papers` read tool now use `src/shared/literature/`, a browser client for OpenAlex and
  Crossref that returns the same output shapes the MCP tools returned. Semantic Scholar enrichment is dropped
  because it needs an API key.
- The Playground module (its only content was the "Lab Research MCP" section; removed entirely at the owner's
  request), the Vite proxy, `VITE_LAB_RESEARCH_URL`,
  `LAB_RESEARCH_MCP_PROXY_TARGET` and the semantic registry JSON export (`npm run semantic:export`,
  `docs/semantic/registry.json`) are removed. The registry itself stays in `src/core/semantic/` because the app
  uses it.

## Consequences

- Topic check and reference audit work without deploying or configuring another Worker and without signing in to
  it. OpenAlex and Crossref see requests from the user's browser, with the scholar contact email for their polite
  pools; CSP already allows both.
- OpenAlex has required a free API key (`api_key`) since 2026-02-13; without one the daily budget is for demos
  only. Each user enters their key in Cài đặt → Tra cứu bài báo; it stays in `localStorage` and is sent only to
  `api.openalex.org`, never stored in saved corpus URLs.
- There is no server-side cache or shared OpenAlex key for these calls; heavy use is limited by the public API
  rate limits, which the client handles with retries.
- External services, lab-research-mcp included, may still call the PaperLab worker with their own tokens under
  ADR-0009. That is them using PaperLab's API, not PaperLab integrating MCP.
- Agents that need PaperLab data (idea2hypothesis) use the worker routes, for example `POST /v1/passages/search`.
