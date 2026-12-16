// Tests configure their own native adapter after this module is registered.
jest.mock('../../src/ragConversation/conversationExecutionNative', () =>
  require('../conversationExecutionNativeMock').conversationExecutionNativeMock(),
);
export {};
