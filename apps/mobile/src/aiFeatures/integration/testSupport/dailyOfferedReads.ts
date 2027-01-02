import { appDataReads } from '../../../conversationTools/appDataReads';
import { changeDeclaration } from '../../../conversationTools/changeDeclaration';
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
 * searches, which this consent does not cover, and without the changes to
 * memories and records, which only a conversation makes. */
export const dailyOfferedTools: readonly string[] = Object.values(
  conversationToolDeclarations,
)
  .filter(tool => tool.group !== 'search' && tool.id !== changeDeclaration.name)
  .map(tool => tool.id);
