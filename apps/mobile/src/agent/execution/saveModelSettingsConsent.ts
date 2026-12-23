import { canDiscloseAnalysisPhoto } from './analysisPhotoScope';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import {
  canDiscloseDirectPhoto,
  type DirectPhotoOption,
} from './directPhotoConsentScope';
import {
  disclosedFileTransfer,
  type SelectedFileOption,
} from './selectedFileConsentScope';
import {
  liveVoiceModelId,
  liveVoiceProviderId,
  liveVoiceRecipient,
} from './liveVoiceSettingsIdentity';
import {
  settingsSearchGrants,
  type SettingsSearchChoices,
} from './settingsSearchGrants';
import type {
  ProviderSelection,
  ProviderSelectionStore,
} from '../../providers/selection/types';
import type { SettingsConsentSlot } from '../../storage/settingsConsentStorage';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { settingsConsentCredential } from './settingsConsentCredential';
import { commitSettingsConsent } from './commitSettingsConsent';
import { reviewedGrantGeneration } from './reviewedModelInputs';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from './settingsConsentCatalog';

const same = (a: ProviderSelection | null, b: ProviderSelection | null) =>
  a?.providerId === b?.providerId && a?.modelId === b?.modelId;

/** This boundary is called only by the explicit settings confirmation, after its
 * recipient/data/continuing-use disclosure. Saving a choice alone is never approval. */
export async function saveModelSettingsConsent(input: {
  slot: SettingsConsentSlot;
  search?: SettingsSearchChoices;
  reviewedPhotoOption?: DirectPhotoOption;
  reviewedAnalysisPhotoOption?: DirectPhotoOption;
  reviewedSelectedFileOption?: SelectedFileOption;
  reviewedMealRecords?: true;
  mealGeneration?: string;
  selectedFileGeneration?: string;
  selection: ProviderSelection;
  recipient: string;
  remote: boolean;
  store: ProviderSelectionStore;
  signal: AbortSignal;
  isCurrent: () => boolean;
}) {
  const slot = input.slot;
  // The companion grant is never an ordinary model-settings grant.
  if (slot === 'voice-responses' || slot === 'voice-responses-health-context')
    throw new Error('Use explicit Live Responses settings');
  // Only the explicit model-settings action can commit this exact Live media grant.
  if (
    (input.selection.providerId === liveVoiceProviderId ||
      (input.slot === 'voice' &&
        input.selection.modelId === liveVoiceModelId)) &&
    (input.slot !== 'voice' ||
      !input.remote ||
      input.selection.providerId !== liveVoiceProviderId ||
      input.selection.modelId !== liveVoiceModelId ||
      input.recipient !== liveVoiceRecipient)
  )
    throw new Error('Invalid Live voice consent scope');
  const recipientMatches =
    slot === 'conversation' &&
    input.remote &&
    input.recipient === settingsConsentRecipient(input.selection.providerId);
  const approved = (
    photo: DirectPhotoOption | undefined,
    eligible: (option: DirectPhotoOption) => boolean,
  ) =>
    recipientMatches &&
    photo !== undefined &&
    photo.provider.id === input.selection.providerId &&
    photo.modelId === input.selection.modelId &&
    eligible(photo);
  const selectedFile = input.reviewedSelectedFileOption;
  const approvedFileTransfer =
    recipientMatches &&
    selectedFile !== undefined &&
    selectedFile.provider.id === input.selection.providerId &&
    selectedFile.modelId === input.selection.modelId
      ? disclosedFileTransfer(selectedFile)
      : undefined;
  const authority = settingsConsentAuthority(input.slot);
  const prior = await input.store.load();
  const expectedGeneration = reviewedGrantGeneration(input);
  if (
    expectedGeneration &&
    (!recipientMatches || !same(prior, input.selection))
  )
    throw new Error(
      input.mealGeneration
        ? 'Saved meal permission owner changed'
        : 'Saved file permission owner changed',
    );
  const requestCurrent = () => !input.signal.aborted && input.isCurrent();
  if (!requestCurrent()) throw new Error('Settings decision cancelled');
  if (
    !input.remote &&
    !(input.slot === 'conversation' && input.search?.medical)
  ) {
    const observed = await authority.reviewPresentationState();
    if (!requestCurrent() || !observed?.current())
      throw new Error('Settings decision cancelled');
    const previousCredential =
      prior && observed.kind === 'active'
        ? await settingsConsentCredential(prior.providerId)
        : null;
    if (!requestCurrent() || !observed.current())
      throw new Error('Settings decision cancelled');
    const selected = await input.store.load();
    if (!requestCurrent() || !observed.current() || !same(selected, prior))
      throw new Error('Settings decision cancelled');
    // The captured revision must still own the queue before entry. The
    // queued suspension rechecks this draft before touching durable authority.
    const { prior: previousAuthority, next: suspension } =
      await authority.suspendForJointReplacement(
        requestCurrent,
        observed.kind === 'active' ? observed.generation : undefined,
      );
    try {
      if (!requestCurrent()) throw new Error('Settings decision cancelled');
      await input.store.save(input.selection);
    } catch (error) {
      if (previousAuthority && previousCredential) {
        const unchanged = async () =>
          previousCredential.isCurrent() &&
          same(await input.store.load(), prior) &&
          previousCredential.isCurrent();
        await (async () => {
          const held = await authority.reviewPresentationState();
          if (
            held?.kind === 'suspended' &&
            held.generation === suspension.generation &&
            (await unchanged()) &&
            held.current()
          )
            await authority.restore(suspension, previousAuthority, unchanged);
        })().catch(() => undefined);
      }
      throw error;
    }
    return;
  }
  const credential = await settingsConsentCredential(
    input.selection.providerId,
    true,
  );
  if (!credential || !credential.isCurrent())
    throw new Error('Account permission identity unavailable');
  const grants = await settingsConsentRepository();
  await commitSettingsConsent({
    slot: input.slot,
    expectedGeneration,
    authority,
    grants,
    makeGrant: generation => ({
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: {
        ...input.selection,
        recipient: input.recipient,
        authorityGeneration: generation,
        credentialEpoch: credential.epoch,
      },
      permissions: settingsPermissionsForFeature(
        slot,
        input.selection.providerId,
        {
          directPhoto: approved(
            input.reviewedPhotoOption,
            canDiscloseDirectPhoto,
          ),
          analysisPhotos: approved(
            input.reviewedAnalysisPhotoOption,
            canDiscloseAnalysisPhoto,
          ),
          mealRecords: input.reviewedMealRecords === true && recipientMatches,
          selectedFile: approvedFileTransfer,
        },
      ),
    }),
    additionalGrants: generation =>
      input.slot === 'conversation'
        ? settingsSearchGrants(
            {
              ...input.selection,
              recipient: input.recipient,
              authorityGeneration: generation,
              credentialEpoch: credential.epoch,
            },
            input.search,
          )
        : [],
    saveSelection: () => input.store.save(input.selection),
    isSelectionCurrent: async () =>
      same(await input.store.load(), input.selection),
    isPreviousSelectionCurrent: async () =>
      same(await input.store.load(), prior),
    isCredentialCurrent: async () => {
      const value = await settingsConsentCredential(input.selection.providerId);
      return Boolean(
        value &&
        value.epoch === credential.epoch &&
        value.isCurrent() &&
        credential.isCurrent(),
      );
    },
    isRequestCurrent: input.isCurrent,
    signal: input.signal,
  });
}
