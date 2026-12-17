import type { Preferences } from './liveVoicePreferences';
import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import { settingsConsentAuthority } from '../storage/settingsConsentAuthority';
import type { NativeLiveResponsesGrant } from './liveResponsesSettingsBinding';
import type {
  LiveCommonPolicy,
  LiveResponsesBackend,
} from './liveResponsesSettingsIdentity';
import {
  apiCredentialMutation,
  voiceSelectionMutation,
} from './voiceConsentIdentity';

type Observed = {
  readonly current: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
};

export type LiveResponsesSettings =
  | { readonly kind: 'off' | 'unavailable' }
  | (Observed & {
      readonly kind: 'active';
      readonly nativeGrant: NativeLiveResponsesGrant;
      readonly credentialEpoch: string;
      /** Only an exact committed pair carries saved preferences for display. */
      readonly savedPreferences?: Preferences;
      /** The v1 receipt is still displayable, but never authorizes headless health. */
      readonly aggregatePolicy?: 'headless-v2';
      readonly commonToolsPolicy?: LiveCommonPolicy;
    })
  | (Observed & {
      /** Settings presentation only: the saved pair stays usable for voice,
       * but its tools need the current transfer review. This is display
       * identity, never a native grant or tool authority (#1131). */
      readonly kind: 'consent-required';
      /** A positive verified legacy tool grant; revoked or absent cannot supply it. */
      readonly preferenceGrantGeneration?: string;
      /** An older grant remains and can still be turned off. False after
       * the user turned tools off or cleared every transfer consent. */
      readonly searchUpgrade?: boolean;
      readonly backendModel: LiveResponsesBackend;
      readonly credentialEpoch: string;
      readonly savedPreferences?: Preferences;
    });

export const liveResponsesAuthority = () =>
  settingsConsentAuthority('voice-responses');
export const liveAudioAuthority = () => settingsConsentAuthority('voice');

export function captureLiveResponsesOwner() {
  const key = apiCredentialMutation.capture();
  const selection = voiceSelectionMutation.capture();
  const reset = consentRevision();
  return () =>
    key?.() === true &&
    selection?.() === true &&
    canReuseConsent() &&
    consentRevision() === reset;
}

/** Every owner whose change can invalidate a loaded Live settings result. */
export function observeLiveResponsesSettings(current: () => boolean) {
  return (listener: () => void) => {
    const stops = [
      liveResponsesAuthority().subscribe(listener),
      liveAudioAuthority().subscribe(listener),
      apiCredentialMutation.subscribe(listener),
      voiceSelectionMutation.subscribe(listener),
    ];
    if (!current()) listener();
    return () => stops.forEach(stop => stop());
  };
}

/** A committed pair whose saved choices the settings form may show again. */
export type RestorableLiveResponsesSettings = Extract<
  LiveResponsesSettings,
  { kind: 'active' | 'consent-required' }
>;

export function restorableLiveResponsesSettings(
  settings: LiveResponsesSettings,
): settings is RestorableLiveResponsesSettings {
  return settings.kind === 'active' || settings.kind === 'consent-required';
}

export function restoredToolModel(settings: RestorableLiveResponsesSettings) {
  return settings.kind === 'active'
    ? settings.nativeGrant.backendModel
    : settings.backendModel;
}
