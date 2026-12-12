import { publicWebQuerySchema } from '../../agent/execution/publicWebQuery';

/** The same topic-only tools are declared to text Conversation and Live. */
export const publicSearchToolDefinitions = [
  {
    id: 'public-web-search',
    description:
      'Search the general public web beyond Europe PMC using app-owned public topics. Output is a cited model explanation, not original source passages.',
    inputSchema: publicWebQuerySchema,
  },
  {
    id: 'europe-pmc-publication-search',
    description:
      'Search original Europe PMC publications using app-owned public topics.',
    inputSchema: publicWebQuerySchema,
  },
] as const;
