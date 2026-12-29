import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { dietClassificationModelStore } from '../../diet/dietClassificationModel';
import { mealMenuClassificationModelStore } from '../../diet/mealMenuClassificationModel';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../../providers/selection/types';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { savedSettingsSlots } from '../../storage/settingsConsentSnapshot';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import {
  beginConsentReset,
  canReuseConsent,
  consentRevision,
} from './consentRevision';
import { liveVoiceProviderId } from './liveVoiceSettingsIdentity';
import { settingsConsentCredential } from './settingsConsentCredential';
import type { ModelSettingsSection } from './unifiedConsent';

const choices = {
  conversation: providerSelectionStore,
  calendar: calendarModelStore,
  day: dietClassificationModelStore,
  menu: mealMenuClassificationModelStore,
};

type Slot = (typeof savedSettingsSlots)[number];

/** Blocks a slot that this save changed. An older permission may return only from here. */
async function blockChanged(slot: Slot, before: string | undefined) {
  const authority = settingsConsentAuthority(slot);
  const now = await authority.reviewPresentationState().catch(() => null);
  if (now && 'generation' in now) {
    if (now.generation === before) return null;
    if (now.kind === 'active') await authority.suspendCurrent(now.generation);
    return now.generation;
  }
  // Nothing was stored for this slot, before or by this save.
  if (now) return null;
  return (await authority.suspend()).generation;
}

/** Lets a permission count again when its record, account and withdrawal state are the
 * ones from before the save. */
async function reinstate(
  slot: Slot,
  blocked: string,
  before: string,
  valid: () => boolean,
) {
  const grants = await settingsConsentRepository();
  await settingsConsentAuthority(slot).restore(
    { version: 1, generation: blocked, status: 'suspended' },
    { version: 1, generation: before, status: 'active' },
    async () => {
      const identity = (await grants.read(slot))?.identity;
      if (identity?.authorityGeneration !== before) return false;
      const credential = await settingsConsentCredential(
        // The tool model of a call uses the account of its voice.
        slot === 'voice-responses' ? liveVoiceProviderId : identity.providerId,
      );
      return (
        valid() &&
        credential?.epoch === identity.credentialEpoch &&
        credential.isCurrent()
      );
    },
  );
}

/**
 * Remembers the model settings and their consents before one save. The returned call puts
 * all of them back when a step of that save failed. What this save granted is blocked
 * first and an earlier permission counts again last, so an interruption or a failure in
 * between leaves less allowed, never more.
 */
export async function captureSettingsSave(
  section: ModelSettingsSection | null,
  choice: ProviderSelection | undefined,
): Promise<() => Promise<void>> {
  const revision = consentRevision();
  const valid = () => canReuseConsent() && consentRevision() === revision;
  const active = new Map<Slot, string>();
  for (const slot of savedSettingsSlots) {
    const state = await settingsConsentAuthority(slot)
      .reviewPresentationState()
      .catch(() => null);
    if (state?.kind === 'active') active.set(slot, state.generation);
  }
  const restoreRows = await (await settingsConsentRepository()).capture();
  const restoreChoice =
    choice && section && section !== 'voice'
      ? await choices[section].captureRecord()
      : undefined;
  // An unreadable voice record is not saved over, so it needs no way back.
  const restoreVoice = await voiceSettingsStore
    .captureRecord()
    .catch(() => undefined);

  return async () => {
    const blocked = new Map<Slot, string>();
    for (const slot of savedSettingsSlots)
      // A slot that cannot be written stays blocked in this process.
      await blockChanged(slot, active.get(slot))
        .then(generation => generation && blocked.set(slot, generation))
        .catch(() => undefined);
    // After a withdrawal nothing may come back; it removes the records itself.
    if (valid())
      try {
        await restoreRows(valid);
      } catch {
        // A new receipt may be left, so no stored consent counts until the app restarts.
        if (valid()) beginConsentReset();
      }
    await Promise.allSettled([
      choice && restoreChoice?.(choice),
      restoreVoice?.(),
    ]);
    for (const [slot, generation] of blocked) {
      const before = active.get(slot);
      if (before && valid())
        await reinstate(slot, generation, before, valid).catch(() => undefined);
    }
  };
}
