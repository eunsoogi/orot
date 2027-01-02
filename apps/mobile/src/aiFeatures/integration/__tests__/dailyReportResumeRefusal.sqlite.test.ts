// The paused day comes first: its fixture mocks native modules for the rest.
import { pausedReportModels } from '../testSupport/pausedReportDay';
import * as changes from '../testSupport/pausedReportChanges';
import {
  refusal,
  withPausedReport,
  resumeTexts,
  type RefusalCase as Case,
} from '../testSupport/pausedReportRefusal';

type Change = changes.PausedReportChange;
const { consent, general } = resumeTexts;

afterEach(() => jest.restoreAllMocks());

const named = (
  prefix: string,
  group: Record<string, Change>,
  options: Omit<Case, 'change'> = {},
) =>
  Object.entries(group).map(
    ([name, change]) =>
      [`${prefix} ${name}`, { ...options, change }] as [string, Case],
  );
const everyModel: [string, string, Case][] = [
  ['another model', general, { change: changes.anotherModel }],
  ['the same model saved', general, { change: changes.sameModelSaved }],
  ['another day', general, { change: changes.anotherDay }],
  ['an inactive app', general, { change: changes.appInactive }],
  [
    'an inactive app with a photo and a meal',
    general,
    { change: changes.appInactive, photo: true, meal: true },
  ],
  [
    'an app left after the claim',
    general,
    { change: changes.appInactive, claimed: true },
  ],
  ['an unannounced lock', general, { change: changes.lockSeenByPauseOnly }],
];

test.each(
  pausedReportModels.flatMap(kind =>
    everyModel.map(([name, text, test]) => [kind, name, text, test] as const),
  ),
)('%s: %s names its reason', async (kind, _name, text, test) => {
  const { error, draft } = await refusal(kind, test);
  expect(error).toBe(text);
  expect(draft).toBe('');
});

test.each(
  pausedReportModels.flatMap(kind =>
    [
      ...named('a record', changes.recordChanges),
      [
        'a record deleted after the claim',
        { change: changes.recordDeleted, claimed: true },
      ] as [string, Case],
      ...named('a used', changes.supplementChanges, {
        photo: true,
        meal: true,
      }),
    ].map(([name, test]) => [kind, name, test] as const),
  ),
)('%s: %s leaves the paused report going', async (kind, _name, test) => {
  await withPausedReport(kind, test, async (day, report, claim) => {
    const press = report.resume()!;
    if (test.claimed) claim.change = () => test.change(day, report);
    else await test.change(day, report);
    press();
    await report.pending;
    expect(report.output()?.status).toBe('completed');
    expect(day.reports).toHaveLength(1);
  });
});

test.each([
  ...named('consent', changes.consentChanges),
  [
    'the meal consent of a used meal removed',
    { change: changes.mealConsentRemoved, photo: true, meal: true },
  ] as [string, Case],
  [
    'the meal record switch turned off after a meal was used',
    { change: changes.mealSwitchTurnedOff, meal: true },
  ] as [string, Case],
])('cloud: %s asks for the consent', async (_name, test) => {
  expect((await refusal('cloud', test)).error).toBe(consent);
});

test('cloud: consent widened in the stored grant asks for the consent', async () => {
  let widen!: () => unknown;
  const { error } = await refusal(
    'cloud',
    { change: () => widen() },
    async day => {
      widen = await changes.pauseUnderOlderConsent(day);
    },
  );
  expect(error).toBe(consent);
});

test('cloud: another account shows the general text', async () => {
  const { error } = await refusal('cloud', { change: changes.anotherAccount });
  expect(error).toBe(general);
});
