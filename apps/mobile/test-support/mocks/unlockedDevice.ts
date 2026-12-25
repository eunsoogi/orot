import { installNativeModule } from '../installNativeModule';

/** An iPhone that says whether protected data can be read. Without this module
 * a test host gives no answer, and the app then counts the data as locked. */
export const protectedData = { available: true };

let restore: (() => void) | undefined;
beforeEach(() => {
  protectedData.available = true;
  restore = installNativeModule('ConversationExecutionModule', {
    addListener() {},
    removeListeners() {},
    protectedDataAvailable: async () => protectedData.available,
    encounterProtectedDataGeneration: async () =>
      protectedData.available ? '00000000-0000-4000-8000-000000000000' : null,
  });
});
afterEach(() => restore?.());
