import { useEffect, useRef, useState } from 'react';
import { useUnifiedConsent } from '../agent/execution/useUnifiedConsent';
import { t } from '../i18n';
import { finishEarlierWithdrawals } from '../storage/inferenceConsentStorage';
import type { Preferences } from './liveVoicePreferences';
import {
  reviewOpenAiVoicePair,
  type OpenAiVoicePair,
} from './reviewOpenAiVoicePair';
import { saveReviewedOpenAiVoicePair } from './saveReviewedOpenAiVoicePair';
import type { voicePairCovered } from './voicePairConsentPart';

export function useOpenAiVoicePairSave(input: {
  active: boolean;
  pair?: OpenAiVoicePair;
  commit?: typeof saveReviewedOpenAiVoicePair;
  /** Whether this exact pair is already saved with both consents. */
  covered?: typeof voicePairCovered;
  store?: object;
  preferences?: Preferences;
  onStarted?: () => void;
  onSaved: (pair: OpenAiVoicePair) => void;
  onUnavailable: () => void;
}) {
  const live = useRef(input);
  live.current = input;
  const operation = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A declined review keeps the draft rows; the line clears when they change.
  const [declined, setDeclined] = useState(false);
  const { ask, cancelDisclosure, disclosureSheet } = useUnifiedConsent();
  const {
    active,
    pair,
    preferences,
    commit = saveReviewedOpenAiVoicePair,
  } = input;
  const revision = pair?.accountRevision;
  const speech = pair?.speechModel;
  const tools = pair?.backendModel;
  useEffect(() => {
    setBusy(false);
    setError('');
    setDeclined(false);
    return () => {
      operation.current?.abort();
      operation.current = null;
      cancelDisclosure();
    };
  }, [active, revision, speech, tools, preferences, commit, cancelDisclosure]);
  return {
    busy,
    error,
    declined,
    disclosureSheet,
    async save() {
      if (!active || !pair || operation.current) return;
      const controller = new AbortController();
      operation.current = controller;
      const current = () => {
        const next = live.current;
        return (
          operation.current === controller &&
          !controller.signal.aborted &&
          next.active &&
          next.pair?.accountRevision === revision &&
          next.pair?.speechModel === speech &&
          next.pair?.backendModel === tools &&
          next.preferences === preferences &&
          (next.commit ?? saveReviewedOpenAiVoicePair) === commit
        );
      };
      setBusy(true);
      setError('');
      setDeclined(false);
      try {
        live.current.onStarted?.();
        await finishEarlierWithdrawals();
        let presented: () => boolean = () => false;
        let refused = false;
        let consents: Awaited<ReturnType<typeof ask>> = null;
        const saved = await reviewOpenAiVoicePair({
          pair,
          signal: controller.signal,
          current,
          review: async (summary, signal) => {
            const covered = await live.current.covered?.(
              pair.backendModel,
              signal,
            );
            consents = await ask({
              own: [
                // The pair and its consents are one write, made by the commit below.
                {
                  section: 'voice',
                  summary,
                  missing: !covered,
                  grant: async () => undefined,
                },
              ],
              sends: true,
              saving: 'voice',
              store: live.current.store,
              signal,
              isCurrent: current,
            });
            refused = consents === null;
            return !refused;
          },
          commit: async value => {
            presented = await commit({
              ...value,
              preferences,
            });
            await consents?.grant(current);
          },
        });
        if (saved && current()) {
          if (presented()) live.current.onSaved(pair);
          else live.current.onUnavailable();
        } else if (refused && current()) setDeclined(true);
      } catch {
        if (current()) setError(t('modelSettings.voiceSaveFailed'));
      } finally {
        if (operation.current === controller) {
          operation.current = null;
          setBusy(false);
        }
        controller.abort();
      }
    },
  };
}
