import { useLayoutEffect, useRef, useState } from 'react';
import {
  watchEncounterOperation,
  type EncounterOperation,
} from '../encounterReview/encounterOperation';
import { t } from '../i18n';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { SavedMemoryShareTarget } from './savedMemoryShare';
import {
  removeSavedMemory,
  savedMemoryRemovalTarget,
} from './savedMemoryRemovalCommand';
import type { SavedMemory } from './unifiedSavedMemories';
import type { useSavedMemories } from './useSavedMemories';
import { presentConfirmation } from '../ui/confirmDialog';

type Read = NonNullable<ReturnType<typeof useSavedMemories>['readyRead']>;
type Protection = EncounterOperation;
type Target = {
  read: Read;
  started?: true;
  sharing?: true;
  protection?: Protection;
};

/** One operation per current list read, including the native alert or chooser. */
export function useSavedMemorySwipeActions({
  read,
  owner,
  refresh,
  blocked,
}: {
  read: Read | null;
  owner?: NavigationRouteOwnership;
  refresh: () => Promise<void>;
  blocked: boolean;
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
  useLayoutEffect(() => {
    const target = pending.current;
    if (blocked && target?.sharing) target.protection?.dispose();
  }, [blocked]);

  const current = (target: Target) =>
    pending.current === target &&
    latest.current === target.read &&
    owner?.isCurrent() === true &&
    target.read.isCurrent();

  function claim(row: SavedMemory) {
    if (
      latest.current !== read ||
      !read?.isCurrent() ||
      owner?.isCurrent() !== true ||
      pending.current
    )
      return;
    if (!read.rows.includes(row)) return;
    const target: Target = { read };
    pending.current = target;
    const protection = watchEncounterOperation(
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
          message: t(
            target.sharing
              ? 'savedMemory.shareFailed'
              : 'savedMemory.deleteFailed',
          ),
        });
    } finally {
      release(target);
    }
  }

  function retireShare() {
    const target = pending.current;
    if (target?.sharing) release(target);
  }

  function requestShare(share: SavedMemoryShareTarget) {
    if (!owner || blocked) return;
    const target = claim(share.row);
    if (!target) return;
    target.sharing = true;
    return perform(target, async protection => {
      const stop = () => release(target);
      // Revocation is synchronous, even if the route immediately returns or
      // the replacement list is still reading in the background.
      const unsubscribe = [
        owner.subscribe(() => {
          if (!current(target)) stop();
        }),
        subscribeLocalDataClear(stop),
        subscribeLocalSourceDeletion(stop),
        subscribeRecentMaterialChanges(stop),
      ];
      try {
        if (await protection.confirm())
          await share.share(() => current(target), protection.signal);
      } finally {
        for (const remove of unsubscribe) remove();
      }
    });
  }

  async function requestDelete(row: SavedMemory, requirePhysical = false) {
    const removal = savedMemoryRemovalTarget(row, requirePhysical);
    if (requirePhysical && removal.capability !== 'admitted') return;
    const target = claim(row);
    if (!target) return;
    // A rotor action reconfirms the same current list row before its alert.
    if (
      requirePhysical &&
      (!(await target.protection?.confirm()) || !current(target))
    )
      return release(target);
    const cancel = () => {
      if (!target.started) release(target);
    };
    presentConfirmation(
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
    requestShare,
    retireShare,
  };
}
