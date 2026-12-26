import {
  capturePossibilityPhotoSources,
  type PossibilityPhotoSources,
} from '../../diseaseHypotheses/possibilityPhotoSources';
import { countMealsInPeriod } from '@orot/storage';
import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';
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

/** Keep the sent attachment labels in order, with a count for each label. */
export function usedPhotoLines(presentation: PhotoPresentation) {
  const counts = new Map<string, number>();
  for (const source of presentation.sources)
    counts.set(source.label, (counts.get(source.label) ?? 0) + 1);
  return [...counts].map(([label, count]) =>
    t('evidenceSource.usedConversationPhoto', { label, count }),
  );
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
