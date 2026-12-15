/**
 * The one place for the reviewed period and photo budget that Visit Questions
 * and Disease Possibility (screen and Conversation routes) apply to earlier
 * Conversation photos. The values await a product decision; change them here.
 */

/** The reviewed period ends now and starts this many days before. */
export const CONVERSATION_REVIEW_DAYS = 90;

/** Images and characters of photo observations inside the #3804 budget. */
export const CONVERSATION_REVIEW_PHOTO_BUDGET = {
  images: 4,
  characters: 400,
} as const;

/** The reviewed period that ends at `now`, as UTC instants. */
export function conversationReviewPeriod(now: string) {
  const end = Date.parse(now);
  return {
    fromInclusive: new Date(
      end - CONVERSATION_REVIEW_DAYS * 86_400_000,
    ).toISOString(),
    toExclusive: new Date(end).toISOString(),
  };
}
