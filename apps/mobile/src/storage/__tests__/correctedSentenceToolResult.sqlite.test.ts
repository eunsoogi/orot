import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import {
  correctSentence,
  recordSource,
  saveRecording,
  sentenceSource,
  type RecordSource,
} from '../testSupport/correctedSentences';
import { deleteRecord } from '../testSupport/closingReasonsThroughReports';
import type { Fixture } from '../testSupport/closingReasons';

const messageId = 'interrupted';
/** One finished step of a tool in a turn that has no answer yet. */
const saveStep = (f: Fixture, { records, reference }: RecordSource) => {
  const { sourceKind, sourceId, sourceRevision } = reference;
  const { evidenceId, evidenceRevision } = reference;
  const source = {
    ...{ sourceKind, sourceId, sourceRevision },
    ...{ evidenceId, evidenceRevision },
  };
  return f.storage.appendToolEvent({
    ...{ sessionId: 'selected', messageId, sessionVersion: 0 },
    createdAt: '2026-10-05T00:00:00.000Z',
    event: {
      ...{ version: 1, operationRunId: 'run', callId: 'call', order: 1 },
      ...{ toolName: 'search', status: 'completed' },
      ...{ inputSummary: { sourceKind }, resultSummary: { referenceCount: 1 } },
      sources: [source],
    },
    dependencies: [
      {
        records,
        reference: {
          ...source,
          reviewState: 'unknown',
          locator: null,
          effectiveTime: null,
        },
      },
    ],
  } as Parameters<Fixture['storage']['appendToolEvent']>[0]);
};
/** Every step that a model could continue from, as the resumed turn and the
 * history of the conversation read them. */
const usable = async (f: Fixture) => {
  const strict = await f.storage
    .readToolTurns('selected')
    .then(turns => turns.length)
    .catch(() => 0);
  const { items } = await f.storage.readToolTurnsSnapshot('selected');
  return [strict, items.length];
};

const change = {
  'nothing changes': [async () => {}, [1, 1]],
  'the sentence is corrected': [(f: Fixture) => correctSentence(f), [0, 0]],
  'another sentence is corrected': [
    (f: Fixture) => correctSentence(f, 1),
    [1, 1],
  ],
  'an unrelated record is deleted': [deleteRecord, [1, 1]],
} as const;

/** Each read of a stored step checks its sources again, so a correction needs
 * no mark here. */
test.each(
  ([sentenceSource, recordSource] as const).flatMap(source =>
    Object.entries(change).map(
      ([name, [run, expected]]) =>
        [
          source === recordSource ? 'record' : 'sentence',
          name,
          source,
          run,
          expected,
        ] as const,
    ),
  ),
)(
  'a stored tool result over the %s when %s',
  async (_used, _name, source, run, expected) => {
    const f = await setup();
    try {
      await saveRecording(f);
      await saveStep(f, await source(f));
      expect(await usable(f)).toEqual([1, 1]);
      await run(f);
      expect(await usable(f)).toEqual(expected);
    } finally {
      f.close();
    }
  },
);
