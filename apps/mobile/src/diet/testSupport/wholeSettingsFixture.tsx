import { mealPhotoSettingsFixture } from './mealPhotoSettingsFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button } from 'react-native';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { readSettingsVoicePairSelection } from '../../storage/settingsVoicePairSelection';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { initialPreferences } from '../../voiceSettings/liveVoicePreferences';
import { useOpenAiVoicePairSave } from '../../voiceSettings/useOpenAiVoicePairSave';
import { voicePairCovered } from '../../voiceSettings/voicePairConsentPart';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import { saveModelsAs } from './modelSettingsPage';

const mockVoicePair: {
  database?: Parameters<typeof readSettingsVoicePairSelection>[0];
} = {};
// The production store, with its database import replaced by the shared test database.
jest.mock('../../voiceSettings/voiceSettingsStore', () => {
  const { createVoiceSettingsStore } =
    require('../../voiceSettings/createVoiceSettingsStore') as typeof import('../../voiceSettings/createVoiceSettingsStore');
  const identity =
    require('../../voiceSettings/voiceConsentIdentity') as typeof import('../../voiceSettings/voiceConsentIdentity');
  const authorities = () =>
    require('../../voiceSettings/voicePairAuthorities') as typeof import('../../voiceSettings/voicePairAuthorities');
  return {
    voiceSettingsStore: createVoiceSettingsStore({
      service: 'synthetic-voice-settings',
      beginSettingsMutation: identity.beginVoiceSettingsMutation,
      beginCredentialMutation: () => identity.apiCredentialMutation.begin(),
      readVoicePairActive: pair =>
        authorities().currentVoicePairAuthorities(pair),
      readVoicePairToolsOff: () => authorities().voicePairToolsTurnedOff(),
      readVoicePairSelection: async () =>
        mockVoicePair.database
          ? (
              jest.requireActual(
                '../../storage/settingsVoicePairSelection',
              ) as typeof import('../../storage/settingsVoicePairSelection')
            ).readSettingsVoicePairSelection(mockVoicePair.database)
          : null,
    }),
  };
});

type ToolModel = 'gpt-6-sol' | 'gpt-6-luna';
const voiceCatalog = [liveVoiceModelId, 'gpt-6-sol', 'gpt-6-luna'];

function VoiceSave(props: {
  readonly revision: number;
  readonly toolModel: ToolModel;
  readonly saved: () => void;
}) {
  const save = useOpenAiVoicePairSave({
    active: true,
    pair: {
      speechModel: liveVoiceModelId,
      backendModel: props.toolModel,
      accountRevision: props.revision,
    },
    preferences: initialPreferences,
    covered: voicePairCovered,
    store: voiceSettingsStore,
    onSaved: props.saved,
    onUnavailable: () => {
      throw new Error('Voice pair was not published');
    },
  });
  return (
    <>
      <Button
        title="Save voice"
        onPress={() => {
          save.save();
        }}
      />
      {save.disclosureSheet}
    </>
  );
}

/** Every section of the model settings with a saved outside model, each through its
 * production store: Conversation, calendar, day sorting, menus, and voice with tools. */
export async function wholeSettingsFixture() {
  const f = await mealPhotoSettingsFixture();
  mockVoicePair.database = f.database as never;
  const catalog = jest
    .spyOn(voiceSettingsStore, 'loadMenuResponsesCatalogProof')
    .mockImplementation(async revision => ({
      ids: voiceCatalog,
      isCurrent: id =>
        voiceSettingsStore.accountRevisionMatches(revision) &&
        voiceCatalog.includes(id),
      shutdownDate: () => undefined,
    }));

  /** Presses the save of the voice section; `saved` reports it. */
  async function pressVoiceSave(toolModel: ToolModel = 'gpt-6-sol') {
    const { revision } = await voiceSettingsStore.accountStatus();
    const saved = jest.fn();
    const view = await render(
      <VoiceSave revision={revision} saved={saved} toolModel={toolModel} />,
    );
    await fireEvent.press(screen.getByText('Save voice'));
    return { view, saved };
  }
  /** Leaves saved models without any consent, as after withdrawing all of them. */
  async function withoutConsents(
    claude: ProviderSelectionOption,
    gemini: ProviderSelectionOption,
  ) {
    await voiceSettingsStore.setAccountKey('synthetic');
    const { view, saved } = await pressVoiceSave();
    await agreeOnDisclosureSheet();
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    await view.unmount();
    await saveModelsAs(claude, providerSelectionStore, calendarModelStore);
    await saveModelsAs(claude, dietClassificationModelStore);
    await saveModelsAs(gemini, mealMenuClassificationModelStore);
    await resetInferenceConsentReceipts();
  }
  const grant = (slot: Parameters<typeof f.grants.read>[0]) =>
    f.grants.read(slot);
  return {
    ...f,
    pressVoiceSave,
    withoutConsents,
    /** The database refuses the consent of one slot until `acceptGrants`. */
    refuseGrant: (slot: 'conversation' | 'calendar') =>
      f.database.execute(
        `CREATE TRIGGER refuse_grant BEFORE INSERT ON settings_inference_grants
         WHEN NEW.slot = '${slot}'
         BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
      ),
    acceptGrants: () => f.database.execute('DROP TRIGGER refuse_grant'),
    /** The recipient of the stored consent of each saved model. */
    async stored() {
      const slots = [
        'conversation',
        'calendar',
        'voice',
        'voice-responses',
      ] as const;
      const { rows } = await f.database.execute(
        'SELECT * FROM inference_consent_receipts',
      );
      return {
        ...Object.fromEntries(
          await Promise.all(
            slots.map(
              async slot =>
                [
                  slot,
                  (await grant(slot))?.identity.recipient ?? null,
                ] as const,
            ),
          ),
        ),
        literature:
          (await f.grants.read('conversation', 'medical-search'))?.identity
            .recipient ?? null,
        photos: rows.length,
      };
    },
    end() {
      catalog.mockRestore();
      f.end();
    },
  };
}
