/**
 * Planning defaults for earlier Conversation photos in new analyses, one
 * named constant per feature. The image number bounds what leaves the device:
 * an image the model marks unrelated still counts and is never replaced.
 * Observation characters must fit the feature's own request budget; what does
 * not fit is reported as omitted for budget, never shortened silently.
 */

/** Daily Summary reads its own local day, so it has no reviewed period. */
export const DAILY_SUMMARY_PHOTO_BUDGET = {
  images: 6,
  characters: 480,
} as const;

/** Visit Questions review the 90 days that end when generation starts. */
export const VISIT_QUESTIONS_PHOTO_REVIEW_DAYS = 90;
export const VISIT_QUESTIONS_PHOTO_BUDGET = {
  images: 4,
  characters: 400,
} as const;

/** Disease Possibility reviews the 90 days that end when generation starts. */
export const DISEASE_POSSIBILITY_PHOTO_REVIEW_DAYS = 90;
export const DISEASE_POSSIBILITY_PHOTO_BUDGET = {
  images: 4,
  characters: 400,
} as const;

/** The `days` that end at `now` as UTC instants: start inclusive, end
 * exclusive, so a photo attached exactly at `now` is not used. */
export function photoReviewPeriod(days: number, now: string) {
  const end = Date.parse(now);
  return {
    fromInclusive: new Date(end - days * 86_400_000).toISOString(),
    toExclusive: new Date(end).toISOString(),
  };
}
