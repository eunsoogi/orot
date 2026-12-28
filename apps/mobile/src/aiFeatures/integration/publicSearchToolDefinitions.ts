import {
  conversationToolDescriptions,
  conversationToolIds,
} from '../../conversationTools/conversationToolDeclarations';
import { publicWebQuerySchema } from '../../agent/execution/publicWebQuery';

/** The same topic-only tools are declared to text Conversation and Live. */
export const publicSearchToolDefinitions = [
  {
    id: conversationToolIds.web,
    description: conversationToolDescriptions[conversationToolIds.web],
    inputSchema: publicWebQuerySchema,
  },
  {
    id: conversationToolIds.literature,
    description: conversationToolDescriptions[conversationToolIds.literature],
    inputSchema: publicWebQuerySchema,
  },
] as const;
