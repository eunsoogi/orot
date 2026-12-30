import {
  providerSuccess,
  providerFailure,
  carryTerminalGenerationLimit,
  type PublicWebSearchResponse,
  type ProviderResult,
} from '@orot/model-runtime';
import {
  distinctPublicWebSources,
  isPublicWebUrl,
  type PublicWebSource,
} from '../../externalMedicalEvidence/publicWebSources';
import { contextRefusalError } from './apiKeyHttp';
import { isRecord, malformed } from './wireJson';

// Server tools can fail inside a successful HTTP envelope. Only preserve cited
// answer links, never the search result payloads or encrypted continuation data.
export function parseCitedSearch(
  json: unknown,
): ProviderResult<PublicWebSearchResponse> {
  if (isRecord(json) && json.type === 'message') {
    if (json.stop_reason === 'model_context_window_exceeded')
      return providerFailure(
        carryTerminalGenerationLimit(contextRefusalError(), 'context_window'),
      );
    if (json.stop_reason === 'max_tokens')
      return providerFailure(
        carryTerminalGenerationLimit(
          {
            code: 'output_length_limit' as const,
            retryable: false,
            message: 'The selected model ended its output early.',
          },
          'generation_length',
        ),
      );
  }
  const invalid = () =>
    malformed('The search did not return usable citations.');
  if (
    !isRecord(json) ||
    json.type !== 'message' ||
    json.stop_reason !== 'end_turn' ||
    !Array.isArray(json.content) ||
    !isRecord(json.usage) ||
    !isRecord(json.usage.server_tool_use) ||
    json.usage.server_tool_use.web_search_requests !== 1
  )
    return invalid();
  const links: PublicWebSource[] = [];
  const text: string[] = [];
  let searched = false;
  for (const block of json.content) {
    if (!isRecord(block)) return invalid();
    if (block.type === 'web_search_tool_result') {
      if (!Array.isArray(block.content)) return invalid();
      searched = true;
    }
    if (!searched || block.type !== 'text') continue;
    if (typeof block.text !== 'string') return invalid();
    text.push(block.text);
    if (block.citations === undefined) continue;
    if (!Array.isArray(block.citations)) return invalid();
    for (const citation of block.citations) {
      if (
        !isRecord(citation) ||
        citation.type !== 'web_search_result_location' ||
        typeof citation.url !== 'string' ||
        !isPublicWebUrl(citation.url) ||
        typeof citation.title !== 'string' ||
        !citation.title.trim() ||
        citation.title.length > 256
      )
        return invalid();
      links.push({ url: citation.url, title: citation.title });
    }
  }
  const answer = text.join('').trim();
  if (!answer || !links.length) return invalid();
  return providerSuccess({
    text: answer,
    callCount: 1,
    citations: distinctPublicWebSources(links),
  });
}
