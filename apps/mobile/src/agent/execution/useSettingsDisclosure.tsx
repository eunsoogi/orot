import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import InferenceDisclosureSheet from './InferenceDisclosureSheet';
import { SettingsSelectedFileConsentChoice } from './SettingsSelectedFileConsentChoice';

type Decision = 'approve' | 'approve-files' | 'keep-local' | 'cancel';

type SelectedFileChoice = Readonly<{
  recipient: string;
  model: string;
  enabled: boolean;
}>;

type Pending = {
  summary: SettingsDisclosureSummary;
  allowLocalSave: boolean;
  file?: { offer: SelectedFileChoice; enabled: boolean };
  finish: (decision: Decision) => void;
};

/** This settings-only presentation returns a decision; only the existing settings writer can grant permission. */
export function useSettingsDisclosure() {
  const [visible, setVisible] = useState<Pending | null>(null);
  const pending = useRef<Pending | null>(null);
  const [, repaintFileChoice] = useState(0);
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
      allowLocalSave = false,
      selectedFile?: SelectedFileChoice,
    ): Promise<Decision> => {
      if (!active.current || pending.current || signal?.aborted)
        return Promise.resolve('cancel');
      return new Promise(resolve => {
        const cancel = () => entry.finish('cancel');
        const entry: Pending = {
          summary: value,
          allowLocalSave,
          file: selectedFile
            ? { offer: selectedFile, enabled: selectedFile.enabled }
            : undefined,
          finish(decision) {
            if (pending.current !== entry) return;
            pending.current = null;
            signal?.removeEventListener('abort', cancel);
            if (active.current) setVisible(null);
            resolve(
              active.current &&
                !signal?.aborted &&
                (decision !== 'keep-local' || allowLocalSave)
                ? decision
                : 'cancel',
            );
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
        onDecision={approved => {
          const current = pending.current;
          if (current === visible)
            current.finish(
              !approved
                ? 'cancel'
                : current.file?.enabled
                  ? 'approve-files'
                  : 'approve',
            );
        }}
        settingsChoices={
          visible.file ? (
            <SettingsSelectedFileConsentChoice
              recipient={visible.file.offer.recipient}
              model={visible.file.offer.model}
              value={visible.file.enabled}
              onChange={enabled => {
                const current = pending.current;
                if (current !== visible || !current.file) return;
                current.file.enabled = enabled;
                repaintFileChoice(revision => revision + 1);
              }}
              disabled={false}
            />
          ) : undefined
        }
        onSaveLocal={
          visible.allowLocalSave
            ? () => visible.finish('keep-local')
            : undefined
        }
      />
    ) : null,
  };
}
