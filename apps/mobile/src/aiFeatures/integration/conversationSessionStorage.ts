import type { AiFeatureLocalData } from './localData';

/** Recover interrupted work once before this app owner can dispatch a new request. */
export function createConversationSessionStorage(
  loadLocalData: () => Promise<AiFeatureLocalData>,
) {
  type Storage = Awaited<
    ReturnType<
      NonNullable<AiFeatureLocalData['openConversationArtifactStorage']>
    >
  >;
  const recovery = new WeakMap<Storage, Promise<void>>();
  return async () => {
    const data = await loadLocalData();
    if (!data.openConversationArtifactStorage)
      throw new Error('Conversation storage is unavailable.');
    const storage = await data.openConversationArtifactStorage();
    let recovered = recovery.get(storage);
    if (!recovered) {
      recovered = (async () => {
        await storage.finalizeHiddenSessions();
        await storage.recoverInterruptedToolEvents();
        await storage.interruptRecoveredRequests();
      })().catch(error => {
        recovery.delete(storage);
        throw error;
      });
      recovery.set(storage, recovered);
    }
    await recovered;
    return storage;
  };
}
