import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { resolveCalendarModel } from '../../calendarModelSettings/resolveCalendarModel';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { reviewOtherMealPhotos } from '../../diet/mealPhotoSettingsConsent';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { sameSelection } from '../../providers/selection/savedSelectionRecord';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionStore,
} from '../../providers/selection/types';
import { voicePairConsentPart } from '../../voiceSettings/voicePairConsentPart';
import { alreadyApprovedModelSettings } from './alreadyApprovedModelSettings';
import { canDiscloseAnalysisPhoto } from './analysisPhotoScope';
import { mealRecordPermissions } from './conversationSettingsPermissions';
import { canDiscloseDirectPhoto } from './directPhotoConsentScope';
import { readMealRecordGrant } from './mealRecordGrant';
import { disclosureFor } from './modelSettingsDisclosure';
import { saveModelSettingsConsent } from './saveModelSettingsConsent';
import { disclosedFileTransfer } from './selectedFileConsentScope';
import { productionSettingsConsentReadServices as services } from './SettingsConsentReadServices';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import type { ConsentPart, ModelSettingsSection } from './unifiedConsent';

export interface RemainingConsentsInput {
  /** The section that is being saved; it asks for its own model itself. */
  readonly saving: ModelSettingsSection | null;
  /** The model being saved, when it can receive meal photos itself. */
  readonly confirmed?: ProviderSelection;
  /** The calendar model is already part of the consent of the Conversation model. */
  readonly calendarJoined?: boolean;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}

/** The consent belongs to a choice that is saved already. It never writes that choice, and
 * it is not stored when another one was saved in the meantime. */
const savedAs = (
  store: ProviderSelectionStore,
  selection: ProviderSelection,
): ProviderSelectionStore => ({
  load: () => store.load(),
  clear: () => Promise.reject(new Error('Saved choice is read-only')),
  async save() {
    if (!sameSelection(await store.load(), selection))
      throw new Error('Saved choice changed');
  },
});

/** The scopes that a save of this Conversation model discloses and grants. */
const conversationScopes = (option: ProviderSelectionOption) => ({
  search: { medical: true, web: Boolean(option.provider.searchPublicWeb) },
  directPhoto: canDiscloseDirectPhoto(option),
  analysisPhotos: canDiscloseAnalysisPhoto(option),
  selectedFile: disclosedFileTransfer(option),
});

async function conversationPart({
  signal,
  isCurrent,
}: RemainingConsentsInput): Promise<ConsentPart | null> {
  const saved = await resolveSelectedAiProvider();
  if (saved.status !== 'ready') return null;
  const { option, selection } = saved;
  const { search, ...reviewed } = conversationScopes(option);
  const meals = await readMealRecordGrant(services, selection, signal);
  // The switch in the diet settings owns this one. It is kept, never offered here.
  const mealRecords =
    meals?.permissions.length === mealRecordPermissions.length;
  const summary = disclosureFor(
    'conversation',
    option,
    search,
    undefined,
    reviewed.directPhoto,
    { ...reviewed, mealRecords },
  );
  const recipient = settingsConsentRecipient(selection.providerId);
  if (!summary || !recipient) return null;
  return {
    section: 'conversation',
    summary,
    missing: !(await alreadyApprovedModelSettings({
      services,
      slot: 'conversation',
      option,
      search,
      photoDisclosed: reviewed.directPhoto,
      mealRecords,
      selectedFileDisclosed: reviewed.selectedFile !== undefined,
      signal,
      isCurrent,
    })),
    grant: current =>
      saveModelSettingsConsent({
        slot: 'conversation',
        search,
        ...(reviewed.directPhoto && { reviewedPhotoOption: option }),
        ...(reviewed.analysisPhotos && { reviewedAnalysisPhotoOption: option }),
        ...(reviewed.selectedFile && { reviewedSelectedFileOption: option }),
        ...(mealRecords && {
          reviewedMealRecords: true as const,
          mealGeneration: meals?.generation,
        }),
        selection,
        recipient,
        remote: saved.remoteProcessing,
        store: savedAs(providerSelectionStore, selection),
        signal,
        isCurrent: current,
      }),
  };
}

async function calendarPart({
  signal,
  isCurrent,
}: RemainingConsentsInput): Promise<ConsentPart | null> {
  const saved = await resolveCalendarModel();
  if (saved.status !== 'ready') return null;
  const { option, selection } = saved;
  const summary = disclosureFor(
    'calendar',
    option,
    undefined,
    undefined,
    false,
  );
  const recipient = settingsConsentRecipient(selection.providerId);
  if (!summary || !recipient) return null;
  return {
    section: 'calendar',
    summary,
    missing: !(await alreadyApprovedModelSettings({
      services,
      slot: 'calendar',
      option,
      signal,
      isCurrent,
    })),
    grant: current =>
      saveModelSettingsConsent({
        slot: 'calendar',
        selection,
        recipient,
        remote: saved.remoteProcessing,
        store: savedAs(calendarModelStore, selection),
        signal,
        isCurrent: current,
      }),
  };
}

/**
 * What the saved models of the other sections send out, for the one consent of a save.
 * A model that cannot be read or used now is not named. Nothing is sent to it without
 * its own consent, and a later save asks for it.
 */
export async function remainingConsents(
  input: RemainingConsentsInput,
): Promise<readonly ConsentPart[]> {
  const { saving, calendarJoined, confirmed = null } = input;
  const parts = await Promise.all(
    [
      saving !== 'conversation' && (() => conversationPart(input)),
      saving !== 'calendar' && !calendarJoined && (() => calendarPart(input)),
      () => reviewOtherMealPhotos(saving, confirmed),
      saving !== 'voice' && (() => voicePairConsentPart(input.signal)),
    ].map(async read =>
      read
        ? await (async (): Promise<
            ConsentPart | readonly ConsentPart[] | null
          > => read())().catch(() => null)
        : null,
    ),
  );
  return parts.flatMap(part => part ?? []);
}
