import { readMealPeriod } from '@orot/storage';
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
      const [reply, position] = source.id.split('#');
      const review = await openConversationPhotoReview(
        { ...window, timeZone: 'UTC' },
        () => true,
      );
      const index = Number(position);
      const held = review?.groups.some(
        group =>
          group.direct?.reply === reply &&
          Number.isInteger(index) &&
          index >= 1 &&
          index <= (group.photoCount ?? 3),
      );
      return held && review?.owned() ? null : undefined;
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

/** Open a cited Conversation photo or meal for display. No image is read:
 * a photo shows its saved label and kept description once its submission is
 * still visible and owned; a meal shows its current time, slot and menus. A
 * deleted, hidden or changed source reads as missing. */
export async function readConversationEvidenceSource(
  source: VisitQuestionConversationSource,
  signal: AbortSignal,
): Promise<
  import('../../aiFeatures/integration/evidenceSourceDocument').EvidenceSourceReadResult
> {
  const fact = await current(source);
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
