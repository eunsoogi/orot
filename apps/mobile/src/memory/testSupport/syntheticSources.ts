import type { SourceRecord } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  audioSourceRecord,
  evidenceSpan,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { transcriptSegment } from '../../../../../packages/storage/__tests__/localQueryTestSupport';

export const kinds = ['document', 'recording'] as const;
export type Kind = (typeof kinds)[number];
export type StoredFile = 'original' | 'pending' | undefined;
export type Files = Record<string, StoredFile>;

const savedIds = new Set<string>();
let sequence = 0;
/** Never the same twice: the app also counts on that. */
export const newId = () =>
  `123e4567-e89b-42d3-a456-${String(++sequence).padStart(12, '0')}`;
export const hashOf = (id: string) => `sha256:${id.slice(-8).repeat(8)}`;
const failure = (code: string) => Object.assign(new Error(code), { code });

/** Same rules as RecordingDeletionStore and MedicalDocumentFileStore in Swift. */
export function fileStore(state: Files, kind: Kind) {
  const document = kind === 'document';
  const files = {
    stage: async (id: string) => {
      if (state[id] === 'original') state[id] = 'pending';
      else if (!document) throw failure('RECORDING_FILE_MISSING');
    },
    restore: async (id: string) => {
      if (state[id]) state[id] = 'original';
      else if (!document) throw failure('RECORDING_FILE_MISSING');
    },
    commit: async (id: string) => {
      if (state[id] === 'pending') delete state[id];
    },
    reconcile: async (live: readonly string[]) => {
      for (const id of Object.keys(state)) {
        if (live.includes(id)) state[id] = 'original';
        else if (state[id] === 'pending' || document) delete state[id];
      }
    },
  };
  return {
    ...files,
    state,
    stageIncarnation: async (id: string) => {
      if (state[id] === 'pending') throw failure('CLEANUP_FAILED');
      await files.stage(id);
      return id;
    },
    restoreIncarnation: files.restore,
    commitIncarnation: files.commit,
  };
}

export const syntheticSource = (
  id: string,
  kind: Kind,
): SourceRecord & { contentHash: string } => ({
  ...audioSourceRecord(id),
  contentHash: hashOf(id),
  ...(kind === 'document' && {
    sourceKind: 'medical_document',
    title: 'synthetic.pdf',
  }),
});

/** One saved document or recording with synthetic text. */
export async function save(database: SqlDatabase, kind: Kind, id = newId()) {
  savedIds.add(id);
  const records = createRecordRepository(database);
  const text = 'Synthetic excerpt from the original source.';
  await records.sourceRecords.create(syntheticSource(id, kind));
  if (kind === 'recording')
    await records.transcripts.append([
      transcriptSegment(id, 'Synthetic transcript'),
    ]);
  else
    await records.evidenceSpans.create({
      ...evidenceSpan(newId(), id, {
        kind: 'text_range',
        startOffset: 0,
        endOffset: text.length,
      }),
      text,
    });
  return id;
}

export const column = async (database: SqlDatabase, sql: string) =>
  (await database.execute(sql)).rows.map(row => Object.values(row).join(':'));

/** Which of the saved documents and recordings have a deletion record. */
export const deletionRecords = async (database: SqlDatabase) =>
  (
    await column(
      database,
      'SELECT source_id FROM source_deletion_tombstones ORDER BY 1',
    )
  ).filter(id => savedIds.has(id));

/** Every row that a source and its text have. */
export const rowsOf = (database: SqlDatabase, id: string) =>
  column(
    database,
    `SELECT 'source' FROM source_records WHERE id = '${id}'
     UNION ALL SELECT 'text' FROM evidence_spans WHERE json_extract(payload_json, '$.sourceRecordId') = '${id}'
     UNION ALL SELECT 'text' FROM transcript_segments WHERE json_extract(payload_json, '$.recordingSourceId') = '${id}'`,
  );
