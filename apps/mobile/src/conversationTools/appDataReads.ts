import { conversationToolIds } from './conversationToolDeclarations';

/** Core app-local read identities. A feature supplies its own bounded handler,
 * never a grant from another feature. Composer-only inputs and outbound search
 * are deliberately outside this catalog. */
export const appDataReads = Object.freeze({
  health: conversationToolIds.health,
  personal: conversationToolIds.records,
  memory: conversationToolIds.memory,
  documents: conversationToolIds.documents,
  generated: conversationToolIds.summaries,
  conversation: conversationToolIds.conversations,
  research: conversationToolIds.research,
  personalSource: conversationToolIds.recordSource,
  memorySource: conversationToolIds.memorySource,
});
