import '../../../test-support/mocks/deviceKeychain';
import {
  answerAfterCall,
  partsOf,
} from '../../aiFeatures/integration/testSupport/callOverAnswers';
import { spoken } from '../../aiFeatures/integration/testSupport/savedCallFixture';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { storedRows } from '../testSupport/closedAnswers';
import {
  citedOverPeriod,
  editRecord,
} from '../testSupport/closingReasonsThroughReports';
import {
  closed,
  counts,
  deliver,
  endCall,
  marker,
  said,
  short,
  signal,
  window,
  withFixture,
} from '../testSupport/savedVoiceCall';

test('later answers keep pointing at the same text of a long call', () =>
  withFixture(async f => {
    const long = (text: string) => text + '.'.repeat(700);
    const lines = [1, 2, 3, 4].flatMap(
      n =>
        [
          ['user', `U${n}`],
          ['assistant', long(`A${n}`)],
        ] as const,
    );
    // The open source comes first, the one that closes in the third exchange.
    const open = await deliver(f, [f.external], 2);
    const later = await deliver(f, [f.personal], 6);
    await endCall(f, [open, later], lines);
    const before = await partsOf(f, marker);
    expect(before.length).toBeGreaterThan(3);
    const holding = before.findIndex(({ answer }) => answer.includes('A3'));
    const early = before.slice(0, holding);
    const parent = ({ id, createdAt }: (typeof before)[number]) => ({
      id,
      createdAt,
    });
    await f.save('early', { historicalDialogueParents: early.map(parent) });
    await f.save('late', { historicalDialogueParents: before.map(parent) });

    await editRecord(f);
    const after = await partsOf(f, marker);
    // The same number names the same text; the cut part says that it is cut.
    expect(after.slice(0, holding)).toEqual(early);
    expect(spoken(after).map(([, text]) => text.slice(0, 2))).toEqual([
      'U1',
      'A1',
      'U2',
      'A2',
      'U3',
    ]);
    expect(after.at(-1)!.id).toMatch(/#\d+(?:@6)?$/u);
    expect(await closed(f, 'early')).toBe(false);
    expect(await closed(f, 'late')).toBe(true);
    // What is said from now on was built only on the lines that are left.
    await answerAfterCall(f, marker, 'next');
    expect(await closed(f, 'next')).toBe(false);
    const current = (turns: typeof before) =>
      f.storage.protectedPromptHistoryIsCurrent(
        'selected',
        0,
        turns.map(parent),
        signal,
      );
    // A request that was prepared before the edit is not sent afterwards.
    expect([await current(before), await current(after)]).toEqual([
      false,
      true,
    ]);
  }));

test.each([
  ['the call is deleted', 'DELETE FROM conversation_voice_end_markers', true],
  [
    'the conversation is hidden',
    "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'selected'",
    true,
  ],
  ['nothing changes', 'SELECT 1', false],
])('an answer built on a call: %s', (_name, change, expected) =>
  withFixture(async f => {
    await endCall(f, []);
    await answerAfterCall(f, marker);
    await f.db.execute(change);
    expect(await closed(f, 'aftercall')).toBe(expected);
  }),
);

test.each([
  ['a result without a record', undefined],
  ['a record that is gone', ['voice-delivery:lost']],
])('a call with %s counts as one without a known origin', (_name, given) =>
  withFixture(async f => {
    await deliver(f, [f.personal]);
    await endCall(f, given);
    expect(await counts(f)).toEqual([0, 0, 0, 0]);
    // Two lines of one speaker in a row read back as one.
    expect(await said(f)).toEqual(['U1U2']);
    expect(await window(f)).toMatchObject({
      hasClosedTurns: true,
      hasOlderShownTurns: false,
    });
    // An answer from before this rule names the whole part and stays open,
    // but a request that was prepared with that part is not sent any more.
    const createdAt = '2026-10-05T00:05:00.000Z';
    const parents = [{ id: `${marker}#1`, createdAt }];
    await f.save('earlier', { historicalDialogueParents: parents });
    expect(await closed(f, 'earlier')).toBe(false);
    expect(
      await f.storage.protectedPromptHistoryIsCurrent(
        'selected',
        0,
        parents,
        signal,
      ),
    ).toBe(false);
  }),
);

test('a closed source that was given after the last words leaves nothing out', () =>
  withFixture(async f => {
    await endCall(f, [await deliver(f, [f.personal], 5)]);
    await answerAfterCall(f, marker);
    await editRecord(f);
    expect(await said(f)).toEqual(['U1', 'A1', 'U2', 'A2']);
    expect(await window(f)).toMatchObject({ hasClosedTurns: false });
    expect(await closed(f, 'aftercall')).toBe(false);
  }));

test('the records of a call end with it', () =>
  withFixture(async f => {
    const period = await citedOverPeriod.period(f);
    const discarded = await deliver(f, [f.personal], 2);
    await f.storage.discardVoiceDelivery(discarded);
    expect(await counts(f)).toEqual([0, 0, 0, 0]);
    // A call that was never saved is cleaned up by the next one.
    await f.storage.recordVoiceDelivery({
      markerId: 'voice-end:live-99-1',
      key: 'challenge',
      fromOrder: 0,
      sources: [f.personal],
    });
    const id = await deliver(f, [f.personal, period]);
    expect((await counts(f))[1]).toBe(1);
    await endCall(f, [id]);
    await endCall(f, [id]);
    expect(await counts(f)).toEqual([1, 1, expect.any(Number), 1]);
    await editRecord(f);
    await f.db.execute(
      "DELETE FROM conversation_artifact_sessions WHERE id = 'selected'",
    );
    expect(await counts(f)).toEqual([0, 0, 0, 0]);
    const { rows } = await f.db.execute(
      "SELECT * FROM saved_period_record_marks WHERE report_kind = 'voice_delivery'",
    );
    expect(rows).toEqual([]);
  }));

test('a call saved without its words keeps no record of what it was given', () =>
  withFixture(async f => {
    await endCall(f, [await deliver(f, [f.personal])], short, false);
    expect(await counts(f)).toEqual([0, 0, 0, 0]);
  }));

test('a later start of the app changes no schema and no saved call', () =>
  withFixture(async f => {
    await endCall(f, [await deliver(f, [f.personal])]);
    const state = async () => [
      (await f.db.execute('PRAGMA schema_version')).rows,
      await storedRows(f.db),
    ];
    const before = await state();
    await f.db.transaction(setupConversationArtifactSchema);
    expect(await state()).toEqual(before);
  }));
