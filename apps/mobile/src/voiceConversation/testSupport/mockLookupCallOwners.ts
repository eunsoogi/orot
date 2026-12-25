import type { reviewLiveRegisteredRead } from '../../voiceSettings/liveRegisteredReadConsent';

/** A call whose person agreed to the newest voice tools text. Settings, the
 * device lock and the native module are fake; startup, port, graph, lookups
 * and storage are the shipped ones. */
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (
    _settings: unknown,
    current: () => boolean,
  ) => ({
    authorize: async () => 'authorized',
    reviewRead: async ({
      current: owner,
      request,
    }: Parameters<typeof reviewLiveRegisteredRead>[1]) => ({
      status: 'allowed',
      current: owner,
      request,
    }),
    isAuthorizationCurrent: current,
  }),
}));
jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  loadLiveResponsesSettings: async () => {
    const { witness } = jest.requireActual<
      typeof import('./fakeLiveCommonNative')
    >('./fakeLiveCommonNative');
    const { widestLiveCommonPolicy } = jest.requireActual<
      typeof import('../../voiceSettings/liveResponsesSettingsIdentity')
    >('../../voiceSettings/liveResponsesSettingsIdentity');
    return {
      kind: 'active',
      credentialEpoch: witness.credentialEpoch,
      nativeGrant: witness,
      commonToolsPolicy: widestLiveCommonPolicy,
      current: () => true,
      subscribe: () => () => {},
    };
  },
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  }),
}));
export {};
