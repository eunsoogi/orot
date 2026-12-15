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

export const DISEASE_REQUEST =
  '현재 앱 기록에서 검토할 수 있는 질환 가능성을 찾아 주세요. 확진하지 말고, 지지·반대 근거와 불확실성 및 더 필요한 자료를 모두 밝혀 주세요.';

/** Images and characters of photo observations inside the #3804 budget. */
export const diseasePhotoBudget = { images: 4, characters: 400 };
/** The reviewed period for Conversation photos and the meal line. */
export const diseaseReviewDays = 90;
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

/** Append app-written lines to the first possibility, within the saved limit. */
export function withDiseaseNotices(
  outcome: DiseaseHypothesisRunOutcome,
  notices: readonly string[],
): DiseaseHypothesisRunOutcome {
  if (
    !notices.length ||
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
        hypotheses: outcome.result.value.hypotheses.map((item, index) =>
          index === 0
            ? {
                ...item,
                missingData: [
                  ...new Set([...item.missingData, ...notices]),
                ].slice(0, MISSING_DATA_LIMIT),
              }
            : item,
        ),
      },
    },
  };
}

/**
 * Wrap a new disease possibility run with the reviewed period's Conversation
 * photos as supporting context only. Observations go to the model as dated,
 * untrusted context, never as evidence it can cite, so nothing is diagnosed
 * from a photo and the result's sources are unchanged until the shared
 * source display lands. Meals are not used: when the period holds any, one
 * app-written line says so. Photo omissions stay app-written lines too, and
 * neither line is sent to a model. A result whose photo lease retired is
 * stale rather than saved. No extra consent prompt is shown.
 */
export function diseaseRunnerWithConversation(
  runner: Runner,
  selected: PhotoSelection,
  signal: AbortSignal,
  now: () => string = () => new Date().toISOString(),
): Runner {
  return async (workflow, ...rest) => {
    const end = Date.parse(now());
    const period = {
      fromInclusive: new Date(
        end - diseaseReviewDays * 86_400_000,
      ).toISOString(),
      toExclusive: new Date(end).toISOString(),
    };
    const meals = await mealsInPeriod(period);
    const run = async (
      observations: readonly PhotoObservation[],
      presentation: PhotoPresentation,
    ) => {
      const photos = observations.flatMap(observation => {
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
      const outcome = await runner(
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
      );
      return withDiseaseNotices(outcome, [
        ...(presentation.omission ? [presentation.omission] : []),
        ...(meals ? [t('evidenceSource.mealNotUsed', { count: meals })] : []),
      ]);
    };
    let outcome: { value: DiseaseHypothesisRunOutcome } | undefined;
    const { runWithConversationPhotos } =
      require('../../healthEvidence/conversationPhotoAnalysis') as typeof import('../../healthEvidence/conversationPhotoAnalysis');
    await runWithConversationPhotos<DiseaseHypothesisRunOutcome>({
      target: { kind: 'possibilities', mode: 'new' },
      period: {
        ...period,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      budget: diseasePhotoBudget,
      selected,
      signal,
      isCurrent: () => !signal.aborted,
      includes: () => true,
      generate: async (observations, _signal, presentation, live) => {
        const value = await run(observations, presentation);
        // A used photo that changed during the run makes the result stale.
        outcome = {
          value:
            live() || !observations.length || value.status !== 'workflow'
              ? value
              : {
                  status: 'workflow',
                  result: {
                    status: 'stale_evidence',
                    reason: 'A used Conversation photo changed during the run.',
                    checkpoint: value.result.checkpoint,
                  },
                },
        };
        return outcome.value;
      },
      publish: () => true,
    });
    if (outcome) return outcome.value;
    // The image step retired before generation: continue without images.
    return run([], { sources: [] });
  };
}
