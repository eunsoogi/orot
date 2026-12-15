jest.mock(
  '../../../aiFeatures/integration/contextualConversationOpening',
  () => ({
    startContextualConversationOpening: () => ({
      done: Promise.resolve(),
      dispose: jest.fn(),
    }),
  }),
);
export {};
