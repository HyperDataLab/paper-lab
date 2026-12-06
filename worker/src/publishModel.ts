import type { Bucket } from './deps';
import { r2Prefix, type ProjectScope } from './scope';

export const MAX_MODEL_BYTES = 10 * 1024 * 1024;
export const modelKey = (scope: ProjectScope, id: string) =>
  `${r2Prefix(scope, 'published')}${id}/model.json`;

/** Both publishers expose the same metadata to list, GET and conditional requests. */
export function writeModel(
  bucket: Bucket,
  key: string,
  body: ArrayBuffer,
  metadata: {
    title: string;
    doi: string;
    sourceSha256: string;
    updatedAt: string;
    publishedBy: string;
    contentEtag: string;
    experimentFacts?: string;
  },
  createOnly = false,
) {
  return bucket.put(key, body, {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { schemaVersion: 'paper-model-v1', experimentFacts: 'none', ...metadata },
    ...(createOnly ? { onlyIf: { etagDoesNotMatch: '*' } } : {}),
  });
}
