import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { readMealPeriod } from '@orot/storage';
import type { VisitQuestionConversationSource } from '@orot/domain';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { mealModelFact } from '../../healthEvidence/mealRecordEvidence';
import { openConversationPhotoReview } from '../../storage/conversationPhotoReview';
import { readBetweenWrites } from '../../storage/readBetweenWrites';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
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

async function reviewPhoto(
  source: PhotoSource,
  signal = new AbortController().signal,
) {
  if (!Number.isFinite(Date.parse(source.occurredAt))) return;
  const match = /^([^#]+)#([1-3])$/u.exec(source.id);
  if (!match || source.revision !== 'sent-jpeg-v1') return;
  const [, reply, position] = match;
  const photoIndex = Number(position) - 1;
  // The app may store something else meanwhile, such as the record of a tool
  // call of this run. That ends the read but says nothing about the photo.
  const review = await readBetweenWrites(
    await openLocalConversationArchiveDatabase(),
    signal,
    () =>
      openConversationPhotoReview(
        { ...instant(source.occurredAt), timeZone: 'UTC' },
        () => !signal.aborted,
      ),
  );
  // Without the inventory nothing is known about the photo.
  if (!review?.owned()) throw new Error('The sent photos could not be read.');
  const target = review.groups.find(
    group =>
      group.direct?.reply === reply && photoIndex < (group.photoCount ?? 3),
  )?.direct;
  if (target) return { photoIndex, review, target };
}

/**
 * Read the source behind a citation again. A photo must still be a visible,
 * owned and undeleted submission that held this position; its saved
 * observation is reused, never regenerated. A meal must still exist with
 * the same time, slot and menu names. A read that fails throws: it says
 * nothing about the source.
 */
async function current(
  source: VisitQuestionConversationSource,
): Promise<MealFact | null | undefined> {
  if (!Number.isFinite(Date.parse(source.occurredAt))) return undefined;
  if (source.kind === 'conversation_photo')
    return (await reviewPhoto(source)) ? null : undefined;
  const { openLocalAgentMemoryDatabase } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  const { records } = await readMealPeriod(database, {
    ...instant(source.occurredAt),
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
}

/** Open metadata and an ephemeral photo loader. No image is read here:
 * a photo shows its saved label and kept description once its submission is
 * still visible and owned; a meal shows its current time, slot and menus. A
 * deleted, hidden or changed source reads as missing. */
export async function readConversationEvidenceSource(
  source: VisitQuestionConversationSource,
  signal: AbortSignal,
): Promise<
  import('../../aiFeatures/integration/evidenceSourceDocument').EvidenceSourceReadResult
> {
  if (source.kind === 'conversation_photo') {
    let held: Awaited<ReturnType<typeof reviewPhoto>>;
    try {
      held = await reviewPhoto(source, signal);
    } catch {
      // A failed archive or inventory read says nothing about whether the photo still exists.
      return { status: 'unavailable' };
    }
    if (signal.aborted) return { status: 'unavailable' };
    if (!held) return { status: 'missing' };
    const { photoIndex, review, target } = held;
    return {
      status: 'available',
      retainedSourceCurrent: review.owned,
      document: {
        sourceKind: 'conversation_evidence',
        source,
        photo: {
          current: review.owned,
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
              review.owned() &&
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
  let fact: Awaited<ReturnType<typeof current>>;
  try {
    fact = await current(source);
  } catch {
    // A failed storage read must stay unavailable rather than claiming the meal is missing.
    return { status: 'unavailable' };
  }
  if (signal.aborted) return { status: 'unavailable' };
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
  async exists(source) {
    // A sent photo cannot be edited; it can only be deleted or hidden.
    if (source.kind === 'conversation_photo')
      return Boolean(await reviewPhoto(source));
    const { openLocalAgentMemoryDatabase } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    const { rows } = await (
      await openLocalAgentMemoryDatabase()
    ).execute(
      'SELECT id FROM meal_entries WHERE id = ? AND deleted_at IS NULL',
      [source.id],
    );
    return rows.length > 0;
  },
  async validate(source) {
    // Propagate read failures so readRegistrySource reports unavailable and revalidateEvidence fails closed.
    return (await current(source)) !== undefined;
  },
  async reload(source) {
    const fact = await current(source);
    return fact === undefined
      ? undefined
      : conversationSourceItem(source, fact ?? undefined);
  },
};
