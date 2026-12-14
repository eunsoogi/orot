import { ConversationReportText } from '../ragConversation/ConversationReportText';
import { SavedTemplateTextSurface } from '../layout/SavedTemplateTextSurface';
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
  readingSurface = true,
}: SavedDailySources & {
  readonly report: ConversationReport;
  readonly testID?: string;
  readonly paragraphTestIDPrefix?: string;
  readonly readingSurface?: boolean;
}) {
  const body = (
    <>
      <ConversationReportText
        report={report}
        showTitle={false}
        appearance="dailyDetail"
        testID={testID}
        paragraphTestIDPrefix={paragraphTestIDPrefix}
      />
      <SavedDailyReportSources records={savedSources} timeZone={timeZone} />
    </>
  );
  return readingSurface ? (
    <SavedTemplateTextSurface>{body}</SavedTemplateTextSurface>
  ) : (
    body
  );
}
