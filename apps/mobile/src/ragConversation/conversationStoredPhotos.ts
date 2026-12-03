import { NativeModules, Platform } from 'react-native';
import { captureDirectPhotoGroup } from '@orot/provider-openai';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { storedPhotoReplyID } from '../storage/conversationStoredPhotoLinks';
import {
  canUseMedicalDocumentGeneration,
  currentMedicalDocumentGeneration,
} from '../medicalDocuments/medicalDocumentLifecycle';

type Lease = Readonly<{ id: string; version: number }>;
type Current = () => boolean;
type Links = {
  ownsStoredPhotoReply(
    session: string,
    version: number,
    reply: string,
  ): Promise<boolean>;
  listStoredPhotoReplies(): Promise<string[]>;
};
type NativeFiles = {
  save(
    reply: string,
    session: string,
    version: number,
    images: readonly string[],
  ): Promise<unknown>;
  read(reply: string, session: string): Promise<unknown>;
  reconcile(replies: readonly string[]): Promise<unknown>;
};
export type StoreDirectPhoto = (
  lease: Lease,
  reply: string,
  images: readonly string[],
  current: Current,
) => Promise<boolean>;

function nativeFiles(): NativeFiles | undefined {
  const files = NativeModules.ConversationStoredPhotoModule;
  return Platform.OS === 'ios' && files?.save && files?.read && files?.reconcile
    ? files
    : undefined;
}

// Serialize a canonical inventory read with file publication in this runtime.
let pending: Promise<unknown> = Promise.resolve();
function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work);
  pending = result.catch(() => undefined);
  return result;
}

export function createConversationStoredPhotos(
  open: () => Promise<Links>,
  getFiles = nativeFiles,
) {
  const owned = async (
    storage: Links,
    lease: Lease,
    reply: string,
    current: Current,
  ) =>
    current() &&
    (await storage.ownsStoredPhotoReply(lease.id, lease.version, reply)) &&
    current();
  const store: StoreDirectPhoto = (lease, reply, input, mounted) =>
    serialize(async () => {
      const images = captureDirectPhotoGroup(input);
      const files = getFiles();
      const protection = createNativeProtectedDataWitness();
      if (!files || !images || !protection || !storedPhotoReplyID.test(reply))
        return false;
      const generation = currentMedicalDocumentGeneration();
      let retired = false;
      // The native save independently admits background only under the original short lease.
      const stop = protection.subscribeToLoss(() => {
        retired = true;
      }, false);
      const current = () =>
        !retired && mounted() && canUseMedicalDocumentGeneration(generation);
      try {
        const storage = await open();
        if (
          !current() ||
          !(await protection.confirmAvailable()) ||
          !(await owned(storage, lease, reply, current))
        )
          return false;
        if ((await files.save(reply, lease.id, lease.version, images)) !== true)
          return false;
        if (
          !(await protection.confirmAvailable()) ||
          !(await owned(storage, lease, reply, current))
        ) {
          // A lost route or a pending Undo must not erase a published bundle.
          await files.reconcile(await storage.listStoredPhotoReplies());
          return false;
        }
        return true;
      } finally {
        stop();
      }
    });
  const reconcileInventory = () =>
    serialize(async () => {
      const files = getFiles();
      if (!files) return true;
      const storage = await open();
      // Native returns no confirmation when protected data or foreground
      // authority disappears before reconciliation can finish.
      return (
        (await files.reconcile(await storage.listStoredPhotoReplies())) === true
      );
    });
  return {
    store,
    async read(lease: Lease, reply: string, current: Current) {
      const files = getFiles();
      if (!files || !storedPhotoReplyID.test(reply)) return;
      const storage = await open();
      if (!(await owned(storage, lease, reply, current))) return;
      const images = captureDirectPhotoGroup(await files.read(reply, lease.id));
      if (images && (await owned(storage, lease, reply, current)))
        return images;
    },
    async reconcile() {
      await reconcileInventory();
    },
    reconcileInventory,
  };
}

const stock = createConversationStoredPhotos(async () => {
  const [
    { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase },
    { createConversationArtifactStorage },
  ] = await Promise.all([
    import('../storage/secureDatabase'),
    import('../storage/conversationArtifactStorage'),
  ]);
  return createConversationArtifactStorage(
    await openLocalAgentMemoryDatabase(),
    isCurrentLocalAgentMemoryDatabase,
  );
});
export const readStoredConversationPhoto = stock.read;
export const reconcileStoredConversationPhotos = stock.reconcileInventory;
