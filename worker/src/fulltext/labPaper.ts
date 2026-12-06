import {
  AuditEventSchema,
  GrobidRecordSchema,
  LibraryItemSchema,
  PaperContextRecordSchema,
  PaperInsightsRecordSchema,
  PaperSchema,
  StanceRecordSchema,
  type GrobidRecord,
  type Paper,
} from '../../../src/core/schemas';
import { metadataFromLibrary } from '../../../src/core/scholarlyContext';
import { commit, readBody, readRows, refKey, type DocRow, type StoreEnv } from '../data/store';

async function record<T>(env: StoreEnv, row: DocRow | undefined, schema: { parse(value: unknown): T }) {
  if (!row || row.deleted_at) return null;
  const text = await readBody(env.bucket, row);
  if (text === null) throw new Error(`Missing body for ${row.collection}/${row.id}`);
  return schema.parse(JSON.parse(text));
}

export async function findPaper(env: StoreEnv, hash: string) {
  const [rows] = await env.db.batch<DocRow>([
    env.db
      .prepare(
        "SELECT * FROM doc WHERE collection = 'papers' AND hub_project_id IS NULL AND deleted_at IS NULL AND source_sha256 = ? ORDER BY updated_at, id LIMIT 1",
      )
      .bind(hash),
  ]);
  return record(env, rows?.results[0], PaperSchema);
}

export async function createPaper(env: StoreEnv, paper: Paper, grobid: GrobidRecord) {
  const audit = AuditEventSchema.parse({
    schemaVersion: 1,
    id: crypto.randomUUID(),
    analysisId: paper.id,
    at: paper.createdAt,
    actor: 'system',
    action: 'import_paper',
    issueId: null,
    before: null,
    after: null,
    note: null,
  });
  const result = await commit(
    env,
    [
      { collection: 'papers', id: paper.id, op: 'put', expectedVersion: null, text: JSON.stringify(paper) },
      { collection: 'grobid', id: paper.id, op: 'put', expectedVersion: null, text: JSON.stringify(grobid) },
    ],
    [],
    [{ collection: 'auditEvents', id: audit.id, text: JSON.stringify(audit) }],
    [
      {
        // Browser imports use random UUIDs. Guard the hash lookup in the same D1 transaction as the insert.
        collection: 'papers',
        where: { sourceSha256: paper.source.sha256 },
        rows: [],
        limit: 1,
        orderBy: 'id',
        desc: false,
      },
    ],
  );
  if (result.ok) return paper;
  if (result.status === 409) {
    const winner = await findPaper(env, paper.source.sha256);
    if (winner) return winner;
  }
  throw new Error('message' in result ? result.message : result.error);
}

export async function modelInputs(env: StoreEnv, id: string) {
  const fields = ['paperContext', 'paperInsights', 'stance', 'grobid'] as const;
  const [rows, [links]] = await Promise.all([
    readRows(
      env.db,
      fields.map((collection) => ({ collection, id })),
    ),
    env.db.batch<DocRow>([
      env.db
        .prepare(
          "SELECT * FROM doc WHERE collection = 'library' AND hub_project_id IS NULL AND deleted_at IS NULL AND paper_id = ? ORDER BY json_extract(body_json, '$.addedAt') DESC, doi LIMIT 1",
        )
        .bind(id),
    ]),
  ]);
  const row = (collection: (typeof fields)[number]) => rows.get(refKey({ collection, id }));
  const [context, insights, stance, grobidRecord, library] = await Promise.all([
    record(env, row('paperContext'), PaperContextRecordSchema),
    record(env, row('paperInsights'), PaperInsightsRecordSchema),
    record(env, row('stance'), StanceRecordSchema),
    record(env, row('grobid'), GrobidRecordSchema),
    record(env, links?.results[0], LibraryItemSchema),
  ]);
  return {
    metadata: context?.metadata ?? (library && metadataFromLibrary(library, library.updatedAt)),
    insights,
    stance,
    grobidRecord,
  };
}
