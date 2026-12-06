# Architecture Decision Records

Format: MADR-lite. One file per decision, `NNNN-title.md`, never edited after acceptance (supersede instead).

| ADR  | Title                                                          | Status             |
| ---- | -------------------------------------------------------------- | ------------------ |
| 0001 | Static SPA on Firebase Hosting                                 | Superseded by 0011 |
| 0002 | Local-first storage, no remote database in MVP                 | Accepted           |
| 0003 | LLM through owner-supplied 9router                             | Accepted           |
| 0004 | Hybrid NLP behind a SyntaxProvider interface                   | Accepted           |
| 0005 | Option: self-host everything on an Oracle Cloud Always Free VM | Proposed           |
| 0007 | Central lab store replaces browser-local storage               | Accepted           |
| 0008 | Two sign-ins, two scopes (Firebase lab, SSO project)           | Accepted           |
| 0010 | PaperLab does not integrate with MCP servers                   | Accepted           |
| 0011 | SPA served from Cloudflare Workers static assets               | Accepted           |
| 0012 | Full-text requests from the engine, analysed on the server     | Proposed           |
