import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, it } from 'vitest';

const headers = readFileSync('public/_headers', 'utf8');
const env = parseEnv(readFileSync('.env.production', 'utf8'));
const appOrigin = 'https://paperlab.hyperdatalab.org';

function rulesFor(path: string) {
  const block = headers.split(/^(?=\/)/mu).find((rule) => rule.split(/\r?\n/u)[0] === path);
  if (!block) throw new Error(`Missing header rule for ${path}`);
  return block
    .trimEnd()
    .split(/\r?\n/u)
    .slice(1)
    .map((line) => line.trim());
}

const globalRules = rulesFor('/*');

it('allows production endpoints in the site-wide CSP', () => {
  const policies = globalRules.filter((rule) => rule.startsWith('Content-Security-Policy:'));
  expect(policies).toHaveLength(1);
  const directives = new Map(
    policies[0]!
      .slice('Content-Security-Policy:'.length)
      .split(';')
      .map((directive) => {
        const [name, ...sources] = directive.trim().split(/\s+/u);
        return [name, sources] as const;
      }),
  );
  const connections = directives.get('connect-src');
  // *_ORIGINS is a postMessage allowlist. The popup exchanges tokens at the SSO base URL.
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('VITE_') || !key.endsWith('_URL') || !value) continue;
    const { origin } = new URL(value, appOrigin);
    expect(connections, key).toContain(origin === appOrigin ? "'self'" : origin);
  }
  // The project LLM relay and scholarly API endpoints are set in code.
  expect(connections).toEqual(
    expect.arrayContaining([
      'https://writing-lab-api.hyperdatalab.workers.dev',
      'https://api.openalex.org',
      'https://api.crossref.org',
      'https://api.unpaywall.org',
      'https://api.semanticscholar.org',
      'https://www.ebi.ac.uk',
      'https://arxiv.org',
    ]),
  );
  expect(directives.get('style-src')).toContain('https://fonts.googleapis.com');
  expect(directives.get('font-src')).toContain('https://fonts.gstatic.com');
  // Cloudflare injects its Web Analytics beacon into pages it serves.
  expect(directives.get('script-src')).toEqual(["'self'", 'https://static.cloudflareinsights.com']);
  expect(connections).toContain('https://cloudflareinsights.com');
  expect(directives.get('frame-src')).toEqual(["'none'"]);
  expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
});

it('revalidates SPA routes and replaces that cache policy for fingerprinted assets', () => {
  expect(headers.indexOf('/assets/*')).toBeGreaterThan(headers.indexOf('/*'));
  expect(globalRules).toContain('Cache-Control: no-cache');
  expect(globalRules).toContain('X-Content-Type-Options: nosniff');
  expect(globalRules).toContain('Referrer-Policy: strict-origin-when-cross-origin');
  expect(rulesFor('/assets/*')).toEqual([
    '! Cache-Control',
    'Cache-Control: public, max-age=31536000, immutable',
  ]);
});
