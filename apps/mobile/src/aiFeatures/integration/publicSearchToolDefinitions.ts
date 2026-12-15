import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { publicWebQuerySchema } from '../../agent/execution/publicWebQuery';

/** The same topic-only tools are declared to text Conversation and Live. */
export const publicSearchToolDefinitions = [
  {
    id: conversationToolIds.web,
    description:
      'Search the general public web beyond Europe PMC using app-owned public topics. Output is a cited model explanation, not original source passages.',
    inputSchema: publicWebQuerySchema,
  },
  {
    id: conversationToolIds.literature,
    description:
      'Search original Europe PMC publications using app-owned public topics.',
    inputSchema: publicWebQuerySchema,
  },
] as const;
