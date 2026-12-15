import type { DailyReportSourceRecord } from '@orot/domain';
import type {
  PhotoObservation,
  PhotoPresentation,
} from '../../healthEvidence/conversationImageObservations';
import type { prepareMealRecordReader } from '../../healthEvidence/mealRecordEvidence';
import {
  conversationPhotoModelText,
  mealRecordModelText,
} from '../../healthEvidence/conversationEvidenceText';
import { fingerprint } from './evidenceUtils';
import { t } from '../../i18n';

type Reference = { source: string; recordId: string };
type MealEvidence = NonNullable<
  Awaited<
    ReturnType<NonNullable<Awaited<ReturnType<typeof prepareMealRecordReader>>>>
  >
>;
export type DailyReportSupplementFact = Readonly<{
  text: string;
  modelText: string;
  sourceReferences: Reference[];
}>;

/** Ephemeral new-report evidence. Conversation images and meals are bound to
 * their own stores, so a saved report keeps them as saved without a reread.
 * Notices are app-written lines; they are saved but never sent to a model. */
export type DailyReportSupplement = Readonly<{
  records: readonly DailyReportSourceRecord[];
  facts: readonly DailyReportSupplementFact[];
  notices: readonly { text: string; sourceReferences: Reference[] }[];
  includesMeals: boolean;
  current: () => boolean;
  /** Recheck used photos and meal access right before the report is saved.
   * A failure retires `current`, so the report is not kept. */
  reprove: () => Promise<boolean>;
}>;

/** Source names that are not local database rows of the report lineage. */
export const dailyReportSupplementSources: ReadonlySet<string> = new Set([
  'conversation_image',
  'meal',
  'daily_notice',
]);

type Day = Readonly<{
  interval: { fromInclusive: string; toExclusive: string };
  generationCutoff: string;
}>;

/** Build model facts from bounded visual observations and recorded meal text.
 * Each used photo is labelled as a Conversation photo with its attachment
 * date, which is never an exam date. Meals carry time, slot and menu names
 * only: empty nutrition values are neither estimated nor stated. */
export function dailyReportSupplement(input: {
  observations: readonly PhotoObservation[];
  presentation: PhotoPresentation;
  meals?: MealEvidence;
  day: Day;
  current: () => boolean;
  reprove: () => Promise<boolean>;
}): DailyReportSupplement | undefined {
  const { observations, presentation, meals, day } = input;
  const records: DailyReportSourceRecord[] = [];
  const facts: DailyReportSupplementFact[] = [];
  for (const observation of observations) {
    const source = presentation.sources.find(s => s.id === observation.id);
    if (!source) continue;
    const ref = {
      source: 'conversation_image',
      recordId: `${source.replyId}#${source.position}`,
    };
    records.push({
      ...ref,
      revision: 'sent-jpeg-v1',
      occurrence: { startInclusive: source.submittedAt },
      ingestedAt: source.submittedAt,
    });
    facts.push({
      text: `${source.label}: ${observation.visualObservation}`,
      modelText: conversationPhotoModelText(
        source.label,
        observation.visualObservation,
      ),
      sourceReferences: [ref],
    });
  }
  const mealFacts = meals?.modelFacts ?? [];
  mealFacts.forEach((meal, index) => {
    const source = meals?.sources[index];
    if (!source) return;
    const ref = { source: 'meal', recordId: source.id };
    const names = meal.menuNames.join(', ');
    records.push({
      ...ref,
      revision: fingerprint({ ...meal, occurredAt: source.occurredAt }),
      occurrence: { startInclusive: source.occurredAt },
      ingestedAt: source.occurredAt,
    });
    facts.push({
      text: `${source.label}: ${names}`,
      modelText: mealRecordModelText(meal),
      sourceReferences: [ref],
    });
  });
  // Meals beyond the day's limit are reported, never dropped silently.
  const overLimit = meals?.omittedCount
    ? t('evidenceSource.mealLimit', { count: meals.omittedCount })
    : undefined;
  const notices = [presentation.omission, meals?.exclusion, overLimit].flatMap(
    text => {
      if (!text) return [];
      const ref = {
        source: 'daily_notice',
        recordId: `notice-${fingerprint(text)}`,
      };
      records.push({
        ...ref,
        revision: 'app-notice-v1',
        occurrence: {
          startInclusive: day.interval.fromInclusive,
          endExclusive: day.interval.toExclusive,
        },
        ingestedAt: day.generationCutoff,
      });
      return [{ text, sourceReferences: [ref] }];
    },
  );
  if (!records.length) return undefined;
  return {
    records,
    facts,
    notices,
    includesMeals: facts.some(f => f.sourceReferences[0]?.source === 'meal'),
    current: input.current,
    reprove: input.reprove,
  };
}

/** One revision binds local rows, the Calendar binding and this evidence. */
export function dailyReportRevision(
  local: string,
  external: { binding: unknown } | undefined,
  supplement: DailyReportSupplement | undefined,
) {
  if (!external && !supplement) return local;
  return fingerprint({
    local,
    ...(external ? { systemCalendar: external.binding } : {}),
    ...(supplement
      ? {
          supplement: supplement.records.map(r => [
            r.source,
            r.recordId,
            r.revision,
          ]),
        }
      : {}),
  });
}

/** Append saved prose for used photos and meals, then the app-only notices. */
export function withDailyReportSupplement<
  T extends { text: string; sourceReferences: Reference[] },
>(claims: T[], supplement: DailyReportSupplement | undefined) {
  if (!supplement) return claims;
  return [
    ...claims,
    ...supplement.facts.map(({ text, sourceReferences }) => ({
      text,
      sourceReferences,
      section: 'history' as const,
    })),
    ...supplement.notices.map(({ text, sourceReferences }) => ({
      text,
      sourceReferences,
      section: 'limits' as const,
    })),
  ] as T[];
}

// A used photo can change without a notice while the save commits, as a
// direct database write does. Prove it again after the commit and fence a
// run whose photo or meal set no longer holds, so it is never shown.
export async function afterSave(
  input: Readonly<{
    conversationSupplement?: DailyReportSupplement;
    storage: Readonly<{ invalidate?: (runId: string) => Promise<unknown> }>;
  }>,
  runId: string,
  saved: Readonly<{ publicationCurrent: () => boolean }>,
): Promise<'source_unconfirmed_after_dispatch' | 'cancelled' | undefined> {
  if (
    input.conversationSupplement &&
    !(await input.conversationSupplement.reprove())
  ) {
    await input.storage.invalidate?.(runId);
    return 'source_unconfirmed_after_dispatch';
  }
  return saved.publicationCurrent() ? undefined : 'cancelled';
}
