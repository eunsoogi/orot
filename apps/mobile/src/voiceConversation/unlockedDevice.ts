import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';

const available = async () => {
  try {
    return (
      (await conversationExecutionNative()?.protectedDataAvailable()) === true
    );
  } catch {
    return false;
  }
};

/** Whether the store can be written now. */
export const deviceUnlocked = available;

/** Resolves once the device lets the app write its protected data again. */
export async function unlockedDevice() {
  if (await available()) return;
  const native = conversationExecutionNative();
  if (!native) throw new Error('The device tells nothing about its lock.');
  await new Promise<void>(resolve => {
    const check = async () => {
      if (!(await available())) return;
      stop();
      resolve();
    };
    const stop = native.subscribe(event => {
      if (event.kind !== 'protectedData' || event.available) check();
    });
    // The unlock can fall between the first look and the subscription.
    check();
  });
}
