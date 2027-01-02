/** A turn that stops keeps no progress text, as a continued turn can. */
jest.mock('../../../ragConversation/conversationFailedPrompt', () => {
  const actual = jest.requireActual(
    '../../../ragConversation/conversationFailedPrompt',
  );
  return {
    ...actual,
    retainPartial: (...args: unknown[]) => {
      args[4] = '';
      return actual.retainPartial(...args);
    },
  };
});
export {};
