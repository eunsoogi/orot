import { createConversationToolBundle } from '../conversationToolBundle';

/** A synthetic selected model that calls tools, for tests of the tool list. */
export const toolCallingModel = Object.freeze({
  provider: { capabilities: { toolCalling: true } },
});

/** The Conversation tools of a turn whose selected model calls tools. */
export const toolCallingBundle = (
  input: Omit<Parameters<typeof createConversationToolBundle>[0], 'selected'>,
) => createConversationToolBundle({ ...input, selected: toolCallingModel });
