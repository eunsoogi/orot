import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import {
  isFirstRunWithoutDatabase,
  lookUpFirstRunBackup,
  type FirstRunRestoreDependencies,
} from '../backup/iCloudBackupFirstRun';
import {
  chooseRestoreNetwork,
  restoreSuccessNotes,
} from '../backup/iCloudBackupRestoreCopy';
import {
  hasRestoreKey,
  restoreFailureCode,
  type ICloudBackupRestoreFailureCode,
  type ICloudBackupRestoreInstall,
  type ICloudBackupRestoreOffer,
} from '../backup/iCloudBackupRestoreNative';
import {
  assertSupportedRestoreSchema,
  needsNewerRestoreSchema,
  type ICloudBackupRestoreOptions,
  type ICloudBackupRestoreStage,
} from '../backup/iCloudBackupRestore';

export type FirstRunRestoreStep =
  | { kind: 'starting' | 'checking' | 'checkFailed' | 'done' }
  | { kind: 'found'; offer: ICloudBackupRestoreOffer }
  | {
      kind: 'keyWaiting';
      offer: ICloudBackupRestoreOffer;
      /** A check the person asked for found no key yet. */
      stillMissing?: boolean;
    }
  | {
      kind: 'restoring';
      offer: ICloudBackupRestoreOffer;
      stage: ICloudBackupRestoreStage;
      /** The download is being stopped. */
      cancelling?: boolean;
    }
  | {
      kind: 'failed';
      offer: ICloudBackupRestoreOffer;
      code: ICloudBackupRestoreFailureCode;
    }
  | { kind: 'success'; offer: ICloudBackupRestoreOffer; notes: string[] };

export interface FirstRunRestoreGateDependencies extends FirstRunRestoreDependencies {
  restore(
    snapshotID: string,
    options: ICloudBackupRestoreOptions,
  ): Promise<ICloudBackupRestoreInstall>;
}

/** How often the key-waiting step looks for the backup key again. */
export const KEY_POLL_INTERVAL_MS = 5_000;

/**
 * The first-run restore steps (DECISIONS.md Q11). Without the restore bridge
 * the app starts at once. A launch with a database starts after one file
 * check; only a first run without one looks for a backup.
 */
export function useFirstRunRestore(
  dependencies: FirstRunRestoreGateDependencies | undefined,
) {
  const [step, setStep] = useState<FirstRunRestoreStep>(() => ({
    kind: dependencies ? 'starting' : 'done',
  }));
  const deps = useRef(dependencies).current;
  const active = useRef(true);
  const busy = useRef(false);
  const cancelled = useRef(false);
  const current = useRef(step);
  const [checkingKey, setCheckingKey] = useState(false);
  // Once the app started, a late lookup or restore result changes nothing.
  const show = useCallback((next: FirstRunRestoreStep) => {
    if (!active.current || current.current.kind === 'done') return;
    current.current = next;
    setStep(next);
  }, []);

  const lookUp = useCallback(async () => {
    if (!deps) return;
    show({ kind: 'checking' });
    const found = await lookUpFirstRunBackup(deps);
    show(found.kind === 'proceed' ? { kind: 'done' } : found);
  }, [deps, show]);

  useEffect(() => {
    active.current = true;
    if (deps)
      isFirstRunWithoutDatabase(deps)
        .then(firstRun => (firstRun ? lookUp() : show({ kind: 'done' })))
        .catch(() => show({ kind: 'done' }));
    return () => {
      active.current = false;
    };
  }, [deps, lookUp, show]);

  const restore = useCallback(
    async (offer: ICloudBackupRestoreOffer) => {
      if (!deps || busy.current) return;
      busy.current = true;
      cancelled.current = false;
      try {
        assertSupportedRestoreSchema(offer.schemaVersion);
        if (!(await hasRestoreKey(deps.native, offer.keyID)))
          return show({ kind: 'keyWaiting', offer });
        const network = await chooseRestoreNetwork(deps.native, offer);
        // Back to the offer, which also ends a key wait and its polling.
        if (network === 'cancelled') return show({ kind: 'found', offer });
        if (network === 'offline')
          return show({ kind: 'failed', offer, code: 'network' });
        show({ kind: 'restoring', offer, stage: 'download' });
        const install = await deps.restore(offer.snapshotID, {
          ...network,
          onStage: stage =>
            show({
              kind: 'restoring',
              offer,
              stage,
              cancelling: cancelled.current,
            }),
          cancelled: () => cancelled.current,
        });
        show({ kind: 'success', offer, notes: restoreSuccessNotes(install) });
      } catch (error) {
        const code = restoreFailureCode(error);
        // Reached once native code stopped and cleaned up; nothing changed.
        if (code === 'cancelled') return show({ kind: 'found', offer });
        show(
          code === 'keyUnavailable'
            ? { kind: 'keyWaiting', offer }
            : { kind: 'failed', offer, code },
        );
      } finally {
        busy.current = false;
      }
    },
    [deps, show],
  );

  // The key arrives through iCloud Keychain; keep looking while waiting.
  const waitingOffer = step.kind === 'keyWaiting' ? step.offer : undefined;
  useEffect(() => {
    if (!deps || !waitingOffer) return;
    const timer = setInterval(() => {
      hasRestoreKey(deps.native, waitingOffer.keyID)
        .then(arrived => {
          // A late answer after the wait ended must not reopen the offer.
          const now = current.current;
          if (
            arrived &&
            now.kind === 'keyWaiting' &&
            now.offer === waitingOffer
          )
            return restore(waitingOffer);
        })
        .catch(() => undefined);
    }, KEY_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [deps, waitingOffer, restore]);

  return {
    step,
    lookUp: () => {
      lookUp().catch(() => show({ kind: 'checkFailed' }));
    },
    restore: (offer: ICloudBackupRestoreOffer) => {
      restore(offer).catch(() => undefined);
    },
    checkingKey,
    /** The person's own key check. It runs even while an automatic check
     * holds the restore, stays busy until done, and says each missing result
     * once; automatic checks stay silent. */
    checkKey: (offer: ICloudBackupRestoreOffer) => {
      const waiting = current.current;
      if (
        !deps ||
        checkingKey ||
        waiting.kind !== 'keyWaiting' ||
        waiting.offer !== offer
      )
        return;
      setCheckingKey(true);
      hasRestoreKey(deps.native, offer.keyID)
        .then(async arrived => {
          // Polling may have resumed the restore during this manual check.
          if (!active.current || current.current !== waiting) return;
          if (arrived) return restore(offer);
          show({ kind: 'keyWaiting', offer, stillMissing: true });
          AccessibilityInfo.announceForAccessibility(
            t('restore.key.waiting.stillMissing'),
          );
        })
        .catch(() => undefined)
        .finally(() => active.current && setCheckingKey(false));
    },
    /** Stops the download without asking; the offer comes back once native
     * code finished stopping. Nothing was placed yet. */
    cancel: () => {
      const now = current.current;
      if (now.kind !== 'restoring' || now.stage !== 'download') return;
      if (cancelled.current) return;
      cancelled.current = true;
      show({ ...now, cancelling: true });
      deps?.native.cancelRestore?.().catch(() => undefined);
    },
    // Alert callbacks must see a newer lookup result even before React rerenders.
    needsReinstallWarning: () => {
      const now = current.current;
      return (
        (now.kind === 'found' &&
          needsNewerRestoreSchema(now.offer.schemaVersion)) ||
        (now.kind === 'failed' && now.code === 'newerSchema')
      );
    },
    proceed: () => show({ kind: 'done' }),
  };
}
