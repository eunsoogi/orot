import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { render, screen } from '@testing-library/react-native';
import { visitBaseConsentScope } from '../../agent/execution/inferenceConsentScopes';
import { writeMealRecordSharing } from '../../agent/execution/mealRecordSharing';
import type { SettingsConsentPermission } from '../../agent/execution/settingsConsentGrant';
import { productionSettingsConsentReadServices } from '../../agent/execution/SettingsConsentReadServices';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { dailyReportBaseScope } from '../../aiFeatures/integration/dailyReportConsentRequest';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import {
  makeSummary,
  recordSummaryRequests,
  seedSummaryDay,
  summaryDay,
  summaryMenu,
} from '../../aiFeatures/integration/testSupport/settingsDailySummary';
import { SavedDailyReportBody } from '../../generatedReports/SavedDailyReportBody';
import { prepareMealRecordReader } from '../../healthEvidence/mealRecordEvidence';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';
import {
  rewriteStoredConsent,
  withoutMeals,
} from '../testSupport/rewriteStoredConsent';

jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: () => ({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: () => () => undefined,
  }),
}));

const switchOff =
  '식단 기록 1건은 식단 기록 공유가 꺼져 있어 반영하지 않았어요. 식단 설정에서 식단 기록 공유를 켜면 다음부터 반영해요.';
const noConsent =
  '식단 기록 1건은 전송 동의가 없어 반영하지 않았어요. 모델 설정에서 대화 모델을 선택해 저장하고 동의하면, 식단 설정의 식단 기록 공유가 켜져 있을 때 다음부터 반영해요.';

let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
let sent: string[];
beforeEach(async () => {
  f = await mealPhotoSettingsFixture();
  await f.reset();
  await agreeToMealPhotos(f);
  await seedSummaryDay(f.database);
  sent = recordSummaryRequests();
});
afterEach(() => f.end());

/** Makes the summary and returns the line its saved result shows about meal records. */
async function shownLine() {
  expect((await makeSummary(f.database)).status).toBe('completed');
  const saved = await createDailyReportStorage(f.database).lookup(summaryDay);
  if (saved.status !== 'saved') throw new Error('Synthetic summary not saved');
  const view = await render(
    <SavedDailyReportBody report={dailyReportPresentation(saved)} />,
  );
  const line = screen.queryByText(/식단 기록 \d+건/)?.props.children;
  await view.unmount();
  return line;
}

type Scope = Parameters<typeof prepareMealRecordReader>[0]['scope'];
/** The line that the reader of meal records gives a feature with the saved model. */
async function readLine(scope: Scope = dailyReportBaseScope(false)) {
  const read = await prepareMealRecordReader({
    selected: requireSelectedAi(await resolveSelectedAiProvider()),
    scope,
    services: productionSettingsConsentReadServices,
    signal: new AbortController().signal,
  });
  const meals = await read!(f.database, {
    fromInclusive: '2035-01-01T00:00:00.000Z',
    toExclusive: '2035-01-02T00:00:00.000Z',
  });
  return { line: meals!.exclusion, facts: meals!.modelFacts.length };
}

/** An earlier consent that names meal records for Visit Questions only. */
const mealsForVisitsOnly = (saved: readonly SettingsConsentPermission[]) => [
  ...withoutMeals(saved),
  ...saved.filter(
    row => !withoutMeals([row]).length && row.purpose === 'visit_questions',
  ),
];

test('only the switch is off: the result names the switch, and no meal record is sent', async () => {
  expect(await shownLine()).toBe(switchOff);
  expect(sent).toHaveLength(2);
  expect(sent.join('')).not.toContain(summaryMenu);
});

test('the consent and the switch are there: no line, and the meal records are sent', async () => {
  await writeMealRecordSharing(true);
  expect(await shownLine()).toBeUndefined();
  expect(sent.join('')).toContain(summaryMenu);
});

test.each([
  ['names no meal records', withoutMeals, false],
  ['names them for another purpose only', mealsForVisitsOnly, true],
] as const)(
  'a consent that %s: the result names the consent, and no meal record is sent',
  async (_name, permissions, on) => {
    await rewriteStoredConsent(f.grants, permissions);
    await writeMealRecordSharing(on);
    expect(await shownLine()).toBe(noConsent);
    expect(sent).toHaveLength(2);
    expect(sent.join('')).not.toContain(summaryMenu);
    // The same consent and switch decide for each use on its own.
    expect(await readLine(visitBaseConsentScope(false))).toEqual(
      on ? { line: undefined, facts: 1 } : { line: noConsent, facts: 0 },
    );
  },
);

test.each([
  ['withdrawn', () => resetInferenceConsentReceipts()],
  ['for another account', () => f.connect('anthropic-api', 'b'.repeat(64))],
  [
    'for another model',
    async () => {
      const option = await f.connect('gemini-api');
      await providerSelectionStore.save({
        providerId: option.provider.id,
        modelId: option.modelId,
      });
    },
  ],
] as const)(
  'a consent that is %s: the line names the consent, and nothing is sent at all',
  async (_name, change) => {
    await writeMealRecordSharing(true);
    await change();
    expect(await readLine()).toEqual({ line: noConsent, facts: 0 });
    await makeSummary(f.database).catch(() => undefined);
    expect(sent).toEqual([]);
  },
);
