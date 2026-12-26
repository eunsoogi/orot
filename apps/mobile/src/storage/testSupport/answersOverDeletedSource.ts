import type { RecordKind } from '@orot/storage';
import {
  audioSource,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { evidenceSpan } from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { markDeleted } from '../../aiFeatures/integration/testSupport/deletionMarks';
import { places, turnAt, turnText, type Fixture } from './closingReasons';
import {
  citedOverPeriod,
  researchOver,
  summaryOver,
} from './closingReasonsThroughReports';
import { setup } from './conversationHistoryDisplayFixture';
import { deleteSource } from './questionsOverDeletedRecord';

const id = 'deleted-source';
type Source = Fixture['saved']['sources'][number];

/** The records whose deletion commits in two steps, each with the text that an
 * answer can cite. Synthetic data. */
export const sourceKinds = ['document', 'recording'] as const;
export type SourceKind = (typeof sourceKinds)[number];
async function storeText({ repository }: Fixture, kind: SourceKind) {
  if (kind === 'recording') {
    const segment = transcriptSegment(id);
    await repository.transcripts.append([segment]);
    return { kind: 'transcript_segment' as const, record: segment };
  }
  await repository.put('source_record', {
    ...audioSource(id),
    sourceKind: 'medical_document',
  });
  const span = evidenceSpan(`${id}-text`, id, {
    ...{ kind: 'text_range', startOffset: 0, endOffset: 15 },
  });
  await repository.evidenceSpans.create(span);
  return { kind: 'evidence_span' as const, record: span };
}

/** The text of the source as an answer cites it. */
async function textOf(f: Fixture): Promise<Source> {
  const kind = (await f.repository.get('source_record', id))!.sourceKind;
  const text =
    kind === 'audio_recording'
      ? { kind: 'transcript_segment' as const, id: `${id}:segment:0:r1` }
      : { kind: 'evidence_span' as const, id: `${id}-text` };
  const sourceRevision = fingerprint(
    await f.repository.get('source_record', id),
  );
  const evidenceRevision = fingerprint(
    await f.repository.get(text.kind, text.id),
  );
  return {
    reference: {
      ...f.personal.reference,
      ...{ sourceId: id, evidenceId: text.id },
      ...{ sourceRevision, evidenceRevision },
    },
    records: [
      { kind: 'source_record', id, revision: sourceRevision },
      { ...text, revision: evidenceRevision },
    ],
  };
}

/** What the answer in the middle was built on. The health record was made from
 * the source, so the deletion takes it along. */
export const builtOn = {
  'its text': textOf,
  'a record made from it': async f => f.personal,
  'a period with that record': citedOverPeriod.period,
  'a summary of its text': summaryOver(textOf),
  'research on its text': researchOver(textOf),
  'a summary of that period': citedOverPeriod.summary,
} satisfies Record<string, (f: Fixture) => Promise<Source>>;
export type BuiltOn = keyof typeof builtOn;
export const builtOnNames = Object.keys(builtOn) as BuiltOn[];

const ofApp = ({ db, repository }: Fixture) =>
  ({ database: db, repository }) as Parameters<typeof deleteSource>[0];
/** The app's own deletion. The calling test mocks the opened database. */
export const deletionStates = {
  'stopped after the first step': f => deleteSource(ofApp(f), id, true),
  'second step marked': async f => {
    const made = await f.repository.listTypedSourceDeletionReferences!(id);
    await deleteSource(ofApp(f), id, true);
    for (const row of [{ kind: 'source_record', id }, ...made])
      await markDeleted(
        ...([f.db, 'source_deletion_tombstones', row.id] as const),
        row.kind as RecordKind,
      );
  },
  finished: f => deleteSource(ofApp(f), id, false),
} satisfies Record<string, (f: Fixture) => Promise<unknown>>;
export type DeletionState = keyof typeof deletionStates;
export const deletionStateNames = Object.keys(
  deletionStates,
) as DeletionState[];

/** far, near <- own: only `near` was built on the source, and `own` on `near`.
 * `fields` make `near` another kind of answer. */
export async function answersOverSource(
  kind: SourceKind,
  on: BuiltOn,
  fields: Parameters<Fixture['save']>[1] = {},
) {
  const f = await setup(undefined, id);
  await storeText(f, kind);
  await f.storage.createSession(
    'elsewhere',
    await f.storage.currentGeneration(),
  );
  const source = await builtOn[on](f);
  for (const [i, place] of places.entries())
    await f.save(place, {
      ...{ createdAt: turnAt(i + 1), ...turnText(place) },
      ...(place === 'near' && {
        ...{ sources: [source], citations: [source.reference] },
        ...fields,
      }),
      ...(place === 'own' && {
        historicalDialogueParents: [{ id: 'near', createdAt: turnAt(2) }],
      }),
    });
  return {
    ...f,
    closeNow: async () => {},
    deletion: (state: DeletionState) => deletionStates[state](f),
  };
}
