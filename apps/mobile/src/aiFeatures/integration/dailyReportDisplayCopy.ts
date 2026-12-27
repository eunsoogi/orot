import type { DailyReportIdentity } from '@orot/domain';
import { t } from '../../i18n';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';
import {
  dailyReportOverviewTakeaway,
  dailyReportPresentation,
} from './conversationDailyReportText';
import type { DailyReportLookup } from '../../storage/dailyReportStorageTypes';
import { todayIdentity } from './dailyReportTodayIdentity';

/** Only a mounted day selector can support guidance to select today. */
export function dailyReportStaleCopy(hasTodaySelector: boolean) {
  return hasTodaySelector ? 'dailyReport.stale' : 'dailyReport.staleShort';
}

export function dailyReportMissingOldCopy(hasTodaySelector: boolean) {
  return hasTodaySelector
    ? 'dailyReport.missingOld'
    : 'dailyReport.missingOldShort';
}

/** A saved day uses the existing local day/zone identity, not its generation
 * timestamp or the words of the saved answer. Unknown identity stays original. */
export function dailyReportDisplayTakeaway(identity?: DailyReportIdentity) {
  const today = identity && todayIdentity();
  return t(
    today && identity?.key !== today.key
      ? 'dailyReport.focus.pastTakeaway'
      : 'dailyReport.focus.takeaway',
  );
}

/** The canonical report and its stored section receipt keep their own headings.
 * Apply the day-relative label only after parsing and receipt alignment. */
export function withDailyReportDisplayHeading(
  report: ConversationReport,
  takeaway: string | undefined,
): ConversationReport {
  const original = t('dailyReport.focus.takeaway');
  if (
    !takeaway ||
    takeaway === original ||
    report.title !== t('dailyReport.title')
  )
    return report;
  return {
    ...report,
    sections: report.sections.map(section =>
      section.title === original ? { ...section, title: takeaway } : section,
    ),
  };
}

type Saved = Extract<DailyReportLookup, { status: 'saved' }>;

/** Overview's detail has no cutoff introduction. Keep its already canonical
 * takeaway selection, and project only the shown heading afterward. */
export function dailyReportOverviewDisplay(saved?: Saved) {
  const takeawayHeading = dailyReportDisplayTakeaway(saved?.context.identity);
  const canonical = saved && dailyReportPresentation(saved);
  return {
    takeawayHeading,
    takeaway:
      saved && canonical && dailyReportOverviewTakeaway(saved, canonical),
    report: canonical && {
      ...withDailyReportDisplayHeading(canonical, takeawayHeading),
      introduction: undefined,
    },
  };
}
