import type {
  ApiHttpRequest,
  SelectedApiDocument,
} from './apiKeyProviderTypes';

/** Builds an Anthropic Messages API request carrying one verified PDF or UTF-8 TXT document. */
export function buildAnthropicDocumentRequest(
  url: string,
  headers: Readonly<Record<string, string>>,
  model: string,
  text: string,
  document: SelectedApiDocument,
): ApiHttpRequest {
  const source =
    document.mediaType === 'application/pdf'
      ? {
          type: 'base64',
          media_type: 'application/pdf',
          data: document.base64,
        }
      : {
          type: 'text',
          media_type: 'text/plain',
          data: document.utf8Text ?? '',
        };
  return {
    url,
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', source },
            ...(text ? [{ type: 'text', text }] : []),
          ],
        },
      ],
    }),
  };
}

/** Builds a Gemini generateContent request carrying one verified inline PDF or UTF-8 TXT document. */
export function buildGeminiDocumentRequest(
  url: string,
  headers: Readonly<Record<string, string>>,
  text: string,
  document: SelectedApiDocument,
): ApiHttpRequest {
  return {
    url,
    method: 'POST',
    headers,
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: document.mediaType,
                data: document.base64,
              },
            },
            ...(text ? [{ text }] : []),
          ],
        },
      ],
    }),
  };
}
