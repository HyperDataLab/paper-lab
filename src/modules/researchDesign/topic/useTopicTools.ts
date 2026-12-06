import { useState } from 'react';
import { z } from 'zod';
import {
  PaperSchema,
  trimDebate,
  trimDuplication,
  trimImpact,
  trimSaturation,
} from '@/core/topicCheck/evidence';
import type { TopicCheck } from '@/core/schemas/topicCheck';
import { getScholarEmail } from '@/shared/scholar/settings';
import { createLiteratureClient } from '@/shared/literature/client';
import type { Props } from './types';

type Kind = TopicCheck['evidence'][number]['kind'];
const metadata = z.object({ query_used: z.string().optional(), broadened_from: z.string().optional() });
/** The text the literature tools search with: the English keywords when given, else the statement. */
export function topicSearchText(check: TopicCheck, searchQuery = check.searchQuery): string {
  return searchQuery?.trim() || check.statement.trim();
}
export function useTopicTools({ check, change }: Props) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (kind: Kind, searchQuery = check.searchQuery) => {
    setRunning(true);
    setError(null);
    try {
      const query = topicSearchText(check, searchQuery);
      const refs = check.neighbours
        .map((n) => n.ref.trim())
        .filter(Boolean)
        .slice(0, 10);
      const client = createLiteratureClient({ email: getScholarEmail() });
      const inputs = {
        duplication: { question: query, mode: check.track === 'review' ? 'sr' : 'general', limit: 10 },
        saturation: { gap_statement: query, window_years: 10 },
        debate: { topic: query, window_years: 3, limit: 15 },
        impact: { refs },
      } as const;
      let output: unknown;
      if (kind === 'impact') {
        const papers = [];
        for (const ref of refs) {
          try {
            papers.push({
              ref,
              ok: true,
              paper: PaperSchema.parse(await client.getPaper({ id: ref })),
            });
          } catch (e) {
            setError(e);
            papers.push({ ref, ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        }
        output = { papers };
      } else if (kind === 'duplication') {
        output = await client.runDuplicationTest(inputs.duplication);
      } else if (kind === 'saturation') {
        output = await client.checkGapSaturation(inputs.saturation);
      } else {
        output = await client.mapTopicDebate(inputs.debate);
      }
      const meta = metadata.parse(output);
      const base = {
        id: crypto.randomUUID(),
        ranAt: new Date().toISOString(),
        input: inputs[kind],
        queryUsed: meta.query_used ?? (kind === 'impact' ? refs.join(', ') : query),
        ...(meta.broadened_from ? { broadenedFrom: meta.broadened_from } : {}),
      };
      const snapshot: TopicCheck['evidence'][number] =
        kind === 'duplication'
          ? { ...base, kind, result: trimDuplication(output) }
          : kind === 'saturation'
            ? { ...base, kind, result: trimSaturation(output) }
            : kind === 'debate'
              ? { ...base, kind, result: trimDebate(output) }
              : { ...base, kind, result: trimImpact(output) };
      change((c) => ({ ...c, evidence: [snapshot, ...c.evidence].slice(0, 20) }));
    } catch (e) {
      setError(e);
    } finally {
      setRunning(false);
    }
  };
  return { run, running, error };
}
