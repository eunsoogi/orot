import { useLayoutEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { watchEncounterNativeAdmission } from '../encounterReview/nativeAdmission';
import { t } from '../i18n';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  removeSavedMemory,
  savedMemoryRemovalTarget,
} from './savedMemoryRemovalCommand';
import type { SavedMemory } from './unifiedSavedMemories';
import type { useSavedMemories } from './useSavedMemories';

type Read = NonNullable<ReturnType<typeof useSavedMemories>['readyRead']>;
type Protection = NonNullable<ReturnType<typeof watchEncounterNativeAdmission>>;
type Target = {
  read: Read;
  started?: true;
  protection?: Protection;
};

/** One confirmation per current list read, including while the native alert is open. */
export function useSavedMemorySwipeActions({
  read,
  owner,
  refresh,
}: {
  read: Read | null;
  owner?: NavigationRouteOwnership;
  refresh: () => Promise<void>;
}) {
  const [working, setWorking] = useState<Target>();
  const [failure, setFailure] = useState<{ read: Read; message: string }>();
  const pending = useRef<Target | undefined>(undefined);
  const latest = useRef(read);
  latest.current = read;
  useLayoutEffect(() => {
    return () => {
      const target = pending.current;
      if (!target || target.read !== read) return;
      pending.current = undefined;
      target.protection?.dispose();
    };
  }, [read]);

  const current = (target: Target) =>
    pending.current === target &&
    latest.current === target.read &&
    owner?.isCurrent() === true &&
    target.read.isCurrent();

  function claim(row: SavedMemory) {
    if (!read?.isCurrent() || owner?.isCurrent() !== true || pending.current)
      return;
    if (!read.rows.includes(row)) return;
    const target: Target = { read };
    pending.current = target;
    const protection = watchEncounterNativeAdmission(
      conversationExecutionNative(),
      new AbortController().signal,
      () => current(target),
    );
    if (!protection || protection.signal.aborted) {
      release(target);
      return;
    }
    target.protection = protection;
    protection.signal.addEventListener('abort', () => release(target), {
      once: true,
    });
    setWorking(target);
    setFailure(undefined);
    return target;
  }

  function release(target: Target) {
    if (pending.current !== target) return;
    pending.current = undefined;
    target.protection?.dispose();
    setWorking(undefined);
  }

  async function perform(
    target: Target,
    work: (protection: Protection) => Promise<void>,
  ) {
    if (target.started) return;
    if (!current(target)) return release(target);
    target.started = true;
    const protection = target.protection;
    try {
      if (!protection) return;
      await work(protection);
    } catch {
      if (current(target) && !protection?.signal.aborted)
        setFailure({
          read: target.read,
          message: t('savedMemory.deleteFailed'),
        });
    } finally {
      release(target);
    }
  }

  async function requestDelete(row: SavedMemory, requirePhysical = false) {
    const removal = savedMemoryRemovalTarget(row, requirePhysical);
    if (requirePhysical && removal.capability !== 'admitted') return;
    const target = claim(row);
    if (!target) return;
    // A rotor event may be delivered after a native lock notification. Reprove
    // protection before displaying the alert, then again before its write.
    if (
      requirePhysical &&
      (!(await target.protection?.confirm()) || !current(target))
    )
      return release(target);
    const cancel = () => {
      if (!target.started) release(target);
    };
    Alert.alert(
      t('savedMemory.delete'),
      t('savedMemory.confirmDelete'),
      [
        {
          text: t('manualHistory.detail.cancelDelete'),
          style: 'cancel',
          onPress: cancel,
        },
        {
          text: t('ragConversation.history.deleteAction'),
          style: 'destructive',
          onPress: () =>
            perform(target, async protection => {
              const canDelete = () =>
                current(target) && !protection.signal.aborted;
              const result = await removeSavedMemory(removal, {
                current: canDelete,
                confirm: protection.confirm,
              });
              if (result === 'retired') return;
              if (result === 'unavailable') {
                if (canDelete())
                  setFailure({
                    read: target.read,
                    message: t('savedMemory.deleteUnavailable'),
                  });
                return;
              }
              if (result !== 'removed')
                throw new Error('Selected Memory is no longer current.');
              if (canDelete()) await refresh();
            }),
        },
      ],
      { cancelable: true, onDismiss: cancel },
    );
  }

  return {
    busy: !!working && working.read === read,
    error: failure && failure.read === read ? failure.message : undefined,
    requestDelete,
  };
}
