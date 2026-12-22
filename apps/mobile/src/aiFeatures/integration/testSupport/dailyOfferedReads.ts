import { appDataReads } from '../../../conversationTools/appDataReads';
import { conversationToolDeclarations } from '../../../conversationTools/conversationToolDeclarations';

/** The reads a Daily Summary can answer, in declaration order. What the
 * report's consent covers decides a call's result, never this list. */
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

/** Every tool a Daily Summary request offers: the shared list without the two
 * searches, which this consent does not cover. */
export const dailyOfferedTools: readonly string[] = Object.values(
  conversationToolDeclarations,
)
  .filter(tool => tool.group !== 'search')
  .map(tool => tool.id);
