/** Import for its effect: the person has allowed every read of a call. The
 * consent store is the only part of the call that this replaces. */
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (
    _settings: unknown,
    current: () => boolean,
  ) => ({
    authorize: async () => 'authorized',
    reviewRead: async (review: {
      request: unknown;
      current: () => boolean;
    }) => ({
      status: 'allowed',
      current: review.current,
      request: review.request,
    }),
    isAuthorizationCurrent: current,
  }),
}));
export {};
