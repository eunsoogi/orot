import { useEffect, useRef, useState } from 'react';
import {
  loadLiveResponsesSettings,
  type LiveResponsesSettings,
} from './liveResponsesSettings';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import { voiceSettingsStore } from './voiceSettingsStore';

/** Recheck the saved preview on both credential and consent invalidation. */
export function useCurrentVoicePairPreview(
  settings?: Extract<LiveResponsesSettings, { kind: 'active' }>,
) {
  const [, invalidate] = useState(0);
  useEffect(
    () => settings?.subscribe(() => invalidate(current => current + 1)),
    [settings],
  );
  return settings?.current() ? settings : undefined;
}

/** Restoring verified choices only affects form presentation. It cannot create
 * a new grant or change storage. A newer explicit draft always wins. */
export function usePreviouslyReviewedVoicePair(input: {
  revision: number | null;
  eligible: boolean;
  hasDraft: boolean;
  freshToolModels: readonly LiveResponsesBackend[] | null;
  restore: (
    revision: number,
    settings: Extract<LiveResponsesSettings, { kind: 'active' }>,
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
          settings.kind !== 'active' ||
          !settings.current() ||
          (latest.freshToolModels !== null &&
            !latest.freshToolModels.includes(settings.nativeGrant.backendModel))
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
