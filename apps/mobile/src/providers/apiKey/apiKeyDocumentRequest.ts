import type { SelectedApiDocument } from './apiKeyProviderTypes';

/** One verified PDF or UTF-8 TXT original as an inline Anthropic content block. */
export function anthropicDocumentBlock(document: SelectedApiDocument) {
  return {
    type: 'document',
    source:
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
          },
  };
}

/** One verified PDF or UTF-8 TXT original as an inline Gemini content part. */
export function geminiDocumentPart(document: SelectedApiDocument) {
  return {
    inlineData: { mimeType: document.mediaType, data: document.base64 },
  };
}
