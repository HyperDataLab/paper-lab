import { DOMParser as Linkedom } from 'linkedom/worker';
import { expect, it } from 'vitest';
import { grobidPaper, grobidRecord, grobidTei } from '@/test/grobidFixtures';
import {
  authorNamesTei,
  headerAndCitationsTei,
  numberingTei,
  referenceDatesTei,
  structuredReferenceTei,
} from '@/test/fixtures/grobidTei';
import { buildPaperModel } from '../paperModel/buildPaperModel';
import { contentEtag } from '../paperModel/published';
import { mergeGrobidMetadata } from './merge';
import { parseGrobidTei } from './parseTei';

it.each(
  Object.entries({
    empty: '<TEI/>',
    grobidTei,
    headerAndCitationsTei,
    referenceDatesTei,
    structuredReferenceTei,
    authorNamesTei,
    continuous: numberingTei(2),
    gap: numberingTei(3),
  }),
)('produces the same canonical model SHA-256 with both XML parsers for %s', async (_, xml) => {
  const browser = parseGrobidTei(xml);
  const worker = parseGrobidTei(xml, {
    parseFromString: (source) => new Linkedom().parseFromString(source, 'text/xml') as unknown as Document,
  });
  expect(worker).toEqual(browser);
  const digest = (grobid: typeof browser) => {
    const { metadata } = mergeGrobidMetadata(null, grobidRecord(grobid), grobidPaper);
    return contentEtag(
      buildPaperModel({ paper: grobidPaper, grobid, metadata, now: new Date(grobidPaper.createdAt) }),
    );
  };
  expect(await digest(worker)).toBe(await digest(browser));
});
