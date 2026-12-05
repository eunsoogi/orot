import type { ConversationReport } from './conversationReportTemplate';

/** Display-only layout of one Daily Summary chat section, saved with the answer. */
export interface DailyReportSectionDisplay {
  readonly title: string;
  readonly list?: true;
  readonly evidenceCount?: number;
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
    const { title, list, evidenceCount, ...rest } = item as Record<
      string,
      unknown
    >;
    return (
      !Object.keys(rest).length &&
      typeof title === 'string' &&
      title.length > 0 &&
      (list === undefined || list === true) &&
      (evidenceCount === undefined ||
        (Number.isSafeInteger(evidenceCount) && Number(evidenceCount) > 0))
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

/** A restored turn keeps its entry intent, report target and saved layout. */
export function turnEntryFields<
  T extends Target & {
    readonly entryIntent?: 'possibilities';
    readonly dailyReportSections?: unknown;
  },
>(source: T) {
  return {
    ...(source.entryIntent ? { entryIntent: source.entryIntent } : {}),
    ...dailyReportFields(source),
  };
}

/** Copy saved display metadata onto the same section by position and heading. */
export function withDailyReportSectionDisplay<T extends ConversationReport>(
  report: T,
  display: readonly DailyReportSectionDisplay[] | undefined,
  showCounts: boolean,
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
        ...(showCounts && match.evidenceCount
          ? { evidenceCount: match.evidenceCount }
          : {}),
      };
    }),
  };
}
