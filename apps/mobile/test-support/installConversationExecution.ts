import { installNativeModule } from './installNativeModule';

/** The native execution bridge of a device whose protected data the test
 * controls. Returns the restore function. */
export const installConversationExecution = (
  protectedDataAvailable = async () => true,
  /** Other answers of the native module. */
  answers: object = {},
) =>
  installNativeModule('ConversationExecutionModule', {
    begin: async () => true,
    end() {},
    isActive: async () => true,
    protectedDataAvailable,
    addListener() {},
    removeListeners() {},
    ...answers,
  });
