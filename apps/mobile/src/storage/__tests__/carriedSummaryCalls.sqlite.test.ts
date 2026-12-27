import '../../../test-support/mocks/deviceKeychain';
import { answerAfterCall } from '../../aiFeatures/integration/testSupport/callOverAnswers';
import {
  publishCarriedSummary,
  readCarriedSummary,
  type CarriedSummarySource,
} from '../carriedSummaryStore';
import { readCarriedCall } from '../carriedSummaryTurns';
import {
  closingReasons,
  turnAt,
  type Fixture,
  type Reason,
} from '../testSupport/closingReasons';
import {
  changesThatKeepAnswers,
  citedOverPeriod,
  editRecord,
} from '../testSupport/closingReasonsThroughReports';
import {
  deliver,
  endCall,
  marker,
  withFixture,
} from '../testSupport/savedVoiceCall';

const whole = '#1';
const callRead = (revision: string): CarriedSummarySource => ({
  kind: 'call',
  id: marker,
  revision,
  sessionId: 'selected',
});
const turnRead = (id: string, sessionId: string): CarriedSummarySource => ({
  kind: 'turn',
  id,
  revision: '',
  sessionId,
});
/** A summary that was written from this source only. */
const publish = (f: Fixture, source: CarriedSummarySource) =>
  publishCarriedSummary(f.db, {
    claims: ['Zaubernuss 요약입니다.'],
    sources: [source],
    settled: [],
    createdAt: turnAt(9),
  });
/** The stored row itself, because a read would also remove a stale summary. */
const stored = async (f: Fixture) =>
  (
    await f.db.execute(
      "SELECT 1 FROM carried_summary WHERE body LIKE '%Zaubernuss%'",
    )
  ).rows.length;
const read = async (f: Fixture) => (await readCarriedCall(f.db, marker))?.call;

test.each(
  Object.entries(closingReasons as Record<string, Reason>).filter(
    ([, reason]) => reason.source,
  ),
)(
  'a summary of a call goes when what the call received closes: %s',
  (_name, reason) =>
    withFixture(async f => {
      await endCall(f, [await deliver(f, [await reason.source!(f)])]);
      expect(await read(f)).toBe(whole);
      expect(await publish(f, callRead(whole))).toBe(true);
      await reason.close(f, 'near');
      expect(await stored(f)).toBe(0);
      expect(await readCarriedSummary(f.db)).toBeUndefined();
      // A request that read the whole call before the change stores nothing.
      expect(await publish(f, callRead(whole))).toBe(false);
      expect(await read(f)).toBe('#1@4');
      expect(await publish(f, callRead('#1@4'))).toBe(true);
      expect(await readCarriedSummary(f.db)).toBeDefined();
    }),
);

test.each(Object.entries(changesThatKeepAnswers))(
  'a summary of a call stays when %s',
  (_name, change) =>
    withFixture(async f => {
      await endCall(f, [await deliver(f, [await citedOverPeriod.period(f)])]);
      expect(await publish(f, callRead(whole))).toBe(true);
      await change(f);
      expect(await readCarriedSummary(f.db)).toBeDefined();
    }),
);

test('a summary of the open lines only goes with what they were built on', () =>
  withFixture(async f => {
    const early = await deliver(f, [f.external], 2);
    const late = await deliver(f, [f.personal], 4);
    await endCall(f, [early, late]);
    await editRecord(f);
    expect(await publish(f, callRead('#1@4'))).toBe(true);
    // The result that is left out already concerns the summary no more.
    await f.repository.delete('health_observation', f.inside.id);
    expect(await readCarriedSummary(f.db)).toBeDefined();
    await f.db.execute(
      "INSERT INTO saved_period_record_marks (report_kind, report_id, closed) VALUES ('voice_delivery', ?, 1) ON CONFLICT (report_kind, report_id) DO UPDATE SET closed = 1",
      [early],
    );
    expect(await stored(f)).toBe(0);
  }));

test('a call without a recorded origin is read as the words of the person', () =>
  withFixture(async f => {
    await endCall(f, undefined);
    expect(await readCarriedCall(f.db, marker)).toMatchObject({
      answer: ['U1', 'U2']
        .map(text => JSON.stringify({ speaker: 'user', text }))
        .join('\n'),
      call: '#1@user',
    });
    expect(await publish(f, callRead(whole))).toBe(false);
    expect(await publish(f, callRead('#1@user'))).toBe(true);
    expect(await readCarriedSummary(f.db)).toBeDefined();
    // An earlier build read every line and did not say how far it read.
    await f.db.execute(
      "UPDATE carried_summary_sources SET revision = '' WHERE kind = 'call'",
    );
    expect(await readCarriedSummary(f.db)).toBeUndefined();
    expect(await stored(f)).toBe(0);
  }));

test.each([
  ['its call is removed', 'DELETE FROM conversation_voice_end_markers'],
  [
    'the conversation of its call is hidden',
    "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'selected'",
  ],
])('a summary of an answer built on a call goes when %s', (_name, remove) =>
  withFixture(async f => {
    await endCall(f, []);
    await answerAfterCall(f, marker);
    // As when the answer was given in another conversation than the call.
    await f.db.execute(
      "UPDATE conversation_artifacts SET session_id = 'foreign', result_json = json_set(result_json, '$.sessionId', 'foreign') WHERE id = 'aftercall'",
    );
    await f.db.execute(
      "UPDATE conversation_requests SET session_id = 'foreign' WHERE id = 'aftercall'",
    );
    await f.db.execute('DELETE FROM conversation_invalid_parents');
    expect(await publish(f, turnRead('aftercall', 'foreign'))).toBe(true);
    await f.db.execute(remove);
    expect(await stored(f)).toBe(0);
  }),
);
