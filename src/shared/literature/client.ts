import { getScholarSettings, type ScholarSettings } from '@/shared/scholar/settings';
import { createRequest, type Dependencies } from './http';
import { openAlex } from './openalex';
import { getPaper } from './paper';
import { verifyReference } from './reference';
import { searchPapers } from './search';
import { checkGapSaturation, mapTopicDebate, runDuplicationTest } from './topic';

export { LiteratureError, literatureErrorMessage } from './errors';

export function createLiteratureClient(
  settings: ScholarSettings = getScholarSettings(),
  deps?: Dependencies,
) {
  const request = createRequest(settings, deps);
  return {
    verifyReference: (input: { citation: string }, signal?: AbortSignal) =>
      verifyReference(request, input, signal),
    getPaper: (input: { id: string }, signal?: AbortSignal) => getPaper(request, input, signal),
    runDuplicationTest: (input: Parameters<typeof runDuplicationTest>[1], signal?: AbortSignal) =>
      runDuplicationTest(openAlex(request, signal), input),
    checkGapSaturation: (input: Parameters<typeof checkGapSaturation>[1], signal?: AbortSignal) =>
      checkGapSaturation(openAlex(request, signal), input),
    mapTopicDebate: (input: Parameters<typeof mapTopicDebate>[1], signal?: AbortSignal) =>
      mapTopicDebate(openAlex(request, signal), input),
    searchPapers: (input: Parameters<typeof searchPapers>[1], signal?: AbortSignal) =>
      searchPapers(openAlex(request, signal), input),
  };
}
export type LiteratureClient = ReturnType<typeof createLiteratureClient>;
