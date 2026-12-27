import '../../../test-support/mocks/deviceKeychain';
import { answerAfterCall } from '../../aiFeatures/integration/testSupport/callOverAnswers';
import { storedRows } from '../testSupport/closedAnswers';
import { closingReasons, type Reason } from '../testSupport/closingReasons';
import {
  changesThatKeepAnswers,
  citedOverPeriod,
  deleteRecord,
  editRecord,
} from '../testSupport/closingReasonsThroughReports';
import {
  closed,
  deliver,
  endCall,
  marker,
  said,
  window,
  withFixture,
} from '../testSupport/savedVoiceCall';

test.each(
  Object.entries(closingReasons as Record<string, Reason>).filter(
    ([, reason]) => reason.source,
  ),
)('a source given to a call is closed: %s', (_name, reason) =>
  withFixture(async f => {
    await endCall(f, [await deliver(f, [await reason.source!(f)])]);
    await answerAfterCall(f, marker);
    expect(await said(f)).toEqual(['U1', 'A1', 'U2', 'A2']);
    expect(await window(f)).toMatchObject({ hasClosedTurns: false });
    expect(await closed(f, 'aftercall')).toBe(false);
    await reason.close(f, 'near');
    const rows = await storedRows(f.db);
    expect(await said(f)).toEqual(['U1', 'A1', 'U2']);
    // The request says that something is left out; the screen says nothing.
    expect(await window(f)).toMatchObject({
      hasClosedTurns: true,
      hasOlderShownTurns: false,
      quietlyClosed: [],
    });
    expect(await closed(f, 'aftercall')).toBe(true);
    expect(await storedRows(f.db)).toBe(rows);
  }),
);

test.each(Object.entries(changesThatKeepAnswers))(
  'a period given to a call stays open: %s',
  (_name, change) =>
    withFixture(async f => {
      const id = await deliver(f, [await citedOverPeriod.period(f)]);
      await endCall(f, [id]);
      await change(f);
      expect(await said(f)).toEqual(['U1', 'A1', 'U2', 'A2']);
    }),
);

test.each([
  ['edited', editRecord, ['U1', 'A1', 'U2']],
  ['deleted', deleteRecord, ['U1', 'A1', 'U2']],
  [
    'only joined by an added one',
    changesThatKeepAnswers['a record is added'],
    ['U1', 'A1', 'U2', 'A2'],
  ],
] as const)(
  'a record of a given period is %s before the call ends',
  (_name, change, expected) =>
    withFixture(async f => {
      const id = await deliver(f, [await citedOverPeriod.period(f)]);
      await change(f);
      await endCall(f, [id]);
      expect(await said(f)).toEqual(expected);
    }),
);
