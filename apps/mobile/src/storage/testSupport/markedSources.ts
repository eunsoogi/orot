import {
  createRecordRepository,
  localConversationMemoryIdPrefix,
  STORAGE_TABLES,
  type SqlDatabase,
} from '@orot/storage';
import {
  audioSource,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import type { Results } from '../../agent/visitQuestions/testSupport/refusedReferences';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { at, insertMemory, memoryOver } from './memoriesOverSources';
import { results, sample } from './sourceMarkTable';
import { result } from './savedResearchOverOneRecord';
import { saveRow, tables } from './syntheticRecordRows';

/** One source of one cell of the table, in a conversation of its own. */
export type Marked = Readonly<{
  kind: string;
  /** How a memory or question names it. */
  id: string;
  /** Its row, if that is another ID. */
  row: string;
  session: string;
}>;

export const insert = (db: SqlDatabase, table: string, row: object) =>
  db.execute(
    `INSERT OR IGNORE INTO ${table}(${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?')})`,
    Object.values(row),
  );
/** The kind of its row. */
export const stored = (kind: string) =>
  kind === sample ? 'health_observation' : kind;
let recordings = 0;

/** Store a synthetic source as the app leaves it. */
export async function storeSource(
  f: Results,
  kind: string,
  key: string,
  /** A note that a Conversation kept, not one that the person wrote. */
  ofConversation = false,
): Promise<Marked> {
  const { db } = f;
  const plain = { kind, id: key, row: key, session: `session-${key}` };
  const talk = () =>
    insert(db, 'conversation_artifact_sessions', {
      ...{ id: plain.session, generation: 0 },
    });
  if (kind === 'transcript_segment') {
    const repository = createRecordRepository(db);
    await repository.put('source_record', {
      ...audioSource(key),
      contentHash: `sha256:${String(++recordings).padStart(64, '0')}`,
    });
    const segment = transcriptSegment(key);
    await repository.transcripts.append([segment]);
    return { ...plain, id: segment.id, row: key };
  }
  if (kind === sample) {
    await saveRow(db, 'health_observations', key);
    await db.execute(
      `UPDATE health_observations SET payload_json = json_set(payload_json, '$.provenance', json(?)) WHERE id = ?`,
      [
        JSON.stringify({
          ...{ origin: 'imported', source: { system: 'healthkit' } },
          sourceRecordIds: [`sample-${key}`],
        }),
        key,
      ],
    );
    return { ...plain, id: `sample-${key}` };
  }
  if (kind === 'manual_history') {
    const id = ofConversation
      ? `${localConversationMemoryIdPrefix}${key}`
      : key;
    await saveRow(db, 'manual_history_entries', id);
    if (id !== key) {
      await talk();
      await insert(db, 'ordinary_conversation_memory_notes', {
        ...{ request_id: key, session_id: plain.session, entry_id: id },
      });
    }
    return { ...plain, id, row: id };
  }
  if (kind === 'meal_record')
    await insert(db, 'meal_entries', {
      ...{ id: key, effective_at: at, local_date: '2026-10-07' },
      ...{ ingested_at: at, payload_json: '{}' },
    });
  if (kind === 'conversation_photo') {
    const row = `photo-reply:${key}`;
    await talk();
    await insert(db, 'conversation_direct_photo_replies', {
      ...{ id: row, session_id: plain.session },
      ...{ created_at: at, reply_text: 'Synthetic' },
    });
    return { ...plain, id: `${row}#1`, row };
  }
  if (['conversation_user_statement', results[0]].includes(kind)) {
    await talk();
    const turn = { id: key, status: 'complete', question: 'a', answer: 'b' };
    await insert(db, 'conversation_artifacts', {
      ...{ id: key, session_id: plain.session, created_at: at },
      result_json: JSON.stringify({ ...turn, createdAt: at }),
    });
  }
  if (kind === 'generated_summary')
    await f.summaryStorage.append({
      ...{ ...f.saved, id: key, sources: [f.personal] },
      analysis: {
        ...f.saved.analysis,
        hypotheses: f.saved.analysis.hypotheses.map(section => ({
          ...section,
          supportingEvidence: [f.personal.reference],
        })),
      },
    });
  if (kind === 'generated_research') {
    const research = createResearchArtifactStorage(db);
    const generation = await research.currentGeneration();
    await talk();
    await research.append(
      [
        {
          ...result([f.personal]),
          ...{ originSession: plain.session, requestKey: key },
        },
      ],
      generation,
      undefined,
      { id: plain.session, version: 0 },
    );
    const { rows } = await db.execute(
      'SELECT max(id) AS id FROM research_artifacts',
    );
    return { ...plain, id: `research-${rows[0]!.id}`, row: `${rows[0]!.id}` };
  }
  if (kind === 'reviewed_memory')
    await insertMemory(db, memoryOver(key, [{ id: `basis-of-${key}` }]));
  if (Object.hasOwn(STORAGE_TABLES, kind))
    await saveRow(db, tables[kind]!, key);
  return plain;
}

/** The ID by which a deletion mark and the sources of a memory name it. */
export const nameOfSource = ({ kind, id }: Marked) =>
  results.includes(kind) ? `generated-artifact:${kind}:${id}` : id;
