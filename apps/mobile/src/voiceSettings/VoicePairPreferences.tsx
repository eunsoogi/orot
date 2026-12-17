import { useMemo, type ComponentProps, type ReactNode } from 'react';
import {
  LiveVoicePreferencesPanel,
  type LiveVoicePreferencesDraft,
} from './LiveVoicePreferencesPanel';
import { UnavailableLiveVoicePreferences } from './LiveVoiceCatalogSelect';
import { SavedLiveVoicePreferences } from './SavedLiveVoicePreferences';
import type { RestorableLiveResponsesSettings } from './liveResponsesSettingsState';
import { openAiVoicePreferencesDraftReader } from './openAiVoiceFormRead';

/** A stale catalog can show committed preferences, but it cannot stage an edit. */
export function VoicePairPreferences({
  revision,
  saveRevision,
  saved,
  cached,
  editable,
  committedEpoch,
  featureRows,
  busy,
  override,
  status,
  onDraftChange,
}: {
  readonly revision: number;
  readonly saveRevision?: number;
  readonly saved?: RestorableLiveResponsesSettings;
  readonly cached: boolean;
  readonly editable: boolean;
  readonly committedEpoch?: string;
  readonly featureRows: boolean;
  readonly busy: boolean;
  readonly override?: ComponentProps<typeof LiveVoicePreferencesPanel>;
  /** Live tools consent state, below language and voice in both branches. */
  readonly status?: ReactNode;
  readonly onDraftChange: (draft: LiveVoicePreferencesDraft | null) => void;
}) {
  const reader = useMemo(
    () => openAiVoicePreferencesDraftReader(revision, committedEpoch),
    [revision, committedEpoch],
  );
  const preferences = !editable ? (
    cached ? (
      <SavedLiveVoicePreferences settings={saved} featureRows={featureRows} />
    ) : featureRows ? (
      <UnavailableLiveVoicePreferences />
    ) : null
  ) : (
    <LiveVoicePreferencesPanel
      key={revision}
      onDraftChange={onDraftChange}
      busy={busy}
      {...(override ?? {
        ready: true,
        store: reader,
        authorityRevision: revision,
      })}
      featureRows={featureRows}
      saveRevision={saveRevision ?? override?.saveRevision}
    />
  );
  return (
    <>
      {preferences}
      {status}
    </>
  );
}
