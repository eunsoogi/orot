import type { DailyReportOutput } from '@orot/domain';
import type { DailyReportLookup } from '../../../storage/dailyReportStorageTypes';
import { conversationDailyReportText } from '../conversationDailyReportText';
import { dailyReportMainClaims } from '../dailyReportFocus';

export function expectRestoredDailyReportLead(
  fresh: DailyReportOutput,
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
  expected: { lead: string; absent: string },
) {
  const [lead] = dailyReportMainClaims(fresh.supportedContext);
  expect(lead?.text).toContain(expected.lead);
  const restored = conversationDailyReportText(saved);
  expect(restored).toContain(lead!.text.trim());
  expect(restored).not.toContain(expected.absent);
}
