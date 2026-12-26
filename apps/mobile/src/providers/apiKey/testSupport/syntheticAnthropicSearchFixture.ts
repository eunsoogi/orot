import { parsePublicWebQuery } from '../../../agent/execution/publicWebQuery';

export const query = String(parsePublicWebQuery({ topics: ['sleep'] })!.query);
export const citation = { url: 'https://example.org/source', title: 'Source' };
export const searchReply = {
  type: 'message',
  stop_reason: 'end_turn',
  usage: { server_tool_use: { web_search_requests: 1 } },
  content: [
    {
      type: 'web_search_tool_result',
      content: [{ type: 'web_search_result', ...citation }],
    },
    {
      type: 'text',
      text: 'answer',
      citations: [{ type: 'web_search_result_location', ...citation }],
    },
  ],
};
export const citedReply = { status: 200, json: searchReply };
