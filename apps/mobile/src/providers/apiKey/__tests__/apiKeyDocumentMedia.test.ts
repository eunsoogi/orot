import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
} from '@orot/provider-openai';
import {
  directPhotoPermission,
  isDirectPhotoConsentScope,
} from '../../../agent/execution/directPhotoConsentScope';
import {
  isExactSelectedFilePermission,
  isSelectedFileConsentScope,
  selectedFilePermission,
} from '../../../agent/execution/selectedFileConsentScope';
import {
  isCatalogDomainPermission,
  isCatalogPermission,
  settingsPermissionsForFeature,
} from '../../../agent/execution/settingsConsentCatalog';
import { directFilePort } from '../../directFilePort';
import {
  CONVERSATION_API_DOCUMENT_MAX_BYTES,
  apiDocumentPort,
} from '../apiKeyDocumentMedia';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiHttpRequest } from '../apiKeyProviderTypes';

test('binds typed PDF and UTF-8 document transport for Claude and Gemini API providers only', async () => {
  const sent: ApiHttpRequest[] = [];
  const claudeDescriptor = apiKeyProviderDescriptor('anthropic-api')!;
  const claude = createApiKeyLanguageModelProvider({
    descriptor: claudeDescriptor,
    modelId: 'claude-sonnet-4-6',
    catalogModel: {
      id: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      directPhoto: true,
    },
    modelDisplayName: 'Claude Sonnet',
    requestKey: async () => 'sk-ant-synthetic',
    transport: async req => {
      sent.push(req);
      return {
        status: 200,
        json: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'PDF analyzed.' }],
          stop_reason: 'end_turn',
        },
      };
    },
  });
  const port = directFilePort(claude);
  expect(port).toBeDefined();
  expect(port?.maximumBytes).toBe(CONVERSATION_API_DOCUMENT_MAX_BYTES);
  // Shallow copies must not inherit the WeakMap-bound document port.
  expect(apiDocumentPort({ ...claude })).toBeUndefined();

  const answer = await port!.send({
    document: {
      mediaType: 'application/pdf',
      base64: 'JVBERi0xLjQK',
      byteCount: 9,
    },
    text: 'Summarize this PDF.',
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
  expect(answer).toBe('PDF analyzed.');
  const claudeBody = JSON.parse(sent[0]!.body ?? '{}');
  expect(claudeBody.messages[0].content[0]).toEqual({
    type: 'document',
    source: {
      type: 'base64',
      media_type: 'application/pdf',
      data: 'JVBERi0xLjQK',
    },
  });

  const geminiDescriptor = apiKeyProviderDescriptor('gemini-api')!;
  const gemini = createApiKeyLanguageModelProvider({
    descriptor: geminiDescriptor,
    modelId: 'gemini-2.5-flash',
    catalogModel: {
      id: 'gemini-2.5-flash',
      displayName: 'Gemini Flash',
      directPhoto: true,
    },
    modelDisplayName: 'Gemini Flash',
    requestKey: async () => 'gemini-synthetic-key',
    transport: async req => {
      sent.push(req);
      return {
        status: 200,
        json: {
          candidates: [
            {
              content: { parts: [{ text: 'TXT analyzed.' }] },
              finishReason: 'STOP',
            },
          ],
        },
      };
    },
  });
  const geminiPort = directFilePort(gemini);
  const geminiAnswer = await geminiPort!.send({
    document: {
      mediaType: 'text/plain',
      base64: 'aGVsbG8=',
      byteCount: 5,
      utf8Text: 'hello',
    },
    text: 'Read this note.',
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
  expect(geminiAnswer).toBe('TXT analyzed.');
  const geminiBody = JSON.parse(sent[1]!.body ?? '{}');
  expect(geminiBody.contents[0].parts[0]).toEqual({
    inlineData: { mimeType: 'text/plain', data: 'aGVsbG8=' },
  });

  // Unsupported providers expose no document port.
  const planProvider = createChatGPTPlanProvider({
    bridge: {} as ChatGPTPlanNativeBridge,
    issuedClientID: 'synthetic',
    model: { slug: 'gpt-6.2-sol', displayName: 'Sol' },
  });
  expect(directFilePort(planProvider)).toBeUndefined();
  expect(APPLE_PROVIDER_CAPABILITIES.inputTypes).toEqual(['text']);
});

test('Settings selected-file consent is catalog-registered and separate from photo consent', () => {
  expect(
    isSelectedFileConsentScope(
      selectedFilePermission.purpose,
      selectedFilePermission.policyVersion,
    ),
  ).toBe(true);
  expect(isExactSelectedFilePermission(selectedFilePermission)).toBe(true);
  expect(isCatalogPermission(selectedFilePermission)).toBe(true);
  expect(
    isCatalogDomainPermission(
      'conversation',
      'model',
      selectedFilePermission,
      'anthropic-api',
    ),
  ).toBe(true);
  expect(
    isCatalogDomainPermission(
      'conversation',
      'model',
      selectedFilePermission,
      'apple-foundation-models',
    ),
  ).toBe(false);

  // Photo consent must never match selected-file consent scope.
  expect(
    isSelectedFileConsentScope(
      directPhotoPermission.purpose,
      directPhotoPermission.policyVersion,
    ),
  ).toBe(false);
  expect(
    isDirectPhotoConsentScope(
      selectedFilePermission.purpose,
      selectedFilePermission.policyVersion,
    ),
  ).toBe(false);

  const withoutFile = settingsPermissionsForFeature(
    'conversation',
    'anthropic-api',
    {
      directPhoto: true,
      selectedFile: false,
    },
  );
  const withFile = settingsPermissionsForFeature(
    'conversation',
    'anthropic-api',
    {
      directPhoto: true,
      selectedFile: true,
    },
  );
  expect(
    withoutFile.some(p => p.purpose === selectedFilePermission.purpose),
  ).toBe(false);
  expect(withFile.some(p => p.purpose === selectedFilePermission.purpose)).toBe(
    true,
  );
});
