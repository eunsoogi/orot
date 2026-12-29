// The paused day comes first: its fixture mocks native modules for the rest.
import {
  pausedReportModels,
  type PausedReport,
  type PausedReportDay,
} from '../testSupport/pausedReportDay';
import * as refreshes from '../dailyReportSnapshotRefresh';
import {
  observeReportReads,
  reportSources,
} from '../testSupport/observeReportReads';
import * as changes from '../testSupport/pausedReportChanges';
import {
  refusal,
  resumeTexts,
  withPausedReport,
  type RefusalCase as Case,
} from '../testSupport/pausedReportRefusal';

type Change = changes.PausedReportChange;
type Materials = Omit<Case, 'change'>;
const { stale, consent, general, readFailed } = resumeTexts;
const recordEdited = changes.recordChanges.edited!;
const reducedGrant = changes.consentChanges['reduced in the stored grant']!;
const newCredential = changes.consentChanges['given for another credential']!;

afterEach(() => jest.restoreAllMocks());

const together =
  (...all: Change[]): Change =>
  async (day, report) => {
    for (const change of all) await change(day, report);
  };

/** Presses with the reads observed, and gives the text and the read count. */
async function pressObserved(
  kind: (typeof pausedReportModels)[number],
  materials: Materials,
  change: Change,
  fails?: (sql: string) => boolean,
) {
  let observed: ReturnType<typeof observeReportReads> | undefined;
  const result = await withPausedReport(
    kind,
    materials,
    async (day, report) => {
      await change(day, report);
      observed = observeReportReads(day.photos.archive, fails);
      report.resume()!();
      await report.pending;
      observed.stop();
      expect([day.reports.length, day.openings.length]).toEqual([0, 0]);
      return report.session().error;
    },
  );
  return { error: result, reads: observed!.reads };
}

const both = { photo: true, meal: true };
test.each<[string, Materials, Change]>([
  ['a missing photo row', both, changes.photoConsentRemoved],
  [
    'a missing photo row and an edited record',
    both,
    together(changes.photoConsentRemoved, recordEdited),
  ],
  [
    'a missing photo row and a deleted record',
    both,
    together(changes.photoConsentRemoved, changes.recordDeleted),
  ],
  [
    'a missing photo row and an added record',
    both,
    together(changes.photoConsentRemoved, changes.recordChanges.added!),
  ],
  [
    'a missing photo row and an inactive app',
    both,
    together(changes.photoConsentRemoved, changes.appInactive),
  ],
  [
    'a missing photo row and another day',
    both,
    together(changes.photoConsentRemoved, changes.anotherDay),
  ],
  [
    'a missing meal row and another day',
    both,
    together(changes.mealConsentRemoved, changes.anotherDay),
  ],
  [
    'a reduced grant and another day',
    {},
    together(reducedGrant, changes.anotherDay),
  ],
  [
    'a new credential and another day',
    {},
    together(newCredential, changes.anotherDay),
  ],
])(
  'cloud: %s ask for the consent without a health read',
  async (_n, materials, change) => {
    const { error, reads } = await pressObserved('cloud', materials, change);
    expect(error).toBe(consent);
    expect(reads).toEqual([]);
  },
);

test('cloud: rows of another feature do not refuse the resume', async () => {
  await withPausedReport('cloud', both, async (day, report) => {
    await changes.otherFeatureConsentRemoved(day, report);
    report.resume()!();
    await report.pending;
    expect(report.output()?.status).toBe('completed');
    expect(day.reports).toHaveLength(1);
  });
});

test.each<[string, string, Change]>([
  ['a changed meal', stale, changes.mealRenamed],
  ['an edited record', stale, recordEdited],
  ['the same model saved', general, changes.sameModelSaved],
])(
  'cloud: rows of another feature leave the reason to %s',
  async (_name, text, change) => {
    const { error } = await refusal('cloud', {
      ...both,
      change: together(changes.otherFeatureConsentRemoved, change),
    });
    expect(error).toBe(text);
  },
);

const anySource = (sql: string) =>
  Object.values(reportSources).some(table => table.test(sql));
const photoList = (sql: string) => reportSources.photos.test(sql);
describe.each(pausedReportModels)('%s: storage that cannot be read', kind => {
  test.each<[string, Materials]>([
    ['no photo and no meal', {}],
    ['a photo and a meal', both],
  ])('shows a failed read for a report with %s', async (_name, materials) => {
    const { error, reads } = await pressObserved(
      kind,
      materials,
      () => {},
      anySource,
    );
    expect(reads.length).toBeGreaterThan(0);
    expect(error).toBe(readFailed);
  });

  test.each<[string, Materials]>([
    ['no photo', {}],
    ['a photo and a meal', both],
  ])(
    'keeps an edited record as the reason when the photo list fails, with %s',
    async (_name, materials) => {
      const { error } = await pressObserved(
        kind,
        materials,
        recordEdited,
        photoList,
      );
      expect(error).toBe(stale);
    },
  );
});

describe.each(pausedReportModels)('%s: a locked device', kind => {
  test('no record, photo or meal is read to choose a text', async () => {
    const { error, reads } = await pressObserved(
      kind,
      both,
      together(
        recordEdited,
        changes.mealRenamed,
        changes.supplementChanges['photo deleted']!,
        changes.lockSeenByPauseOnly,
      ),
    );
    expect(error).toBe(general);
    expect(reads).toEqual([]);
  });

  test('a record changed after the claim is not read either', async () => {
    await withPausedReport(kind, {}, async (day, report, claim) => {
      let observed: ReturnType<typeof observeReportReads> | undefined;
      claim.change = async () => {
        await together(changes.recordDeleted, changes.lockSeenByPauseOnly)(
          day,
          report,
        );
        observed = observeReportReads(day.photos.archive);
      };
      report.resume()!();
      await report.pending;
      observed!.stop();
      expect(report.session().error).toBe(general);
      expect(observed!.reads).toEqual([]);
    });
  });
});

/** Runs a change while the resume reads the records. */
function duringRecordRead(change: () => unknown) {
  const create = refreshes.createDailyReportSnapshotRefresh;
  jest
    .spyOn(refreshes, 'createDailyReportSnapshotRefresh')
    .mockImplementationOnce((...args) => {
      const refresh = create(...args);
      return Object.assign(refresh, {
        inspect: async (...given: Parameters<typeof refresh.inspect>) => {
          await change();
          return create(...args).inspect(...given);
        },
      });
    });
}

test('cloud: consent withdrawn during the record read comes before a changed record', async () => {
  const { error } = await refusal('cloud', {
    change: (day: PausedReportDay, report: PausedReport) =>
      duringRecordRead(async () => {
        await changes.recordDeleted(day, report);
        await changes.consentChanges.withdrawn!(day, report);
      }),
  });
  expect(error).toBe(consent);
});

test.each(pausedReportModels)(
  '%s: an app that becomes active after the press is still refused',
  async kind => {
    const { error } = await refusal(kind, {
      change(_day, report) {
        report.phase('inactive');
        duringRecordRead(() => report.phase('active'));
      },
    });
    expect(error).toBe(general);
  },
);
