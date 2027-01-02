import { useEffect, useRef, useState } from 'react';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { useUnifiedConsent } from '../agent/execution/useUnifiedConsent';
import { t } from '../i18n';
import { finishEarlierWithdrawals } from '../storage/inferenceConsentStorage';

/** The voice saves that write no new pair ask on the same one sheet as every other save. */
export function useVoiceSaveConsent(active: boolean) {
  const { voice: store } = useModelSettingsServices();
  const { ask, cancelDisclosure, disclosureSheet } = useUnifiedConsent();
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      operation.current?.abort();
      operation.current = null;
      cancelDisclosure();
    },
    [active, cancelDisclosure],
  );
  return {
    error,
    disclosureSheet,
    /** `keepsPair` is a save that leaves the pair of voice and tool model in use. */
    async save(keepsPair: boolean, write: () => Promise<boolean>) {
      if (!active || operation.current) return;
      const controller = new AbortController();
      const isCurrent = () => operation.current === controller;
      operation.current = controller;
      setError('');
      try {
        await finishEarlierWithdrawals();
        const answer = await ask({
          saving: keepsPair ? null : 'voice',
          sends: keepsPair,
          store,
          signal: controller.signal,
          isCurrent,
        });
        if (answer && (await write())) await answer.grant(isCurrent);
      } catch {
        if (isCurrent()) setError(t('modelSettings.voiceSaveFailed'));
      } finally {
        if (isCurrent()) operation.current = null;
      }
    },
  };
}
