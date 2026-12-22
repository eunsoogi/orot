import { appDataReads } from '../../../conversationTools/appDataReads';

/** The reads every Daily Summary request offers, in declaration order. What
 * the report's consent covers decides a call's result, never this list. */
export const dailyOfferedReads: readonly string[] = [
  appDataReads.health,
  appDataReads.personal,
  appDataReads.memory,
  appDataReads.documents,
  appDataReads.generated,
  appDataReads.conversation,
  appDataReads.research,
  appDataReads.personalSource,
  appDataReads.memorySource,
];
