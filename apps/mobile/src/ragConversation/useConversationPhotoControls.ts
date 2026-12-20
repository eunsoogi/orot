import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ConversationSessions } from './conversationSessionTypes';

const noSubscription = () => () => {};
const noRecoveryOwner = () => undefined;

/** The session owner keeps selection alive when this particular screen unmounts. */
export function useConversationPhotoControls(
  store: ConversationSessions,
  id: number,
  isEntryCurrent?: () => boolean,
) {
  const drafts = store.photoDrafts;
  const photo = useSyncExternalStore(drafts.subscribe, () => drafts.get(id));
  const pickerDisabled = useSyncExternalStore(
    drafts.subscribe,
    drafts.isPicking,
  );
  const draftRecovery = useSyncExternalStore(
    drafts.subscribe,
    drafts.cleanupOwner,
  );
  const retirement = store.photoRetirement;
  const retirementRecovery = useSyncExternalStore(
    retirement?.subscribe ?? noSubscription,
    retirement?.recoveryOwner ?? noRecoveryOwner,
  );
  const cleanupOwner = useMemo(
    () =>
      draftRecovery || retirementRecovery
        ? { draftRecovery, retirementRecovery }
        : undefined,
    [draftRecovery, retirementRecovery],
  );
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The same session ID may become active again; an old press belongs to its
  // originally selected epoch, not to a later visit with the same pending set.
  const selection = cleanupOwner && store.selectionEpoch(id);
  const isCleanupCurrent = () =>
    mounted.current &&
    isEntryCurrent?.() !== false &&
    selection !== undefined &&
    store.selectionEpoch(id) === selection &&
    drafts.cleanupOwner() === draftRecovery &&
    retirement?.recoveryOwner() === retirementRecovery;
  return {
    status: photo.status,
    deliveryReady:
      store.photoDeliveryAvailable &&
      photo.status === 'ready' &&
      photo.photo.sections.some(section => section.text.trim()),
    deliveryMode: 'ocr' as const,
    ...('photo' in photo && photo.photo?.previewData
      ? { previewData: photo.photo.previewData }
      : {}),
    hasPhoto: 'photo' in photo && Boolean(photo.photo),
    ...('reason' in photo && photo.reason ? { errorReason: photo.reason } : {}),
    pickerDisabled,
    cleanupPending: cleanupOwner !== undefined,
    cleanupOwner,
    isCleanupCurrent,
    onRetryCleanup: () => {
      if (!isCleanupCurrent()) return;
      Promise.allSettled([
        ...drafts.failedCleanupSessionIds().map(drafts.retryCleanup),
        ...(retirement?.pending().map(retirement.retire) ?? []),
      ]).catch(() => {});
    },
    onSelect: () => {
      drafts.select(id).catch(() => {});
    },
    onRemove: () => {
      drafts.remove(id).catch(() => {});
    },
  };
}
