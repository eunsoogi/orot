import { useEffect, useRef, useState } from 'react';
import { loadLiveResponsesSettings } from './liveResponsesSettings';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import {
  restorableLiveResponsesSettings,
  restoredToolModel,
  type RestorableLiveResponsesSettings,
} from './liveResponsesSettingsState';
import { voiceSettingsStore } from './voiceSettingsStore';

/** Recheck the saved preview on both credential and consent invalidation. */
export function useCurrentVoicePairPreview(
  settings?: RestorableLiveResponsesSettings,
) {
  const [, invalidate] = useState(0);
  useEffect(
    () => settings?.subscribe(() => invalidate(current => current + 1)),
    [settings],
  );
  return settings?.current() ? settings : undefined;
}

/** Restoring verified choices only affects form presentation. It cannot create
 * a new grant or change storage. A newer explicit draft always wins. A pair
 * whose tools need the current review, or were turned off, is restored too. */
export function usePreviouslyReviewedVoicePair(input: {
  revision: number | null;
  eligible: boolean;
  hasDraft: boolean;
  freshToolModels: readonly LiveResponsesBackend[] | null;
  restore: (
    revision: number,
    settings: RestorableLiveResponsesSettings,
  ) => void;
}) {
  const live = useRef(input);
  live.current = input;
  const { revision, eligible } = input;
  useEffect(() => {
    if (revision === null || !eligible) return;
    let active = true;
    loadLiveResponsesSettings(undefined, 'settings-presentation')
      .then(settings => {
        const latest = live.current;
        if (
          !active ||
          !latest.eligible ||
          latest.hasDraft ||
          latest.revision !== revision ||
          !voiceSettingsStore.accountRevisionMatches(revision) ||
          !restorableLiveResponsesSettings(settings) ||
          !settings.current() ||
          (latest.freshToolModels !== null &&
            !latest.freshToolModels.includes(restoredToolModel(settings)))
        )
          return;
        latest.restore(revision, settings);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [revision, eligible]);
}
