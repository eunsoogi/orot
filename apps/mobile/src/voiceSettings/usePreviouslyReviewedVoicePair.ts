import { useEffect, useRef, useState } from 'react';
import { loadLiveResponsesSettings } from './liveResponsesSettings';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import {
  restorableLiveResponsesSettings,
  restoredToolModel,
  type RestorableLiveResponsesSettings,
} from './liveResponsesSettingsState';
import { voiceSettingsStore } from './voiceSettingsStore';

/** After revocation, reprove the same saved preview with its new display-only
 * receipt. Never keep an expired receipt or transfer it to another account. */
export function useCurrentVoicePairPreview(
  settings: RestorableLiveResponsesSettings | undefined,
  revision: number | null,
) {
  const [, invalidate] = useState(0);
  const [renewed, setRenewed] = useState<{
    original: RestorableLiveResponsesSettings;
    revision: number;
    latest: RestorableLiveResponsesSettings;
  }>();
  const preview =
    renewed?.original === settings && renewed?.revision === revision
      ? renewed.latest
      : settings;
  useEffect(() => {
    if (!settings || !preview || revision === null) return;
    let current = true;
    let read = 0;
    const refresh = () => {
      invalidate(value => value + 1);
      const request = ++read;
      if (
        preview.current() ||
        !voiceSettingsStore.accountRevisionMatches(revision)
      )
        return;
      loadLiveResponsesSettings(
        settings.credentialEpoch,
        'settings-presentation',
      )
        .then(latest => {
          if (
            !current ||
            request !== read ||
            !voiceSettingsStore.accountRevisionMatches(revision) ||
            !restorableLiveResponsesSettings(latest) ||
            !latest.current() ||
            latest.credentialEpoch !== settings.credentialEpoch ||
            restoredToolModel(latest) !== restoredToolModel(settings)
          )
            return;
          setRenewed({ original: settings, revision, latest });
        })
        .catch(() => {});
    };
    const stop = preview.subscribe(refresh);
    return () => {
      current = false;
      stop();
    };
  }, [settings, preview, revision]);
  return preview?.current() ? preview : undefined;
}

/** Restoring verified choices only affects form presentation. It cannot create
 * a new grant or change storage. A newer explicit draft always wins. A pair
 * whose tools need the current review, or were turned off, is restored too. */
export function usePreviouslyReviewedVoicePair(input: {
  revision: number | null;
  eligible: boolean;
  hasSpeechDraft: boolean;
  hasToolDraft: boolean;
  freshToolModels: readonly LiveResponsesBackend[] | null;
  restore: (
    revision: number,
    settings: RestorableLiveResponsesSettings,
    fields: Readonly<{ speech: boolean; tool: boolean }>,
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
          latest.revision !== revision ||
          !voiceSettingsStore.accountRevisionMatches(revision) ||
          !restorableLiveResponsesSettings(settings) ||
          !settings.current()
        )
          return;
        // Speech and tools have separate drafts. A supported, proven saved
        // speech choice remains usable when the old tool model has retired.
        const speech = !latest.hasSpeechDraft;
        const tool =
          !latest.hasToolDraft &&
          (latest.freshToolModels === null ||
            latest.freshToolModels.includes(restoredToolModel(settings)));
        if (speech || tool)
          latest.restore(revision, settings, { speech, tool });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [revision, eligible]);
}
