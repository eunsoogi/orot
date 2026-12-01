import { createConversationRetentionReadActions } from './conversationRetentionReadActions';
import { refreshConversationRetentionLease } from './refreshConversationRetentionLease';
import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import {
  conversationSessionTurns,
  type ConversationRetentionSlot as Slot,
} from './conversationSessionTurns';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import type { ToolLineage } from '../storage/conversationToolLineage';

type Storage = ReturnType<typeof createConversationArtifactStorage>;

/** Own durable session identities and invalidate turn leases across removal and undo. */
export function createConversationSessionRetention(input: {
  openStorage: () => Promise<Storage>;
  createId: () => string;
  now: () => string;
  retirePhoto?: (sourceId: string) => Promise<void>;
  reconcileStoredPhotos?: () => Promise<void>;
  captureToolSources?: (
    event: ConversationToolEvent,
    sessionId: string,
  ) => Promise<{
    event: ConversationToolEvent;
    dependencies: ToolLineage;
  }>;
  onToolEventStored?: (
    event: ConversationToolEvent,
    sessionId: string,
  ) => Promise<void>;
}) {
  const slots = new Map<number, Slot>();
  let lifecycle = 0;
  async function ensureSession(id: number, signal: AbortSignal) {
    let slot = slots.get(id);
    if (!slot) {
      slot = {
        id: input.createId(),
        version: 0,
        hidden: false,
        turns: new Set(),
      };
      slots.set(id, slot);
    }
    if (slot.hidden || signal.aborted)
      throw new Error('Conversation is unavailable.');
    const current = slot;
    const version = current.version;
    const assertLease = () => {
      if (
        slots.get(id) !== current ||
        current.hidden ||
        current.version !== version ||
        signal.aborted
      )
        throw new Error('Conversation is unavailable.');
    };
    const storage = await input.openStorage();
    assertLease();
    if (!current.ready) {
      current.ready = (async () => {
        const generation = await storage.currentGeneration();
        await storage.createSession(current.id, generation);
      })().catch(error => {
        current.ready = undefined;
        throw error;
      });
    }
    await current.ready;
    assertLease();
    if ((await storage.activeSessionVersion(current.id)) !== version)
      throw new Error('Conversation is unavailable.');
    assertLease();
    return { storage, current, version };
  }
  return {
    refreshExisting: refreshConversationRetentionLease(
      slots,
      input.openStorage,
      () => lifecycle,
    ),
    invalidate() {
      lifecycle += 1;
      for (const slot of slots.values())
        for (const turn of slot.turns) turn.discardRetry();
      slots.clear();
    },
    activeIdentity(id: number) {
      const slot = slots.get(id);
      return slot && !slot.hidden ? slot.id : null;
    },
    activeLease(id: number) {
      const slot = slots.get(id);
      return slot && !slot.hidden
        ? { id: slot.id, version: slot.version }
        : null;
    },
    ...createConversationRetentionReadActions(input.openStorage, slots),
    prepareRemoval(id: number) {
      const slot = slots.get(id);
      if (!slot) return;
      slot.hidden = true;
      for (const turn of slot.turns) turn.suspend();
    },
    async resumeIfActive(id: number) {
      const slot = slots.get(id);
      if (!slot) return null;
      const storage = await input.openStorage();
      if ((await storage.activeSessionVersion(slot.id)) !== slot.version)
        return null;
      slot.hidden = false;
      for (const turn of slot.turns) turn.resume();
      return slot.id;
    },
    async attachExisting(
      id: number,
      durableId: string,
      expectedVersion: number,
      isCurrent: () => boolean = () => true,
    ) {
      if (
        slots.has(id) ||
        !durableId ||
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion < 0 ||
        !isCurrent()
      )
        throw new Error('Conversation session state is invalid.');
      // A read started before a local-data clear must never attach its old result.
      const started = lifecycle;
      const storage = await input.openStorage();
      if (
        (await storage.activeSessionVersion(durableId)) !== expectedVersion ||
        !isCurrent() ||
        started !== lifecycle ||
        slots.has(id) ||
        [...slots.values()].some(slot => slot.id === durableId)
      )
        throw new Error('Conversation is unavailable.');
      slots.set(id, {
        id: durableId,
        version: expectedVersion,
        hidden: false,
        ready: Promise.resolve(),
        turns: new Set(),
      });
    },
    /** Drop an unpublished attachment without deleting its protected conversation. */
    discardUnpublished(id: number, durableId: string, version: number) {
      const slot = slots.get(id);
      if (
        slot?.id === durableId &&
        slot.version === version &&
        slot.turns.size === 0
      )
        slots.delete(id);
    },
    async beginSession(id: number, signal: AbortSignal) {
      const { current, version } = await ensureSession(id, signal);
      return { id: current.id, version };
    },
    async saveTaskCard(
      id: number,
      card: {
        id: string;
        createdAt: string;
        expectedRevision: number | null;
        task: import('../storage/conversationTaskCards').ConversationTaskCard;
        observedVoiceCaptions?: unknown;
        captionWriteCurrent?: () => boolean;
      },
      signal: AbortSignal,
      expectedVoiceLease?: { readonly id: string; readonly version: number },
    ) {
      const owned = (slot: Slot | undefined) =>
        !expectedVoiceLease ||
        (slot?.id === expectedVoiceLease.id &&
          slot.version === expectedVoiceLease.version);
      if (!owned(slots.get(id)))
        throw new Error('Voice conversation lease changed.');
      const { storage, current, version } = await ensureSession(id, signal);
      if (!owned(current)) throw new Error('Voice conversation lease changed.');
      if (card.task.kind === 'treatment' && card.expectedRevision === null) {
        // The treatment producer already committed this card with its artifact.
        const saved = (await storage.readTaskCards(current.id, version)).find(
          item => item.id === card.id,
        );
        if (signal.aborted) throw new Error('Conversation task was cancelled.');
        if (
          saved?.task.kind === 'treatment' &&
          saved.task.artifactId === card.task.artifactId &&
          (card.task.artifactRevision === undefined ||
            saved.task.artifactRevision === card.task.artifactRevision)
        )
          return saved;
      }
      return storage.writeTaskCard({
        ...card,
        sessionId: current.id,
        sessionVersion: version,
        signal,
      });
    },
    ...conversationSessionTurns({
      ...input,
      ensureSession,
      slot: id => slots.get(id),
    }),
    async hide(id: number) {
      const slot = slots.get(id);
      if (!slot) return null;
      slot.hidden = true;
      const storage = await input.openStorage();
      const version = await storage.hideSession(slot.id, slot.version);
      for (const turn of slot.turns) turn.discardRetry();
      return { id: slot.id, version };
    },
    async undo(
      id: number,
      handle: { id: string; version: number | null } | null,
    ) {
      if (!handle) return;
      const slot = slots.get(id);
      if (!slot || !slot.hidden || slot.id !== handle.id)
        throw new Error('Conversation is unavailable.');
      if (handle.version === null) {
        slots.delete(id);
        return;
      }
      const storage = await input.openStorage();
      slot.version = await storage.undoHiddenSession(slot.id, handle.version);
      slot.hidden = false;
    },
    async finalize(handle: { id: string; version: number | null } | null) {
      if (handle?.version == null) return;
      const storage = await input.openStorage();
      const sources = await storage.finalizeHiddenSession(
        handle.id,
        handle.version,
      );
      await Promise.allSettled([
        ...sources.map(source => input.retirePhoto?.(source)),
        input.reconcileStoredPhotos?.(),
      ]);
    },
  };
}
