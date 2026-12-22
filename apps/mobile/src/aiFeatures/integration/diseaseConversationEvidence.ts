import {
  capturePossibilityPhotoSources,
  attachPossibilityPhotoSources,
  type PossibilityPhotoSources,
} from '../../diseaseHypotheses/possibilityPhotoSources';
import { countMealsInPeriod } from '@orot/storage';
import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
import type { DiseaseHypothesisRunOutcome } from '../../diseaseHypotheses/task';
import type { runDiseaseHypothesisAnalysis } from '../../diseaseHypotheses/task';
import { conversationPhotoModelText } from '../../healthEvidence/conversationEvidenceText';
import type {
  PhotoObservation,
  PhotoPresentation,
} from '../../healthEvidence/conversationImageObservations';
import { t } from '../../i18n';
import {
  DISEASE_POSSIBILITY_PHOTO_BUDGET,
  DISEASE_POSSIBILITY_PHOTO_REVIEW_DAYS,
  photoReviewPeriod,
} from '../../healthEvidence/conversationReviewLimits';
import { deviceTimeZone } from '../../i18n/civilTime';

export const DISEASE_REQUEST =
  '현재 앱 기록에서 검토할 수 있는 질환 가능성을 찾아 주세요. 확진하지 말고, 지지·반대 근거와 불확실성 및 더 필요한 자료를 모두 밝혀 주세요.';

/** Saved missingData holds at most six lines. */
const MISSING_DATA_LIMIT = 6;

type Runner = typeof runDiseaseHypothesisAnalysis;

/** Count meals in the reviewed period only. Their text is never read. */
async function mealsInPeriod(period: {
  fromInclusive: string;
  toExclusive: string;
}) {
  try {
    const { openLocalAgentMemoryDatabase } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    return await countMealsInPeriod(
      await openLocalAgentMemoryDatabase(),
      period,
    );
  } catch {
    return 0;
  }
}

/** App-written lines always stay. When the saved list is full they take the
 * place of the last model-written lines, never the other way round. */
function keepAppLines(model: readonly string[], notices: readonly string[]) {
  const app = [...new Set(notices)].slice(0, MISSING_DATA_LIMIT);
  const kept = [...new Set(model)].filter(line => !app.includes(line));
  return [...kept.slice(0, MISSING_DATA_LIMIT - app.length), ...app];
}

/** Keep the sent attachment labels in order, with a count for each label. */
export function usedPhotoLines(presentation: PhotoPresentation) {
  const counts = new Map<string, number>();
  for (const source of presentation.sources)
    counts.set(source.label, (counts.get(source.label) ?? 0) + 1);
  return [...counts].map(([label, count]) =>
    t('evidenceSource.usedConversationPhoto', { label, count }),
  );
}

/** Keep app-written notices and labels within the saved result limit. */
export function withDiseaseNotices(
  outcome: DiseaseHypothesisRunOutcome,
  notices: readonly string[],
  usedPhotos: readonly string[] = [],
): DiseaseHypothesisRunOutcome {
  if (
    (!notices.length && !usedPhotos.length) ||
    outcome.status !== 'workflow' ||
    outcome.result.status !== 'result'
  )
    return outcome;
  return {
    ...outcome,
    result: {
      ...outcome.result,
      value: {
        ...outcome.result.value,
        ...(usedPhotos.length ? { conversationPhotos: usedPhotos } : {}),
        hypotheses: outcome.result.value.hypotheses.map((item, index) =>
          index === 0 && notices.length
            ? {
                ...item,
                missingData: keepAppLines(item.missingData, notices),
              }
            : item,
        ),
      },
    },
  };
}

/**
 * Run a new disease possibility analysis with the reviewed period's Conversation photos as supporting
 * context only. Observations go to the model as dated, untrusted context,
 * never as evidence it can cite, so nothing is diagnosed from a photo and the
 * result's sources are unchanged until the shared source display lands. Meals
 * are not used: when the period holds any, one app-written line says so.
 * Photo omissions stay app-written lines too, and neither line is sent to a
 * model. Without a protected image permission no image is sent and the run
 * goes on without photos. `stale` replaces a result whose used photo changed
 * during the run, so the caller never saves it. No consent prompt is shown.
 */
export async function runWithDiseaseConversationPhotos<T>(input: {
  readonly selected: PhotoSelection;
  readonly resolveImages?: () => Promise<PhotoSelection>;
  readonly signal: AbortSignal;
  readonly now?: () => string;
  readonly run: (
    photos: readonly string[],
    notices: readonly string[],
    usedPhotos: readonly string[],
  ) => Promise<T>;
  readonly stale: (value: T) => T;
  readonly withOwnedPhotoSources?: (
    value: T,
    sources: PossibilityPhotoSources,
  ) => T;
}): Promise<T> {
  const { selected, signal } = input;
  const period = photoReviewPeriod(
    DISEASE_POSSIBILITY_PHOTO_REVIEW_DAYS,
    (input.now ?? (() => new Date().toISOString()))(),
  );
  const meals = await mealsInPeriod(period);
  const mealLine = meals
    ? [t('evidenceSource.mealNotUsed', { count: meals })]
    : [];
  let made: { value: T; used: boolean; live: () => boolean } | undefined;
  let published = false;
  let retained: PossibilityPhotoSources | undefined;
  let admittedObservations: readonly PhotoObservation[] | undefined;
  const { runWithConversationPhotos } =
    require('../../healthEvidence/conversationPhotoAnalysis') as typeof import('../../healthEvidence/conversationPhotoAnalysis');
  const kept = await runWithConversationPhotos<T>({
    target: { kind: 'possibilities', mode: 'new' },
    period: {
      ...period,
      timeZone: deviceTimeZone(),
    },
    budget: DISEASE_POSSIBILITY_PHOTO_BUDGET,
    selected,
    resolveImages: input.resolveImages,
    signal,
    isCurrent: () => !signal.aborted,
    includes: () => true,
    generate: async (observations, _signal, presentation, live) => {
      const value = await input.run(
        photoLines(observations, presentation),
        [
          ...(presentation.omission ? [presentation.omission] : []),
          ...mealLine,
        ],
        usedPhotoLines(presentation),
      );
      made = { value, used: observations.length > 0, live };
      admittedObservations = observations;
      return value;
    },
    // Reached only after the step proves every used photo is still current.
    publish: (_value, presentation) => {
      published = true;
      if (input.withOwnedPhotoSources && admittedObservations)
        retained = capturePossibilityPhotoSources(
          admittedObservations,
          presentation,
        );
      return true;
    },
  });
  if (made)
    // A used photo that changed during the run makes the result stale.
    return !made.used || (kept && published && made.live())
      ? retained && input.withOwnedPhotoSources
        ? input.withOwnedPhotoSources(made.value, retained)
        : made.value
      : input.stale(made.value);
  // The image step retired before generation: continue without images.
  return input.run([], mealLine, []);
}

function photoLines(
  observations: readonly PhotoObservation[],
  presentation: PhotoPresentation,
) {
  return observations.flatMap(observation => {
    const source = presentation.sources.find(s => s.id === observation.id);
    return source
      ? [
          conversationPhotoModelText(
            source.label,
            observation.visualObservation,
          ),
        ]
      : [];
  });
}

/** The disease possibility screen route of the shared photo step above. */
export function diseaseRunnerWithConversation(
  runner: Runner,
  selected: PhotoSelection,
  signal: AbortSignal,
  now?: () => string,
): Runner {
  return (workflow, ...rest) =>
    runWithDiseaseConversationPhotos<DiseaseHypothesisRunOutcome>({
      selected,
      signal,
      ...(now ? { now } : {}),
      run: async (photos, notices, usedPhotos) =>
        withDiseaseNotices(
          await runner(
            photos.length
              ? {
                  ...workflow,
                  context: {
                    ...(typeof workflow.context === 'object' &&
                    workflow.context !== null &&
                    !Array.isArray(workflow.context)
                      ? workflow.context
                      : {}),
                    conversationPhotoContext: photos,
                  },
                }
              : workflow,
            ...rest,
          ),
          notices,
          usedPhotos,
        ),
      withOwnedPhotoSources: attachPossibilityPhotoSources,
      stale: value =>
        value.status !== 'workflow'
          ? value
          : {
              status: 'workflow',
              result: {
                status: 'stale_evidence',
                reason: 'A used Conversation photo changed during the run.',
                checkpoint: value.result.checkpoint,
              },
            },
    });
}
