import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import {
  readMealCitationFact,
  readMealPeriod,
  type SqlDatabase,
} from '@orot/storage';
import type { VisitQuestionConversationSource } from '@orot/domain';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { mealModelFact } from '../../healthEvidence/mealRecordEvidence';
import { openConversationPhotoReview } from '../../storage/conversationPhotoReview';
import {
  conversationSourceItem,
  type MealFact,
  type VisitConversationSourcePort,
} from './conversationEvidence';

/** The cited instant only: one millisecond, half open. */
function instant(at: string) {
  const time = Date.parse(at);
  return {
    fromInclusive: new Date(time).toISOString(),
    toExclusive: new Date(time + 1).toISOString(),
  };
}

type PhotoSource = Extract<
  VisitQuestionConversationSource,
  { kind: 'conversation_photo' }
>;

async function reviewPhoto(source: PhotoSource, ownsRequest: () => boolean) {
  if (!Number.isFinite(Date.parse(source.occurredAt))) return;
  const match = /^([^#]+)#([1-3])$/u.exec(source.id);
  if (!match || source.revision !== 'sent-jpeg-v1') return;
  const [, reply, position] = match;
  const photoIndex = Number(position) - 1;
  const review = await openConversationPhotoReview(
    { ...instant(source.occurredAt), timeZone: 'UTC' },
    ownsRequest,
  );
  const target = review?.groups.find(
    group =>
      group.direct?.reply === reply && photoIndex < (group.photoCount ?? 3),
  )?.direct;
  if (target && review?.owned()) return { photoIndex, review, target };
}

/**
 * Read the source behind a citation again. A photo must still be a visible,
 * owned and undeleted submission that held this position; its saved
 * observation is reused, never regenerated. A meal must still exist with
 * the same time, slot and menu names. Any read failure counts as changed.
 */
async function current(
  source: VisitQuestionConversationSource,
): Promise<MealFact | null | undefined> {
  try {
    if (!Number.isFinite(Date.parse(source.occurredAt))) return undefined;
    const window = instant(source.occurredAt);
    if (source.kind === 'conversation_photo') {
      return (await reviewPhoto(source, () => true)) ? null : undefined;
    }
    const { openLocalAgentMemoryDatabase } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    const database = await openLocalAgentMemoryDatabase();
    const { records } = await readMealPeriod(database, {
      ...window,
      limit: 20,
    });
    const meal = records.find(
      row => row.id === source.id && row.menuNames.length,
    );
    if (!meal) return undefined;
    const fact = mealModelFact(meal);
    return fingerprint({ ...fact, occurredAt: meal.occurredAt }) ===
      source.revision
      ? fact
      : undefined;
  } catch {
    return undefined;
  }
}

/** Open metadata and an ephemeral photo loader. No image is read here:
 * a photo shows its saved label and kept description once its submission is
 * still visible and owned; a meal shows its current time, slot and menus. A
 * deleted, hidden or changed source reads as missing. */
export async function readConversationEvidenceSource(
  source: VisitQuestionConversationSource,
  signal: AbortSignal,
  savedDisplay?: {
    readonly database: SqlDatabase;
    readonly current: () => boolean;
  },
): Promise<
  import('../../aiFeatures/integration/evidenceSourceDocument').EvidenceSourceReadResult
> {
  const owned = () => !signal.aborted && savedDisplay?.current() !== false;
  if (!owned()) return { status: 'unavailable' };
  if (source.kind === 'conversation_photo') {
    const held = await reviewPhoto(source, owned).catch(() => undefined);
    if (!owned()) return { status: 'unavailable' };
    if (!held) return { status: 'missing' };
    const { photoIndex, review, target } = held;
    const ownerCurrent = () => owned() && review.owned();
    return {
      status: 'available',
      retainedSourceCurrent: ownerCurrent,
      document: {
        sourceKind: 'conversation_evidence',
        source,
        photo: {
          current: ownerCurrent,
          subscribe: review.subscribe,
          async read(imageSignal) {
            const protection = createNativeProtectedDataWitness();
            if (!protection) return;
            let interrupted = false;
            const stop = protection.subscribeToLoss(() => {
              interrupted = true;
            });
            const active = () =>
              !interrupted &&
              !imageSignal.aborted &&
              ownerCurrent() &&
              protection.isForeground();
            try {
              if (!active() || !(await protection.confirmAvailable())) return;
              const before = await review.recheck();
              if (!active() || !before?.current()) return;
              const images = await review.read(
                target,
                () => active() && before.current(),
              );
              if (!images?.[photoIndex] || !active()) return;
              if (!(await protection.confirmAvailable()) || !active()) return;
              if (before.current()) return images[photoIndex];
            } finally {
              stop();
            }
          },
        },
      },
    };
  }
  // A saved display opens the same extant meal by ID even after a time or
  // menu edit. Model reuse still checks the original instant and revision.
  const fact = savedDisplay
    ? await readMealCitationFact(savedDisplay.database, source.id)
        .then(meal => (meal ? mealModelFact(meal) : undefined))
        .catch(() => 'unavailable' as const)
    : await current(source);
  if (!owned() || fact === 'unavailable') return { status: 'unavailable' };
  if (fact === undefined) return { status: 'missing' };
  return {
    status: 'available',
    document: {
      sourceKind: 'conversation_evidence',
      source,
      ...(fact ? { meal: fact } : {}),
    },
  };
}

/** Production checks for a cited Conversation photo or recorded meal. */
export const visitConversationSources: VisitConversationSourcePort = {
  async validate(source) {
    return (await current(source)) !== undefined;
  },
  async reload(source) {
    const fact = await current(source);
    return fact === undefined
      ? undefined
      : conversationSourceItem(source, fact ?? undefined);
  },
};
