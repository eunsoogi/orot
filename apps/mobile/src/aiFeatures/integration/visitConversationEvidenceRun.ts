import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
import { visitBaseConsentScope } from '../../agent/execution/inferenceConsentScopes';
import type { VisitQuestionEvidenceMetadata } from '../../agent/visitQuestions/evidence';
import {
  createVisitConversationTool,
  visitConversationToolReach,
} from '../../agent/visitQuestions/conversationEvidenceTool';
import type {
  PhotoObservation,
  PhotoPresentation,
} from '../../healthEvidence/conversationImageObservations';
import { countMealsInPeriod } from '@orot/storage';
import { prepareMealRecordReader } from '../../healthEvidence/mealRecordEvidence';

import {
  VISIT_QUESTIONS_PHOTO_BUDGET,
  VISIT_QUESTIONS_PHOTO_REVIEW_DAYS,
  photoReviewPeriod,
} from '../../healthEvidence/conversationReviewLimits';
import { deviceTimeZone } from '../../i18n/civilTime';

export type VisitConversationEvidence = {
  /** Period tool for photo observations and meals, when either can be read. */
  readonly tool?: EvidenceSearchTool;
  readonly includesMeals: boolean;
  /** App-written omission lines. They are shown locally, never sent. */
  readonly notices: () => readonly string[];
  /** False once a used photo or meal permission retired during the run. */
  readonly current: () => boolean;
};

type Window = { fromInclusive: string; toExclusive: string };

/**
 * Offer meals only when their text may be sent and the lookback holds one.
 * Without the meal permission, meals in that same lookback get the local
 * notice instead. Optional meal text never blocks the questions.
 */
async function prepareVisitMeals(
  selected: PhotoSelection,
  artifacts: boolean,
  period: Window & { timeZone: string },
  signal: AbortSignal,
) {
  try {
    // Loaded on use: the Settings consent readers pull native stores.
    const { productionSettingsConsentReadServices } =
      require('../../agent/execution/SettingsConsentReadServices') as typeof import('../../agent/execution/SettingsConsentReadServices');
    const { openLocalAgentMemoryDatabase } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    const reader = await prepareMealRecordReader({
      selected,
      scope: visitBaseConsentScope(artifacts),
      services: productionSettingsConsentReadServices,
      signal,
    });
    if (!reader || signal.aborted) return {};
    const database = await openLocalAgentMemoryDatabase();
    // Meals are reviewed over the period tool's own reach, not the photo
    // period, so a meal the tool could have read is counted when not allowed
    // and one it could never read is not.
    const lookback = visitConversationToolReach(
      period.timeZone,
      period.toExclusive,
    );
    if (!reader.permitted) {
      const denied = await reader(database, { ...lookback, limit: 1 });
      return { notice: denied?.exclusion };
    }
    if (!(await countMealsInPeriod(database, lookback))) return {};
    return {
      // Retain the same grant through publication, even after the tool returns.
      mealCurrent: reader.isCurrent,
      readMeals: async (
        window: Window & { limit: number },
        readSignal: AbortSignal,
      ) => (readSignal.aborted ? undefined : reader(database, window)),
    };
  } catch {
    return {};
  }
}

/**
 * Run new visit questions with the reviewed period's Conversation photos and
 * a meal period tool. No extra consent prompt is shown. The image step sends
 * the sent JPEGs to the selected model before the question workflow starts,
 * so the workflow's own call budget is unchanged. When images cannot be
 * used, the questions continue with their other inputs and the app explains
 * the omission locally. Meals are read only through the tool, never in bulk.
 */
export async function runVisitWithConversationEvidence<T>(input: {
  readonly selected: PhotoSelection;
  readonly artifacts: boolean;
  /** The live map of the workflow context; a read-only view gets no tool. */
  readonly metadata: ReadonlyMap<string, VisitQuestionEvidenceMetadata>;
  readonly signal: AbortSignal;
  readonly now?: () => string;
  readonly run: (conversation: VisitConversationEvidence) => Promise<T>;
}): Promise<T> {
  const { selected, signal, run } = input;
  // Generation start is read once. The photo period, the denied-meal count and
  // every tool read end at this same instant, never at a later clock.
  const started = (input.now ?? (() => new Date().toISOString()))();
  const now = () => started;
  const timeZone = deviceTimeZone();
  const period = {
    ...photoReviewPeriod(VISIT_QUESTIONS_PHOTO_REVIEW_DAYS, started),
    timeZone,
  };
  const meals = await prepareVisitMeals(
    selected,
    input.artifacts,
    period,
    signal,
  );
  const readMeals = meals.readMeals;
  const build = (
    observations: readonly PhotoObservation[],
    presentation: PhotoPresentation,
    live: () => boolean,
  ): VisitConversationEvidence => {
    const notices = new Set<string>();
    if (presentation.omission) notices.add(presentation.omission);
    if (meals.notice) notices.add(meals.notice);
    const photos = observations.flatMap(observation => {
      const source = presentation.sources.find(s => s.id === observation.id);
      return source ? [{ source, observation }] : [];
    });
    const metadata = input.metadata instanceof Map ? input.metadata : null;
    return {
      tool:
        metadata && (photos.length || readMeals)
          ? createVisitConversationTool({
              photos,
              readMeals,
              timeZone,
              now,
              metadata,
              notice: text => notices.add(text),
            })
          : undefined,
      includesMeals: readMeals !== undefined,
      notices: () => [...notices],
      current: () => live() && (meals.mealCurrent?.() ?? true),
    };
  };
  let outcome: { value: T } | undefined;
  const { runWithConversationPhotos } =
    require('../../healthEvidence/conversationPhotoAnalysis') as typeof import('../../healthEvidence/conversationPhotoAnalysis');
  await runWithConversationPhotos<T>({
    target: { kind: 'visit_questions', mode: 'new' },
    period,
    budget: VISIT_QUESTIONS_PHOTO_BUDGET,
    selected,
    signal,
    isCurrent: () => !signal.aborted,
    includes: () => true,
    generate: async (observations, _signal, presentation, live) => {
      const value = await run(build(observations, presentation, live));
      outcome = { value };
      return value;
    },
    publish: () => true,
  });
  if (outcome) return outcome.value;
  // The image step retired before generation: continue without images.
  return run(build([], { sources: [] }, () => !signal.aborted));
}
