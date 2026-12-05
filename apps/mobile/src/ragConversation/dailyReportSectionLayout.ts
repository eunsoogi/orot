import type { ConversationReport } from './conversationReportTemplate';
import { evidenceSourceCount } from './evidenceSourceCount';

/** Upper bound on saved record IDs per section; beyond it none are kept. */
export const maxSourceRecordIds = 256;

/** Display-only layout of one Daily Summary chat section, saved with the answer. */
export interface DailyReportSectionDisplay {
  readonly title: string;
  readonly list?: true;
  readonly evidenceCount?: number;
  /** Stored record IDs behind evidenceCount, so a deletion notice hides only
   * the sections it touches. Absent when too many to keep. */
  readonly sourceRecordIds?: readonly string[];
}

type Target = { readonly dailyReport?: unknown };

/** Accept only the saved shape; anything else is dropped, never repaired. */
export function parseDailyReportSections(
  value: unknown,
): readonly DailyReportSectionDisplay[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 64)
    return undefined;
  const valid = value.every(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const { title, list, evidenceCount, sourceRecordIds, ...rest } =
      item as Record<string, unknown>;
    return (
      !Object.keys(rest).length &&
      typeof title === 'string' &&
      title.length > 0 &&
      (list === undefined || list === true) &&
      (evidenceCount === undefined ||
        (Number.isSafeInteger(evidenceCount) && Number(evidenceCount) > 0)) &&
      (sourceRecordIds === undefined ||
        (Array.isArray(sourceRecordIds) &&
          sourceRecordIds.length <= maxSourceRecordIds &&
          sourceRecordIds.every(id => typeof id === 'string' && id.length)))
    );
  });
  return valid ? (value as DailyReportSectionDisplay[]) : undefined;
}

/** Carry the report target and its saved section layout together. */
export function dailyReportFields<
  T extends Target & { readonly dailyReportSections?: unknown },
>(source: T) {
  const sections = source.dailyReport
    ? parseDailyReportSections(source.dailyReportSections)
    : undefined;
  return {
    ...(source.dailyReport
      ? { dailyReport: source.dailyReport as NonNullable<T['dailyReport']> }
      : {}),
    ...(sections ? { dailyReportSections: sections } : {}),
  };
}

/** A restored turn keeps its entry intent, report target, saved layout and
 * the distinct stored source count fixed from the saved citations. */
export function turnEntryFields<
  T extends Target & {
    readonly entryIntent?: 'possibilities';
    readonly dailyReportSections?: unknown;
    readonly savedCitationSourceCount?: number;
  },
>(source: T) {
  return {
    ...(source.entryIntent ? { entryIntent: source.entryIntent } : {}),
    ...dailyReportFields(source),
    ...(source.savedCitationSourceCount
      ? { savedCitationSourceCount: source.savedCitationSourceCount }
      : {}),
  };
}

/** A restored artifact counts its stored citations, never the rebound tool
 * aliases (e1, e2) shown with it: one source under two aliases stays 1, and
 * the same source at two different locators is two pieces of evidence (2). */
export function restoredArtifactFields<
  T extends Parameters<typeof turnEntryFields>[0] & {
    readonly citations: readonly unknown[];
  },
>(saved: T) {
  const count = evidenceSourceCount(saved.citations);
  return turnEntryFields({
    ...saved,
    ...(count ? { savedCitationSourceCount: count } : {}),
  });
}

/** Copy saved display metadata onto the same section by position and heading. */
export function withDailyReportSectionDisplay<T extends ConversationReport>(
  report: T,
  display: readonly DailyReportSectionDisplay[] | undefined,
  showCount: (section: DailyReportSectionDisplay) => boolean,
): T {
  if (!display) return report;
  return {
    ...report,
    sections: report.sections.map((section, index) => {
      const match = display[index];
      if (!match || match.title !== section.title) return section;
      return {
        ...section,
        ...(match.list ? { list: true } : {}),
        ...(match.evidenceCount && showCount(match)
          ? { evidenceCount: match.evidenceCount }
          : {}),
      };
    }),
  };
}
