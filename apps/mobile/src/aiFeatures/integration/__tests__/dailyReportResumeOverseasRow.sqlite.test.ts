// The paused day comes first: its fixture mocks native modules for the rest.
import {
  calls,
  refusal,
  resumeTexts,
  withPausedReport,
} from '../testSupport/pausedReportRefusal';
import type { PausedReportDay } from '../testSupport/pausedReportDay';
import { storedOverseasSelection } from '../../../privacy/testSupport/storedOverseasSelection';
import { observeReportReads } from '../testSupport/observeReportReads';
import * as changes from '../testSupport/pausedReportChanges';

// The row is read from its real store here, not the shared "already selected" setup.
jest.mock('../../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../../agent/execution/overseasTransferSelection'),
);

type Change = changes.PausedReportChange;
const { consent, general, overseasRow } = resumeTexts;

let selection: ReturnType<typeof storedOverseasSelection>;
beforeEach(async () => {
  selection = storedOverseasSelection();
  await selection.choose(true);
});
afterEach(() => {
  jest.restoreAllMocks();
  selection.close();
});
const rowUnselected: Change = () => selection.choose(false);

test.each<[string, string, Change[]]>([
  ['only the row', overseasRow, []],
  ['the row and another day', overseasRow, [changes.anotherDay]],
  ['the row and a deleted record', overseasRow, [changes.recordDeleted]],
  ['the row and a changed meal', overseasRow, [changes.mealRenamed]],
  ['the row and an inactive app', overseasRow, [changes.appInactive]],
  ['the row and another model', general, [changes.anotherModel]],
  [
    'the row and a withdrawn consent',
    consent,
    [changes.consentChanges.withdrawn!],
  ],
  [
    'the row and a reduced grant',
    consent,
    [changes.consentChanges['reduced in the stored grant']!],
  ],
  ['the row and a missing meal consent', consent, [changes.mealConsentRemoved]],
])('cloud: %s names the reason', async (_name, text, others) => {
  const { error, draft } = await refusal('cloud', {
    meal: true,
    async change(day, report) {
      for (const change of [rowUnselected, ...others])
        await change(day, report);
    },
  });
  expect(error).toBe(text);
  expect(draft).toBe('');
});

test('cloud: a row unselected before the pause refuses without a health read', async () => {
  await withPausedReport(
    'cloud',
    { photo: true, meal: true },
    async (day, report) => {
      const observed = observeReportReads(day.photos.archive);
      report.resume()!();
      await report.pending;
      observed.stop();
      expect(report.session().error).toBe(overseasRow);
      expect(observed.reads).toEqual([]);
      expect(calls(day)).toEqual([0, 0]);
    },
    () => selection.choose(false),
  );
});

test('cloud: a row unselected after the claim still sends nothing', async () => {
  await withPausedReport('cloud', {}, async (day, report, claim) => {
    claim.change = () => selection.choose(false);
    report.resume()!();
    await report.pending;
    expect(report.output()?.status).toBe('failed');
    expect(calls(day)).toEqual([0, 0]);
  });
});

const completes = async (
  day: PausedReportDay,
  report: Parameters<Change>[1],
) => {
  report.resume()!();
  await report.pending;
  expect(report.output()?.status).toBe('completed');
  expect(day.reports).toHaveLength(1);
};

test('cloud: a row selected during the pause lets the report go on', async () => {
  await withPausedReport(
    'cloud',
    {},
    async (day, report) => {
      await selection.choose(true);
      await completes(day, report);
    },
    () => selection.choose(false),
  );
});

test('on-device: an unselected row does not refuse the resume', async () => {
  await withPausedReport('on-device', {}, async (day, report) => {
    await selection.choose(false);
    await completes(day, report);
  });
});
