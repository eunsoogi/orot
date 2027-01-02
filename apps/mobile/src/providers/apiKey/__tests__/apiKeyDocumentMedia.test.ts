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
  selectedFilePermissions,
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
      reportOutputMaximum: 23456,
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
  // Shallow copies must not inherit the WeakMap-bound document port.
  expect(apiDocumentPort({ ...claude })).toBeUndefined();

  const pdf = {
    mediaType: 'application/pdf',
    base64: 'JVBERi0xLjQK',
    byteCount: 9,
  } as const;
  const question = (content: string) => ({
    messages: [{ role: 'user' as const, content }],
  });
  await expect(
    port!.withDocument(pdf)!.generate(question('Summarize this PDF.')),
  ).resolves.toMatchObject({ ok: true, value: { text: 'PDF analyzed.' } });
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
  await expect(
    geminiPort!
      .withDocument({
        mediaType: 'text/plain',
        base64: 'aGVsbG8=',
        byteCount: 5,
        utf8Text: 'hello',
      })!
      .generate(question('Read this note.')),
  ).resolves.toMatchObject({ ok: true, value: { text: 'TXT analyzed.' } });
  const geminiBody = JSON.parse(sent[1]!.body ?? '{}');
  expect(geminiBody.contents[0].parts[0]).toEqual({
    inlineData: { mimeType: 'text/plain', data: 'aGVsbG8=' },
  });

  // The same provider without a bound document never carries one, and a
  // document outside the declared size or without its text binds to nothing.
  await claude.generate(question('No file.'));
  expect(sent[2]!.body).not.toContain('"document"');
  expect(
    port!.withDocument({
      ...pdf,
      byteCount: CONVERSATION_API_DOCUMENT_MAX_BYTES + 1,
    }),
  ).toBeNull();
  expect(port!.withDocument({ ...pdf, mediaType: 'text/plain' })).toBeNull();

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
      selectedFilePermissions.original.purpose,
      selectedFilePermissions.original.policyVersion,
    ),
  ).toBe(true);
  expect(isExactSelectedFilePermission(selectedFilePermissions.original)).toBe(
    true,
  );
  expect(isCatalogPermission(selectedFilePermissions.original)).toBe(true);
  expect(
    isCatalogDomainPermission(
      'conversation',
      'model',
      selectedFilePermissions.original,
      'anthropic-api',
    ),
  ).toBe(true);
  expect(
    isCatalogDomainPermission(
      'conversation',
      'model',
      selectedFilePermissions.original,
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
      selectedFilePermissions.original.purpose,
      selectedFilePermissions.original.policyVersion,
    ),
  ).toBe(false);

  const withoutFile = settingsPermissionsForFeature(
    'conversation',
    'anthropic-api',
    {
      directPhoto: true,
    },
  );
  const withFile = settingsPermissionsForFeature(
    'conversation',
    'anthropic-api',
    {
      directPhoto: true,
      selectedFile: 'original',
    },
  );
  expect(
    withoutFile.some(
      p => p.purpose === selectedFilePermissions.original.purpose,
    ),
  ).toBe(false);
  expect(
    withFile.some(p => p.purpose === selectedFilePermissions.original.purpose),
  ).toBe(true);
});
