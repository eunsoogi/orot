import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';

/** When the backup lookup shows its hint (DECISIONS.md §1-C). */
export const CHECKING_HINT_MS = 3_000;
/** When a slow lookup offers to start fresh while it keeps looking. */
export const CHECKING_SLOW_MS = 15_000;

export type CheckingPhase = 'start' | 'hint' | 'slow';

/** How long the first-run lookup has been running. Each new lookup starts
 * over; the slow notice is read once per lookup. */
export function useCheckingPhase(checking: boolean): CheckingPhase {
  const [phase, setPhase] = useState<CheckingPhase>('start');
  useEffect(() => {
    if (!checking) return;
    const hint = setTimeout(() => setPhase('hint'), CHECKING_HINT_MS);
    const slow = setTimeout(() => {
      setPhase('slow');
      AccessibilityInfo.announceForAccessibility(t('restore.checkingSlow'));
    }, CHECKING_SLOW_MS);
    return () => {
      clearTimeout(hint);
      clearTimeout(slow);
      setPhase('start');
    };
  }, [checking]);
  return phase;
}
