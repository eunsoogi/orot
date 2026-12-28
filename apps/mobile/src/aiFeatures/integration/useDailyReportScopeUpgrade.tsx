import { useCallback, useEffect, useRef, useState } from 'react';
import InferenceDisclosureSheet from '../../agent/execution/InferenceDisclosureSheet';
import {
  checkDailyReportScopeUpgrade,
  type DailyReportScopeUpgradeCheck,
  type DailyReportScopeUpgradeServices,
} from '../../agent/execution/dailyReportScopeUpgrade';

type PromptState = Extract<
  DailyReportScopeUpgradeCheck,
  { status: 'prompt' }
> & {
  readonly identityKey: string;
  readonly onProceed: () => void;
};

/**
 * Prompts once on the Daily Summary screen when a cloud model holds an older v2
 * grant. Dismissing without choosing an action records nothing and does not
 * start the report. Changing date, account, or model while open cancels start.
 * Switching apps or locking the device does not close the sheet.
 */
export function useDailyReportScopeUpgrade(
  identityKey: string | undefined,
  enabled: boolean,
  services?: DailyReportScopeUpgradeServices,
) {
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const identityRef = useRef(identityKey);
  identityRef.current = identityKey;
  const checkingRef = useRef<AbortController | null>(null);
  const resolvingRef = useRef(false);

  // Close without recording a decline if the displayed date changes while open.
  useEffect(() => {
    if (prompt && prompt.identityKey !== identityKey) setPrompt(null);
  }, [identityKey, prompt]);

  // Close without starting if account, model, or grant changes while open.
  useEffect(() => {
    if (!prompt) return;
    const unsubscribe = prompt.subscribe(() => {
      setPrompt(current => (current === prompt ? null : current));
    });
    if (!prompt.isCurrent()) setPrompt(null);
    return unsubscribe;
  }, [prompt]);

  useEffect(
    () => () => {
      checkingRef.current?.abort();
    },
    [],
  );

  const requestBeforeGenerate = useCallback(
    async (targetKey: string, start: () => void) => {
      if (!enabled) {
        start();
        return;
      }
      if (prompt || resolvingRef.current) return;
      checkingRef.current?.abort();
      const controller = new AbortController();
      checkingRef.current = controller;
      try {
        const result = await checkDailyReportScopeUpgrade(
          controller.signal,
          services,
        );
        if (controller.signal.aborted || identityRef.current !== targetKey)
          return;
        if (result.status === 'proceed') {
          start();
          return;
        }
        setPrompt({ ...result, identityKey: targetKey, onProceed: start });
      } catch {
        // A read failure never blocks the report with the existing grant.
        if (!controller.signal.aborted && identityRef.current === targetKey)
          start();
      } finally {
        if (checkingRef.current === controller) checkingRef.current = null;
      }
    },
    [enabled, prompt, services],
  );

  const handleDecision = useCallback(
    async (approved: boolean) => {
      if (!prompt || resolvingRef.current) return;
      const active = prompt;
      resolvingRef.current = true;
      const stillCurrent = () =>
        identityRef.current === active.identityKey && active.isCurrent();
      try {
        const ok = approved
          ? await active.approve(stillCurrent)
          : await active.decline(stillCurrent);
        setPrompt(current => (current === active ? null : current));
        if (ok && stillCurrent()) active.onProceed();
      } catch {
        setPrompt(current => (current === active ? null : current));
      } finally {
        resolvingRef.current = false;
      }
    },
    [prompt],
  );

  const handleDismiss = useCallback(() => {
    if (resolvingRef.current) return;
    // Closing without an answer is not a decline: record nothing and do not start.
    setPrompt(null);
  }, []);

  const sheet = prompt ? (
    <InferenceDisclosureSheet
      summary={prompt.summary}
      onDecision={handleDecision}
      onDismiss={handleDismiss}
    />
  ) : null;

  return { requestBeforeGenerate, sheet, promptOpen: prompt !== null };
}
