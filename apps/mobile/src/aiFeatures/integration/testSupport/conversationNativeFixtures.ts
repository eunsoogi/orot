import {
  installNativeModule,
  mockNativeModulePerTest,
} from '../../../../test-support/installNativeModule';

export function installPhotoOriginalBridge() {
  const ensure = jest.fn().mockResolvedValue(undefined);
  const restore = installNativeModule('MedicalDocumentImportModule', {
    ensureMedicalDocumentOriginal: ensure,
  });
  return { ensure, restore };
}

/** Simulate changing process ownership between two reads of durable state. */
export function mockProcessIdentity() {
  const replace = mockNativeModulePerTest('ConversationExecutionModule');
  return {
    set(identity: string) {
      replace({ processIdentity: async () => identity });
    },
    restore: replace.restore,
  };
}
