import { describe, expect, it } from 'vitest';
import { grobidResult, grobidTei } from '@/test/grobidFixtures';
import {
  headerAndCitationsTei,
  structuredReferenceTei,
  referenceDatesTei,
  authorNamesTei,
} from '@/test/fixtures/grobidTei';
import { parseGrobidTei } from './parseTei';

describe('GROBID TEI', () => {
  it('extracts separate names, identifiers, references and linked citations', () => {
    const result = parseGrobidTei(headerAndCitationsTei);
    expect(result.header).toEqual({
      title: 'Synthetic study',
      authors: [
        { forename: 'A', surname: 'One' },
        { forename: 'B', surname: 'Two' },
      ],
      date: '2024-01-02',
      arxivId: '1234.56789v2',
      doi: '10.48550/arxiv.1234.56789',
    });
    expect(result.references[0]).toEqual({
      id: 'b0',
      authors: [{ forename: '', surname: 'Three' }],
      title: 'Prior work',
      venue: 'Journal',
      year: 2020,
      yearSource: 'date',
      doi: '10.1234/example',
      arxivId: null,
      rawText: 'Synthetic reference.',
    });
    expect(result.citations).toEqual([{ referenceId: 'b0', text: '[1]', sentence: 'See [1].', page: 2 }]);
  });
  it('keeps a marker GROBID could not link, with no reference id', () => {
    const result = parseGrobidTei(grobidTei);
    expect(result.header.doi).toBe('10.48550/arxiv.2401.00001');
    expect(result.header.arxivId).toBe('2401.00001v1');
    expect(result.citations).toEqual(grobidResult.citations);
    expect(result.references.map((reference) => [reference.id, reference.year, reference.doi])).toEqual([
      ['b0', 2019, null],
      ['b1', 2021, '10.1000/xyz'],
    ]);
  });
  it('rejects invalid XML', () => expect(() => parseGrobidTei('<TEI>')).toThrow());
  it('retains structured reference text when raw reference text is absent', () => {
    const result = parseGrobidTei(structuredReferenceTei);
    expect(result.references[0]?.referenceText).toBe('Study Venue AAAI Press Proceedings');
  });
  it('extracts years and suffixes from reference text while ignoring identifiers and scopes', () => {
    const result = parseGrobidTei(referenceDatesTei);
    expect(result.references.map(({ year, yearSource, suffix }) => [year, yearSource, suffix])).toEqual([
      [2025, 'text', 'a'],
      [2023, 'text', undefined],
      [null, undefined, undefined],
      [2020, 'date', undefined],
    ]);
  });
  it('splits explicit name sequences and preserves an unstructured merged name', () => {
    const result = parseGrobidTei(authorNamesTei);
    expect(result.header.authors).toEqual([
      { forename: 'Ann', surname: 'One' },
      { forename: 'Bo', surname: 'Two' },
      { forename: 'Cam Dee', surname: 'Three Four' },
      { forename: 'Ed', surname: 'Five' },
      { forename: '', surname: 'Six' },
    ]);
    expect(result.references[0]?.authors).toEqual([{ forename: '', surname: 'AAAI' }]);
  });
});
