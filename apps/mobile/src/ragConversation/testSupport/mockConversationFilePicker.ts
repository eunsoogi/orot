jest.mock('../conversationFileNativeModule', () => ({
  hasConversationFilePicker: jest.fn(() => true),
  pickConversationFile: jest.fn(),
  removeConversationFile: jest.fn(async () => {}),
  invalidateConversationFileDraft: jest.fn(async () => {}),
  consumeVerifiedLocalFileText: jest.fn(),
  consumeVerifiedConversationFile: jest.fn(async () => null),
  conversationFileErrorCode: jest.fn(() => 'UNAVAILABLE'),
}));
export {};
