import { SavedTemplateTextSurface } from '../layout/SavedTemplateTextSurface';
import { ConversationReportText } from '../ragConversation/ConversationReportText';
import type { ConversationReport } from '../ragConversation/conversationReportTemplate';
import {
  SavedDailyReportSources,
  type SavedDailySource,
} from './SavedDailyReportSources';

export interface SavedDailySources {
  readonly savedSources?: readonly SavedDailySource[];
  readonly timeZone?: string;
}

/** Saved narrative and dates only. The route owns its actions and any live source capability. */
export function SavedDailyReportBody({
  report,
  savedSources,
  timeZone,
  testID,
  paragraphTestIDPrefix,
}: SavedDailySources & {
  readonly report: ConversationReport;
  readonly testID?: string;
  readonly paragraphTestIDPrefix?: string;
}) {
  return (
    <SavedTemplateTextSurface>
      <ConversationReportText
        report={report}
        showTitle={false}
        appearance="dailyDetail"
        testID={testID}
        paragraphTestIDPrefix={paragraphTestIDPrefix}
      />
      <SavedDailyReportSources records={savedSources} timeZone={timeZone} />
    </SavedTemplateTextSurface>
  );
}
