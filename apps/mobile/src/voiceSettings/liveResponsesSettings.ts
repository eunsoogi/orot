import { commitSettingsConsent } from '../agent/execution/commitSettingsConsent';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../agent/execution/settingsConsentCatalog';
import { settingsConsentRepository } from '../storage/settingsConsentRepository';
import {
  isLiveResponsesBackend,
  isLiveCommonPolicy,
  type LiveResponsesBackend,
  liveResponsesAggregateV2Permissions,
  liveResponsesProviderId,
  liveResponsesRecipient,
  liveResponsesSlot,
} from './liveResponsesSettingsIdentity';
import {
  binding,
  readBinding,
  sameBinding,
  type DeviceBinding,
} from './liveResponsesSettingsBinding';
import { voiceSettingsStore } from './voiceSettingsStore';
import {
  liveAggregateDevicePolicy,
  stageLiveAggregateSettingsBinding,
  liveAggregateSettingsBindingMatches,
} from './liveAggregateDeviceWitness';
import {
  takeReviewedLiveResponsesAggregate,
  type ReviewedLiveResponsesAggregate,
} from './reviewLiveResponsesAggregate';
import { liveResponsesActivePolicy } from './liveResponsesActivePolicy';
import {
  captureLiveResponsesOwner as captureOwner,
  liveAudioAuthority as audioAuthority,
  liveResponsesAuthority as authority,
  observeLiveResponsesSettings,
  type LiveResponsesSettings,
} from './liveResponsesSettingsState';

export type { NativeLiveResponsesGrant } from './liveResponsesSettingsBinding';
export type { LiveResponsesSettings } from './liveResponsesSettingsState';

/** Positive SQL permission, exact nonmigrating binding and device credential must
 * agree. Missing versus unreadable is distinct, so an opted-in call cannot
 * silently change processing path after an authority or account failure.
 * Settings presentation shows an older grant, or a pair whose tools were
 * turned off, as 'consent-required'; only common-tools-v5 is 'active' there. */
export async function loadLiveResponsesSettings(
  expectedCredentialEpoch?: string,
  purpose?: 'tool-reproof' | 'settings-presentation',
): Promise<LiveResponsesSettings> {
  try {
    const owned = captureOwner();
    if (!owned()) return { kind: 'unavailable' };
    // The current challenge may overlap metadata reads; both receipts still reprove.
    const loadPair = () => voiceSettingsStore.loadCommittedVoicePair?.();
    const readState = () => authority().reviewState();
    const [pair, state] =
      purpose === 'tool-reproof'
        ? await Promise.all([loadPair(), readState()])
        : ([await loadPair(), await readState()] as const);
    if (!owned() || !state || (purpose === 'tool-reproof' && !state.current()))
      return { kind: 'unavailable' };
    const presentation = purpose === 'settings-presentation';
    if (state.kind === 'revoked') {
      if (!state.current()) return { kind: 'unavailable' };
      if (!pair) return { kind: 'off' };
      // Turned off, or every transfer consent cleared: voice keeps its pair.
      const current = () => owned() && state.current();
      return {
        kind: 'consent-required',
        hasGrant: false,
        backendModel: pair.pair.backendModel,
        credentialEpoch: pair.pair.credentialEpoch,
        ...(presentation ? { savedPreferences: pair.preferences } : {}),
        current,
        subscribe: observeLiveResponsesSettings(current),
      };
    }
    if (state.kind === 'unset') {
      if (pair) return { kind: 'unavailable' };
      const prior = await readBinding();
      return owned() && state.current() && !prior
        ? { kind: 'off' }
        : { kind: 'unavailable' };
    }
    if (state.kind !== 'active') return { kind: 'unavailable' };
    if (pair && pair.pair.responsesGeneration !== state.generation)
      return { kind: 'unavailable' };
    // Overlap independent Keychain reads on tool reproof; keep all checks.
    const audioRead = audioAuthority().current();
    const [audio, creds] = await Promise.all([
      audioRead,
      purpose === 'tool-reproof'
        ? voiceSettingsStore.liveCredentials()
        : audioRead.then(ok =>
            ok ? voiceSettingsStore.liveCredentials() : null,
          ),
    ]);
    if (!audio || !creds) return { kind: 'unavailable' };
    const audioCurrent = audioAuthority().witness(audio.generation);
    const credential = creds.credentialEpoch;
    if (
      (expectedCredentialEpoch !== undefined &&
        credential !== expectedCredentialEpoch) ||
      (pair &&
        (pair.pair.voiceGeneration !== audio.generation ||
          pair.pair.credentialEpoch !== credential))
    )
      return { kind: 'unavailable' };
    const metadata = pair
      ? binding(state.generation, credential, pair.pair.backendModel)
      : await readBinding();
    if (!metadata) return { kind: 'unavailable' };
    const expected = binding(
      state.generation,
      credential,
      metadata.backendModel,
    );
    const store = await settingsConsentRepository();
    const grant = await store.read(liveResponsesSlot);
    const current = () => owned() && state.current() && audioCurrent();
    if (!current() || !sameBinding(expected, metadata))
      return { kind: 'unavailable' };
    const permission = await liveResponsesActivePolicy(
      grant,
      expected,
      pair?.pair.voiceGeneration,
    );
    if (!permission || !current()) return { kind: 'unavailable' };
    // The retired heart-rate aggregate witness applies only to the original aggregate versions.
    const headless =
      permission !== 'interactive-v1' &&
      permission !== 'common-tools-v4' &&
      permission !== 'common-tools-v5';
    const after = await voiceSettingsStore.liveCredentials();
    if (!current() || after.credentialEpoch !== credential)
      return { kind: 'unavailable' };
    const saved =
      presentation && pair ? { savedPreferences: pair.preferences } : {};
    const subscribe = observeLiveResponsesSettings(current);
    if (presentation && permission !== 'common-tools-v5')
      return {
        kind: 'consent-required',
        hasGrant: true,
        searchUpgrade: permission === 'common-tools-v4',
        backendModel: expected.backendModel,
        credentialEpoch: credential,
        ...saved,
        current,
        subscribe,
      };
    return {
      kind: 'active',
      ...(headless ? { aggregatePolicy: 'headless-v2' as const } : {}),
      ...(isLiveCommonPolicy(permission)
        ? { commonToolsPolicy: permission }
        : {}),
      credentialEpoch: credential,
      ...saved,
      nativeGrant: Object.freeze({
        ...(headless ? { scope: liveAggregateDevicePolicy } : {}),
        backendModel: expected.backendModel,
        grantID: expected.grantID,
        generation: expected.generation,
      }),
      current,
      subscribe,
    };
  } catch {
    return { kind: 'unavailable' };
  }
}

/** Call exclusively after the real Settings disclosure has returned Allow. No
 * legacy migration, secondary account, fallback or provider request is made. */
export async function saveLiveResponsesSettings(input: {
  readonly backendModel: LiveResponsesBackend;
  readonly reviewedAggregate: ReviewedLiveResponsesAggregate;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly audioCurrent: () => boolean;
}): Promise<void> {
  if (!isLiveResponsesBackend(input.backendModel))
    throw new Error('Unsupported backend');
  const reviewed = takeReviewedLiveResponsesAggregate(
    input.reviewedAggregate,
    input.backendModel,
    input.signal,
  );
  if (!reviewed || reviewed.commonTools)
    throw new Error('Fresh Live aggregate settings review required');
  const owned = captureOwner();
  const current = () =>
    reviewed() &&
    owned() &&
    !input.signal.aborted &&
    input.isCurrent() &&
    input.audioCurrent();
  if (!current()) throw new Error('Live Responses decision unavailable');
  const epoch = (await voiceSettingsStore.liveCredentials()).credentialEpoch;
  const sameAccount = async () =>
    current() &&
    (await voiceSettingsStore.liveCredentials()).credentialEpoch === epoch &&
    current();
  const grants = await settingsConsentRepository();
  if (!current()) throw new Error('Live Responses decision unavailable');
  let selected: DeviceBinding | null = null;
  await commitSettingsConsent({
    slot: liveResponsesSlot,
    authority: authority(),
    grants,
    makeGrant(generation) {
      selected = binding(generation, epoch, input.backendModel);
      return {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          providerId: liveResponsesProviderId,
          modelId: input.backendModel,
          recipient: liveResponsesRecipient,
          credentialEpoch: epoch,
          authorityGeneration: generation,
        },
        permissions: liveResponsesAggregateV2Permissions,
      };
    },
    async saveSelection() {
      if (!selected || !current())
        throw new Error('Live Responses decision unavailable');
      await stageLiveAggregateSettingsBinding(selected);
      if (!current()) throw new Error('Live Responses binding unavailable');
    },
    isSelectionCurrent: async () =>
      selected !== null &&
      (await liveAggregateSettingsBindingMatches(selected)) &&
      current(),
    // A replacement may already have overwritten the device binding. Never
    // revive a previous generation from this decision's failed/cancelled write.
    isPreviousSelectionCurrent: async () => false,
    isCredentialCurrent: sameAccount,
    isRequestCurrent: current,
    signal: input.signal,
  });
}
/** Revoke synchronously in-process, then persist the device tombstone. A
 * failed durable write remains an error; it is never shown as successfully off. */
export async function revokeLiveResponsesSettings(): Promise<void> {
  await authority().revoke();
}
