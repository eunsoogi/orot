// The paused day comes first: its fixture mocks native modules for the rest.
import {
  pausedReportModels,
  type PausedReport,
  type PausedReportDay,
} from '../testSupport/pausedReportDay';
import { t } from '../../../i18n';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import * as refreshes from '../dailyReportSnapshotRefresh';
import * as changes from '../testSupport/pausedReportChanges';
import {
  calls,
  refusal,
  resumeTexts,
  withPausedReport,
  type RefusalCase as Case,
} from '../testSupport/pausedReportRefusal';

type Change = changes.PausedReportChange;
const { stale, consent, general, readFailed, stopped } = resumeTexts;

afterEach(() => jest.restoreAllMocks());

const ordered: [string, string, Change][] = [
  ['another model', general, changes.anotherModel],
  ['withdrawn consent', consent, changes.consentChanges.withdrawn!],
  ['another day', general, changes.anotherDay],
  ['a changed meal', stale, changes.mealRenamed],
  ['a failed read', readFailed, changes.recordReadFails],
  ['an inactive app', general, changes.appInactive],
];
const pairs = ordered.flatMap(([first, text, a], index) =>
  ordered
    .slice(index + 1)
    .map(([second, , b]) => [first, second, text, [a, b]] as const),
);

test.each(
  pausedReportModels.flatMap(kind =>
    pairs
      .filter(
        ([first, second]) =>
          kind === 'cloud' || ![first, second].includes('withdrawn consent'),
      )
      .map(pair => [kind, ...pair] as const),
  ),
)('%s: %s comes before %s', async (kind, _first, _second, text, both) => {
  const { error } = await refusal(kind, {
    meal: true,
    async change(day, report) {
      for (const change of both) await change(day, report);
    },
  });
  expect(error).toBe(text);
});

test('cloud: withdrawn consent comes before an unannounced lock', async () => {
  const { error } = await refusal('cloud', {
    async change(day, report) {
      await changes.consentChanges.withdrawn!(day, report);
      await changes.lockSeenByPauseOnly(day, report);
    },
  });
  expect(error).toBe(consent);
});

test('no health record is read once an earlier reason is known', async () => {
  const inspected = jest.fn();
  const create = refreshes.createDailyReportSnapshotRefresh;
  await refusal('cloud', {
    async change(day, report) {
      await changes.consentChanges.withdrawn!(day, report);
      jest
        .spyOn(refreshes, 'createDailyReportSnapshotRefresh')
        .mockImplementation((...args) => {
          inspected();
          return create(...args);
        });
    },
  });
  expect(inspected).not.toHaveBeenCalled();
});

test.each(pausedReportModels)(
  '%s: a new report completes after a refused resume',
  async kind => {
    const { next } = await refusal(kind, { change: changes.anotherDay });
    expect(next).toBe('completed');
  },
);

test('settings that cannot be read show the general text', async () => {
  const { error } = await refusal('cloud', {
    async change(day, report) {
      await changes.consentChanges.withdrawn!(day, report);
      jest
        .spyOn(providerSelectionStore, 'load')
        .mockRejectedValueOnce(new Error('Synthetic Settings failure.'));
    },
  });
  expect(error).toBe(general);
});

const lease = 'conversationInterruption' as const;
const unchangedTexts: [string, string, Case][] = [
  ['a stop after the claim', stopped, { claimed: true, change: stop }],
  [
    'a lock before the press',
    t(`${lease}.protected-data`),
    { change: (_day, report) => report.lock() },
  ],
  [
    'a lock after the claim',
    t(`${lease}.protected-data`),
    { claimed: true, change: (_day, report) => report.lock() },
  ],
  [
    'denied background time',
    t(`${lease}.lease-denied`),
    {
      change: (_day, report) => {
        report.begin.mockResolvedValueOnce(false);
      },
    },
  ],
  [
    'expired background time',
    t(`${lease}.expired`),
    { claimed: true, change: (_day, report) => report.expire() },
  ],
];
function stop(_day: PausedReportDay, report: PausedReport) {
  report.sessions.cancel(1);
}
test.each(
  pausedReportModels.flatMap(kind =>
    unchangedTexts.map(row => [kind, ...row] as const),
  ),
)('%s: %s keeps its own text', async (kind, _name, text, test) => {
  const { error, shown } = await refusal(kind, test);
  expect(error).toBe('');
  expect(shown).toContain(text);
});

test.each(pausedReportModels)(
  '%s: a stop while paused reads as a stop',
  async kind => {
    await withPausedReport(kind, {}, async (day, report) => {
      stop(day, report);
      await report.pending;
      const { error, messages } = report.session();
      expect(error).toBe('');
      expect(messages.map(message => message.activity)).toContain(stopped);
      expect(calls(day)).toEqual([0, 0]);
    });
  },
);

test.each(pausedReportModels)(
  '%s: an unchanged photo and meal resume with one report call',
  async kind => {
    await withPausedReport(
      kind,
      { photo: true, meal: true },
      async (day, report) => {
        report.resume()!();
        await report.pending;
        expect(report.output()?.status).toBe('completed');
        expect(day.reports).toHaveLength(1);
      },
    );
  },
);

test.each(pausedReportModels)(
  '%s: a photo deleted after the last check does not read as a stop',
  async kind => {
    await withPausedReport(
      kind,
      { photo: true, meal: true },
      async (day, report, claim) => {
        claim.change = () => day.photos.remove('1');
        report.resume()!();
        await report.pending;
        expect(report.session().error).toBe(stale);
        expect(day.reports).toHaveLength(0);
      },
    );
  },
);
