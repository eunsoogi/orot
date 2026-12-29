import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
import { runWithConversationPhotos } from '../../healthEvidence/conversationPhotoAnalysis';
import type { PhotoPresentation } from '../../healthEvidence/conversationImageObservations';
import { prepareMealRecordReader } from '../../healthEvidence/mealRecordEvidence';
import { stableJson } from './evidenceUtils';
import { dailyReportBaseScope } from './dailyReportConsentRequest';
import {
  dailyReportSupplement,
  type DailyReportSupplement,
} from './dailyReportSupplement';
import { DAILY_SUMMARY_PHOTO_BUDGET } from '../../healthEvidence/conversationReviewLimits';

/** Images and characters for photo observations inside the #3804 budget. */
export const dailyReportPhotoBudget = DAILY_SUMMARY_PHOTO_BUDGET;
/** Recorded meals of one local day. Later ones use the omission line. */
export const dailyReportMealLimit = 12;

type Day = Readonly<{
  identity: { timeZone: string };
  interval: { fromInclusive: string; toExclusive: string };
  generationCutoff: string;
  effectiveCutoff: string;
}>;

async function readDailyMeals(
  selected: PhotoSelection,
  calendar: boolean,
  period: { fromInclusive: string; toExclusive: string; knownAt: string },
  signal: AbortSignal,
) {
  try {
    // Loaded on use, like the database: the Settings consent reader pulls
    // native stores that the report's module graph must not need at import.
    const { productionSettingsConsentReadServices } =
      require('../../agent/execution/SettingsConsentReadServices') as typeof import('../../agent/execution/SettingsConsentReadServices');
    const reader = await prepareMealRecordReader({
      selected,
      scope: dailyReportBaseScope(calendar),
      services: productionSettingsConsentReadServices,
      projectLocalNutrition: true,
      signal,
    });
    if (!reader || signal.aborted) return undefined;
    const { openLocalAgentMemoryDatabase } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    const database = await openLocalAgentMemoryDatabase();
    if (signal.aborted) return undefined;
    const selection = { ...period, limit: dailyReportMealLimit };
    const meals = await reader(database, selection);
    if (!meals) return undefined;
    const snapshot = (value: typeof meals) =>
      stableJson([
        value.sources,
        value.modelFacts,
        value.omittedCount,
        value.exclusion,
      ]);
    const fingerprint = snapshot(meals);
    return {
      meals,
      reprove: async () => {
        if (!meals.isCurrent) return true; // No approved meal content was read.
        if (!meals.isCurrent() || signal.aborted) return false;
        const current = await reader(database, selection).catch(
          () => undefined,
        );
        return (
          current?.isCurrent?.() === true && snapshot(current) === fingerprint
        );
      },
    };
  } catch {
    // Optional meal text never blocks the report. Nothing is guessed.
    return undefined;
  }
}

const endedWithReason = (value: unknown) =>
  typeof value === 'object' &&
  value !== null &&
  'status' in value &&
  value.status === 'failed';

/**
 * Run a new daily report with the day's eligible Conversation images and
 * recorded meals. No extra consent prompt is shown. When images cannot be
 * used, the report continues with its other inputs and the app explains
 * the omission locally. The report's own save is gated on the live lease.
 */
export async function runDailyReportWithSupplement<T>(input: {
  selected: PhotoSelection;
  day: Day;
  includesSystemCalendar: boolean;
  signal: AbortSignal;
  run: (supplement: DailyReportSupplement | undefined) => Promise<T>;
}): Promise<T> {
  const { selected, day, signal, run } = input;
  const period = {
    fromInclusive: day.interval.fromInclusive,
    toExclusive: day.effectiveCutoff,
  };
  if (Date.parse(period.fromInclusive) >= Date.parse(period.toExclusive))
    return run(undefined);
  const mealRead = await readDailyMeals(
    selected,
    input.includesSystemCalendar,
    { ...period, knownAt: day.generationCutoff },
    signal,
  );
  const build = (
    presentation: PhotoPresentation,
    observations: Parameters<typeof dailyReportSupplement>[0]['observations'],
    live: () => boolean,
    reprove: () => Promise<boolean>,
  ) => {
    // An empty photo step supplied neither a fact nor an omission. Its
    // optional archive lease cannot retire an independently owned meal read.
    const usesPhotos =
      observations.length > 0 ||
      presentation.sources.length > 0 ||
      presentation.omission !== undefined;
    return dailyReportSupplement({
      observations,
      presentation,
      meals: mealRead?.meals,
      day,
      current: () =>
        !signal.aborted &&
        (!usesPhotos || live()) &&
        (mealRead?.meals.isCurrent?.() ?? true),
      reprove: async () =>
        !signal.aborted &&
        (!usesPhotos || ((await reprove()) && live())) &&
        (await mealRead?.reprove()) !== false &&
        !signal.aborted,
    });
  };
  let outcome: { value: T } | undefined;
  await runWithConversationPhotos<T>({
    target: { kind: 'daily_report', mode: 'new' },
    period: { ...period, timeZone: day.identity.timeZone },
    budget: dailyReportPhotoBudget,
    selected,
    signal,
    isCurrent: () => !signal.aborted,
    includes: () => true,
    generate: async (observations, _signal, presentation, live, reprove) => {
      const value = await run(build(presentation, observations, live, reprove));
      outcome = { value };
      return value;
    },
    publish: () => true,
    endedWithReason,
  });
  if (outcome) return outcome.value;
  // The image step retired before generation: continue without images.
  const open = () => !signal.aborted;
  return run(build({ sources: [] }, [], open, async () => open()));
}
