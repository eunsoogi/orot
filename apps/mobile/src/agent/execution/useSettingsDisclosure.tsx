import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import InferenceDisclosureSheet from './InferenceDisclosureSheet';

type Decision = 'approve' | 'keep-local' | 'cancel';

type Pending = {
  summary: SettingsDisclosureSummary;
  /** What the second button means; closing the sheet always saves nothing. */
  decline: Decision;
  finish: (decision: Decision) => void;
};

/**
 * Presents the unified Settings disclosure sheet without scope toggles.
 * Only the settings consent writer commits permissions after explicit approval.
 */
export function useSettingsDisclosure(callerStoresOverseas = false) {
  const [visible, setVisible] = useState<Pending | null>(null);
  const pending = useRef<Pending | null>(null);
  const active = useRef(false);
  const cancelDisclosure = useCallback(
    () => pending.current?.finish('cancel'),
    [],
  );
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      cancelDisclosure();
    };
  }, [cancelDisclosure]);
  const reviewDisclosure = useCallback(
    (
      value: SettingsDisclosureSummary,
      signal?: AbortSignal,
      savesWithoutConsent = false,
    ): Promise<Decision> => {
      if (!active.current || pending.current || signal?.aborted)
        return Promise.resolve('cancel');
      return new Promise(resolve => {
        const cancel = () => entry.finish('cancel');
        const entry: Pending = {
          summary: savesWithoutConsent
            ? { ...value, cancelLabel: t('modelSettings.saveWithoutConsent') }
            : value,
          decline: savesWithoutConsent ? 'keep-local' : 'cancel',
          finish(decision) {
            if (pending.current !== entry) return;
            pending.current = null;
            signal?.removeEventListener('abort', cancel);
            if (active.current) setVisible(null);
            resolve(active.current && !signal?.aborted ? decision : 'cancel');
          },
        };
        pending.current = entry;
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
        else setVisible(entry);
      });
    },
    [],
  );
  const confirmDisclosure = useCallback(
    async (summary: SettingsDisclosureSummary, signal?: AbortSignal) =>
      (await reviewDisclosure(summary, signal)) === 'approve',
    [reviewDisclosure],
  );
  return {
    confirmDisclosure,
    reviewDisclosure,
    cancelDisclosure,
    disclosureSheet: visible ? (
      <InferenceDisclosureSheet
        summary={visible.summary}
        callerStoresOverseas={callerStoresOverseas}
        onDecision={approved => {
          const current = pending.current;
          if (current === visible)
            current.finish(approved ? 'approve' : current.decline);
        }}
        onDismiss={() => visible.finish('cancel')}
      />
    ) : null,
  };
}
