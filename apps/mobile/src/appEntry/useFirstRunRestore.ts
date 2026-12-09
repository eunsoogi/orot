import { useCallback, useEffect, useRef, useState } from 'react';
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

export type FirstRunRestoreStep =
  | { kind: 'starting' | 'checking' | 'checkFailed' | 'done' }
  | {
      kind: 'found' | 'keyWaiting' | 'restoring';
      offer: ICloudBackupRestoreOffer;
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
    options: { allowsCellularAccess: boolean },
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
  const show = useCallback((next: FirstRunRestoreStep) => {
    if (active.current) setStep(next);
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
      try {
        if (!(await hasRestoreKey(deps.native, offer.keyID)))
          return show({ kind: 'keyWaiting', offer });
        const network = await chooseRestoreNetwork(deps.native, offer);
        // Back to the offer, which also ends a key wait and its polling.
        if (network === 'cancelled') return show({ kind: 'found', offer });
        if (network === 'offline')
          return show({ kind: 'failed', offer, code: 'network' });
        show({ kind: 'restoring', offer });
        const install = await deps.restore(offer.snapshotID, network);
        show({ kind: 'success', offer, notes: restoreSuccessNotes(install) });
      } catch (error) {
        const code = restoreFailureCode(error);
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
        .then(arrived => (arrived ? restore(waitingOffer) : undefined))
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
    proceed: () => show({ kind: 'done' }),
  };
}
