import { chunkStructuredRecord, chunkTranscriptSegment } from '@orot/rag';
import {
  audioSourceRecord,
  evidenceSpan as span,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { transcriptSegment } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { mapRagHitToVisitQuestionEvidence } from '../../agent/visitQuestions/evidence';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { buildManualHistoryEvidence } from '../../aiFeatures/integration/manualHistoryEvidence';
import { markDeleted } from '../../aiFeatures/integration/testSupport/deletionMarks';
import { sourceRecord } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { deleteSource, recordChanges } from './questionsOverDeletedRecord';
import type { Opened } from './savedVisitQuestion';

type Cited = Parameters<
  typeof import('./savedVisitQuestion').saveQuestion
>[1]['source'];
type Change = (o: Opened) => Promise<unknown>;
type Refused = 'source_deleted' | 'evidence_changed';
/** A source that a question cites itself, and what can happen to it. */
interface Cites {
  readonly store?: Change;
  readonly cite: (o: Opened) => Promise<Cited>;
  /** The changes that take the question out of use, each with the two reasons
   * that the person reads: for a change before the write, and for one before the
   * save. */
  readonly closing: Readonly<
    Record<string, readonly [Change, Refused, Refused?]>
  >;
  readonly harmless: Readonly<Record<string, Change>>;
}

const window = {
  ...{ fromInclusive: '2026-10-01T00:00:00Z', timeZone: 'UTC' },
  toExclusive: '2026-10-05T00:00:00Z',
};
const audio = 'cited-recording';
export const citedDocument = 'cited-text';
const noteId = async ({ repository }: Opened) =>
  (await repository.manualHistory.list())[0]!.id;

const cited = async (
  { repository }: Opened,
  chunk: ReturnType<typeof chunkStructuredRecord>,
) =>
  (
    await mapRagHitToVisitQuestionEvidence(repository, {
      ...{ chunk, score: 1, lexicalRank: 1, vectorRank: 1 },
    })
  ).item;
const chunkOf = async (o: Opened, kind: 'evidence_span', id: string) =>
  (
    await createLocalEvidenceData(o.database).loadCurrentChunks([{ kind, id }])
  )[0]!;
const source = (id: string) =>
  ({
    // The row is still there, so the check before the save reads a change.
    'deletion stopped': [
      o => deleteSource(o, id, true),
      ...(['source_deleted', 'evidence_changed'] as const),
    ],
    'deletion finished': [o => deleteSource(o, id, false), 'source_deleted'],
  }) satisfies Cites['closing'];
const markNote =
  (table: Parameters<typeof markDeleted>[1], kind: string): Change =>
  async o =>
    markDeleted(o.database, table, await noteId(o), kind as never);
const { nothing } = recordChanges;
const byRecord = (marked: Refused): Cites['closing'] => ({
  'marked by the first step': [
    ...([recordChanges['marked by the first step'], 'source_deleted'] as const),
    marked,
  ],
  'marked by the second step': [
    ...([
      recordChanges['marked by the second step'],
      'source_deleted',
    ] as const),
    marked,
  ],
  deleted: [recordChanges.deleted, 'source_deleted'],
});

export const citedRecords: Readonly<Record<string, Cites>> = {
  'an excerpt of a document': {
    async store({ repository }) {
      await repository.sourceRecords.create({
        ...sourceRecord(citedDocument),
        contentHash: 'sha256:' + 'd'.repeat(64),
      });
      await repository.evidenceSpans.create(
        span(`${citedDocument}-span`, citedDocument, {
          ...{ kind: 'text_range', startOffset: 0, endOffset: 15 },
        }),
      );
    },
    cite: async o =>
      cited(o, await chunkOf(o, 'evidence_span', `${citedDocument}-span`)),
    closing: source(citedDocument),
    harmless: { nothing },
  },
  'the words of a recording': {
    async store({ repository }) {
      await repository.sourceRecords.create(audioSourceRecord(audio));
      await repository.transcripts.append([transcriptSegment(audio)]);
    },
    cite: o => cited(o, chunkTranscriptSegment(transcriptSegment(audio))),
    closing: source(audio),
    harmless: { nothing },
  },
  'a health record': {
    cite: async o =>
      cited(
        o,
        chunkStructuredRecord(
          'health_observation',
          (await o.repository.get('health_observation', 'inside'))!,
        ),
      ),
    closing: byRecord('evidence_changed'),
    harmless: {
      nothing,
      'another kind marked': recordChanges['another kind marked'],
    },
  },
  'a typed history entry': {
    store: ({ repository }) =>
      repository.manualHistory.create({
        ...{ kind: 'note', title: 'Synthetic', details: 'Synthetic note' },
        effectiveDate: { status: 'unknown' },
      }),
    async cite({ repository }) {
      const registry = new LocalEvidenceReferenceRegistry();
      const { items } = buildManualHistoryEvidence({
        candidates: await repository.manualHistory.listEvidence(),
        ...{ repository: repository.manualHistory, registry },
      });
      return {
        ...registry.resolve(items[0]!)!,
        content: items[0]!.content,
      };
    },
    closing: {
      'marked by the first step': [
        markNote('agent_memory_removed_sources', 'manual_history'),
        'source_deleted',
      ],
      'marked by the second step': [
        markNote('source_deletion_tombstones', 'manual_history'),
        'source_deleted',
      ],
      deleted: [
        async o => o.repository.manualHistory.delete(await noteId(o)),
        'source_deleted',
      ],
    },
    harmless: {
      nothing,
      'another kind marked': markNote(
        ...(['agent_memory_removed_sources', 'symptom_entry'] as const),
      ),
    },
  },
  'a health period': {
    async cite({ database, data }) {
      const topic = 'measurements';
      const registry = new LocalEvidenceReferenceRegistry();
      const local = createLocalEvidenceData(database);
      Object.assign(data, local);
      const read = local.readHealthContext!;
      const alias = registerHealthContextEvidence({
        ...{ registry, read, report: await read(window, [topic]) },
        scope: { kind: 'health_context_period', version: 1, topic, window },
      });
      return { ...registry.resolve(alias)!, content: alias.content };
    },
    closing: byRecord('source_deleted'),
    harmless: {
      nothing,
      'another kind marked': recordChanges['another kind marked'],
    },
  },
};
