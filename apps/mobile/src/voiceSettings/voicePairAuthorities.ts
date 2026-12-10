import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import { settingsConsentAuthority } from '../storage/settingsConsentAuthority';
import { voiceSelectionMutation } from './voiceConsentIdentity';
import type { SettingsVoicePairSelection } from '../storage/settingsVoicePairSelection';

/** Storage readiness is not permission. A retained generation marker after
 * cancellation, revocation, or an uncertain write cannot appear active. */
export async function currentVoicePairAuthorities(
  pair: SettingsVoicePairSelection,
) {
  const revision = consentRevision();
  const selected = voiceSelectionMutation.capture();
  if (!selected) return null;
  const audio = settingsConsentAuthority('voice');
  const tools = settingsConsentAuthority('voice-responses');
  const [audioState, toolsState] = await Promise.all([
    audio.current(),
    tools.current(),
  ]);
  if (
    audioState?.generation !== pair.voiceGeneration ||
    toolsState?.generation !== pair.responsesGeneration
  )
    return null;
  const audioCurrent = audio.witness(pair.voiceGeneration);
  const toolsCurrent = tools.witness(pair.responsesGeneration);
  return () =>
    selected() &&
    canReuseConsent() &&
    consentRevision() === revision &&
    audioCurrent() &&
    toolsCurrent();
}

/** True only when no Live tools grant remains: the user turned tools off or
 * cleared every transfer consent. That is a chosen state, not a failed
 * activation, so the saved pair is not shown as needing recovery. */
export async function voicePairToolsTurnedOff() {
  const state =
    await settingsConsentAuthority('voice-responses').reviewState(false);
  return (
    (state?.kind === 'revoked' || state?.kind === 'unset') && state.current()
  );
}
