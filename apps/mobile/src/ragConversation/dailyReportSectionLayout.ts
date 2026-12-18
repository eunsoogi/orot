import type { ConversationReport } from './conversationReportTemplate';
import { t } from '../i18n';
import { evidenceSourceCount } from './evidenceSourceCount';

/** Upper bound on saved record IDs per section; beyond it none are kept. */
export const maxSourceRecordIds = 256;

/** Display-only layout of one Daily Summary chat section, saved with the answer. */
export interface DailyReportSectionDisplay {
  readonly title: string;
  readonly list?: true;
  readonly evidenceCount?: number;
  /** Protected app-owned paragraph, never copied into the stored answer. */
  readonly localParagraph?: string;
  /** The protected paragraph owns a section with no model-history body. */
  readonly localOnly?: true;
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
    const {
      title,
      list,
      evidenceCount,
      sourceRecordIds,
      localOnly,
      localParagraph,
      ...rest
    } = item as Record<string, unknown>;
    return (
      !Object.keys(rest).length &&
      typeof title === 'string' &&
      title.length > 0 &&
      (list === undefined || list === true) &&
      (localOnly === undefined ||
        (localOnly === true && typeof localParagraph === 'string')) &&
      (localParagraph === undefined ||
        (typeof localParagraph === 'string' &&
          localParagraph.trim().length > 0 &&
          localParagraph.length <= 500 &&
          !/[\r\n]/u.test(localParagraph) &&
          (title === t('dailyReport.focus.takeaway') ||
            title === t('dailyReport.focus.observation')))) &&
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

/** A restored artifact counts its stored citations, never the rebound tool
 * aliases (e1, e2) shown with it: one source under two aliases stays 1, and
 * the same source at two different locators is two pieces of evidence (2). */
export function restoredArtifactFields<
  T extends Target & {
    readonly entryIntent?: 'possibilities';
    readonly dailyReportSections?: unknown;
    readonly citations?: readonly unknown[];
  },
>(saved: T) {
  const count = evidenceSourceCount(saved.citations ?? []);
  return {
    ...turnEntryFields(saved),
    ...(count ? { savedCitationSourceCount: count } : {}),
  };
}

/** Align the canonical answer with its saved presentation receipt. Extra
 * local-only sections are never part of the transcript that a model sees. */
export function withDailyReportSectionDisplay<T extends ConversationReport>(
  report: T,
  display: readonly DailyReportSectionDisplay[] | undefined,
  showCount: (section: DailyReportSectionDisplay) => boolean,
): T {
  if (!display) return report;
  const local = report.title === t('dailyReport.title');
  let index = 0;
  const sections: ConversationReport['sections'][number][] = [];
  for (const match of display) {
    const metadata = {
      ...(match.list ? { list: true as const } : {}),
      ...(match.evidenceCount && showCount(match)
        ? { evidenceCount: match.evidenceCount }
        : {}),
    };
    if (match.localOnly) {
      if (local && match.localParagraph)
        sections.push({
          title: match.title,
          content: match.localParagraph,
          ...metadata,
        });
      continue;
    }
    const section = report.sections[index++];
    if (!section) continue;
    sections.push(
      match.title === section.title
        ? {
            ...section,
            ...(local && match.localParagraph
              ? { content: section.content + '\n\n' + match.localParagraph }
              : {}),
            ...metadata,
          }
        : section,
    );
  }
  return {
    ...report,
    sections: [...sections, ...report.sections.slice(index)],
  };
}
