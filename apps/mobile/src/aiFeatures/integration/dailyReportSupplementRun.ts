import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
import { runWithConversationPhotos } from '../../healthEvidence/conversationPhotoAnalysis';
import type { PhotoPresentation } from '../../healthEvidence/conversationImageObservations';
import { prepareMealRecordReader } from '../../healthEvidence/mealRecordEvidence';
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
    return await reader(database, { ...period, limit: dailyReportMealLimit });
  } catch {
    // Optional meal text never blocks the report. Nothing is guessed.
    return undefined;
  }
}

/**
 * Run a new daily report with the day's eligible Conversation images and
 * recorded meals. No extra consent prompt is shown. When images cannot be
 * used, the report continues with its other inputs and the app explains
 * the omission locally.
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
  const meals = await readDailyMeals(
    selected,
    input.includesSystemCalendar,
    { ...period, knownAt: day.generationCutoff },
    signal,
  );
  const build = (
    presentation: PhotoPresentation,
    observations: Parameters<typeof dailyReportSupplement>[0]['observations'],
    photosMaySend: () => boolean,
  ) =>
    dailyReportSupplement({
      observations,
      presentation,
      meals,
      day,
      maySend: () =>
        photosMaySend() &&
        (!meals?.modelFacts.length || meals.isCurrent?.() !== false),
    });
  const outcome = await runWithConversationPhotos<T>({
    target: { kind: 'daily_report', mode: 'new' },
    period: { ...period, timeZone: day.identity.timeZone },
    budget: dailyReportPhotoBudget,
    selected,
    signal,
    isCurrent: () => !signal.aborted,
    includes: () => true,
    generate: (observations, presentation, maySend) =>
      run(build(presentation, observations, maySend)),
  });
  if (outcome) return outcome.value;
  // The image step retired before generation: continue without images.
  return run(build({ sources: [] }, [], () => true));
}
