import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
} from '@orot/provider-openai';
import {
  evaluateConversationFileTransfer,
  resolveSupportedConversationFileFormat,
  shouldBlockTextOnlySendForFileDraft,
} from '../conversationFileTransferPolicy';

const validBaseInput = {
  fileExtension: 'PDF',
  mediaType: 'application/pdf',
  byteCount: 256,
  maximumBytes: 1024,
  capabilities: { inputTypes: ['text'] as const },
  recipientDocumentSupported: true,
  selectedFileConsentGranted: true,
  originalVerified: true,
};

test('accepts only PDF and UTF-8 TXT extension/media-type pairs without silent conversion', () => {
  expect(
    resolveSupportedConversationFileFormat('PDF', 'application/pdf'),
  ).toEqual({
    extension: 'pdf',
    mediaType: 'application/pdf',
  });
  expect(resolveSupportedConversationFileFormat('txt', 'text/plain')).toEqual({
    extension: 'txt',
    mediaType: 'text/plain',
  });
  expect(
    resolveSupportedConversationFileFormat('pdf', 'text/plain'),
  ).toBeNull();
  expect(resolveSupportedConversationFileFormat('rtf', 'text/rtf')).toBeNull();
  expect(
    resolveSupportedConversationFileFormat('sh', 'application/x-sh'),
  ).toBeNull();
});

test('reports unsupported model for current Apple and ChatGPT Plan providers', () => {
  const planProvider = createChatGPTPlanProvider({
    bridge: {} as ChatGPTPlanNativeBridge,
    issuedClientID: 'synthetic',
    model: { slug: 'synthetic', displayName: 'Synthetic' },
  });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      capabilities: APPLE_PROVIDER_CAPABILITIES,
      recipientDocumentSupported: false,
    }),
  ).toEqual({ allowed: false, reason: 'unsupported_model' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      capabilities: planProvider.capabilities,
      recipientDocumentSupported: false,
    }),
  ).toEqual({ allowed: false, reason: 'unsupported_model' });

  // Image capability alone does not grant document transfer.
  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      capabilities: { inputTypes: ['text', 'image'] },
      recipientDocumentSupported: false,
    }),
  ).toEqual({ allowed: false, reason: 'unsupported_model' });
});

test('enforces size budget, explicit file consent, and verified original bytes before transfer', () => {
  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      fileExtension: 'docx',
      mediaType: 'application/octet-stream',
    }),
  ).toEqual({ allowed: false, reason: 'unsupported_format' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      maximumBytes: null,
    }),
  ).toEqual({ allowed: false, reason: 'missing_size_limit' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      maximumBytes: 0,
    }),
  ).toEqual({ allowed: false, reason: 'missing_size_limit' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      byteCount: 1025,
    }),
  ).toEqual({ allowed: false, reason: 'size_exceeded' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      byteCount: 0,
    }),
  ).toEqual({ allowed: false, reason: 'size_exceeded' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      selectedFileConsentGranted: false,
    }),
  ).toEqual({ allowed: false, reason: 'missing_file_consent' });

  expect(
    evaluateConversationFileTransfer({
      ...validBaseInput,
      originalVerified: false,
    }),
  ).toEqual({ allowed: false, reason: 'original_unverified' });

  expect(evaluateConversationFileTransfer(validBaseInput)).toEqual({
    allowed: true,
    format: { extension: 'pdf', mediaType: 'application/pdf' },
  });
});

test('blocks text-only send while a file selection is pending or staged', () => {
  expect(
    shouldBlockTextOnlySendForFileDraft({ pending: false, staged: false }),
  ).toBe(false);
  expect(
    shouldBlockTextOnlySendForFileDraft({ pending: true, staged: false }),
  ).toBe(true);
  expect(
    shouldBlockTextOnlySendForFileDraft({ pending: false, staged: true }),
  ).toBe(true);
});
