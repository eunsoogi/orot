import { useEffect, useRef, useState } from 'react';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { useUnifiedConsent } from '../agent/execution/useUnifiedConsent';
import { t } from '../i18n';

/** Stores a voice choice together with the consents of the same tap. */
export type SettleVoiceSave = (write: () => Promise<void>) => Promise<void>;
/** Reports its own failure, and shows the choice as saved only once all was stored. */
export type VoiceSave = (settle: SettleVoiceSave) => Promise<boolean>;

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
    async save(keepsPair: boolean, save: VoiceSave) {
      if (!active || operation.current) return;
      const controller = new AbortController();
      const isCurrent = () => operation.current === controller;
      operation.current = controller;
      setError('');
      try {
        const answer = await ask({
          saving: keepsPair ? null : 'voice',
          sends: keepsPair,
          store,
          signal: controller.signal,
          isCurrent,
        });
        if (answer) await save(write => answer.store(isCurrent, write));
      } catch {
        if (isCurrent()) setError(t('modelSettings.voiceSaveFailed'));
      } finally {
        if (isCurrent()) operation.current = null;
      }
    },
  };
}
