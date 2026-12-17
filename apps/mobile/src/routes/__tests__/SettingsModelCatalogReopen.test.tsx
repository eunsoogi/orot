import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { assertFeatureModelSelectLayout } from '../testSupport/assertFeatureModelSelectLayout';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';
import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockSettingsCatalog';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { providerSelectionText } from '../../providers/selection/text';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';
const conversationModel = 'conversation-feature-model-model';
const calendarModel = 'calendar-feature-model-model';
const voiceModel = 'voice-feature-model-model';
const voiceTool = 'voice-feature-model-tool';
function expectValue(
  queries: Pick<typeof screen, 'getByTestId'>,
  testID: string,
  text: string,
) {
  expect(queries.getByTestId(testID)).toHaveProp('accessibilityValue', {
    text,
  });
}
function choice(testID: string, label: string) {
  return systemChoices(testID).find(item => item.label === label);
}
function expectMenuOption(
  testID: string,
  fields: { label?: string; checked?: boolean; disabled?: boolean },
) {
  expect(systemChoices(testID)).toEqual(
    expect.arrayContaining([expect.objectContaining(fields)]),
  );
}
beforeEach(() => jest.clearAllMocks());
test('reopens all three tabs with owner-scoped saved choices and read-only model catalogs', async () => {
  const { files, listModels, selectionStore, route, replaceCredential } =
    settingsCatalogFixture();
  const first = await render(route());
  assertFeatureModelSelectLayout('idle');
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() =>
    expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  await waitFor(() =>
    expectMenuOption(conversationModel, { label: 'Synthetic saved model' }),
  );
  await waitFor(() => expect(files.size).toBeGreaterThan(0));
  await openFeatureModelChoices('calendar', 'OpenAI API (Decisions)');
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  await waitFor(() => expectMenuOption(calendarModel, { label: 'GPT-6 Luna' }));
  await first.unmount();
  listModels.mockClear();
  jest.mocked(voiceSettingsStore.discoverModels).mockClear();
  const reopened = await render(route());
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() =>
    expectMenuOption(conversationModel, {
      label: 'Synthetic saved model',
      checked: true,
      disabled: true,
    }),
  );
  expectValue(screen, conversationModel, 'Synthetic saved model');
  expect(listModels).not.toHaveBeenCalled();
  listModels.mockResolvedValue(
    providerFailure({
      code: 'provider_unavailable',
      message: 'Offline',
      retryable: true,
    }),
  );
  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  expect(
    await screen.findByText(providerSelectionText.chatGPTModelsUnavailable),
  ).toBeVisible();
  expectValue(screen, conversationModel, 'Synthetic saved model');
  expect(selectionStore.save).not.toHaveBeenCalled();
  await openFeatureModelChoices('calendar', 'OpenAI API (Decisions)');
  await waitFor(() =>
    expectMenuOption(calendarModel, {
      label: 'GPT-6 Luna',
      checked: true,
      disabled: true,
    }),
  );
  expectValue(screen, calendarModel, 'GPT-6 Luna');
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  jest
    .mocked(voiceSettingsStore.discoverModels)
    .mockRejectedValueOnce(new Error('network'));
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  expectMenuOption(calendarModel, { checked: true, disabled: true });
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  await openFeatureModelChoices('voice', 'OpenAI API');
  await waitFor(() => expectValue(screen, voiceTool, 'GPT-6 Sol'));
  expectMenuOption(voiceModel, { checked: true, disabled: true });
  const voiceCard = within(screen.getByTestId('voice-feature-model'));
  expect(
    voiceCard.getByTestId('voice-feature-model-provider-refresh-lane'),
  ).toContainElement(voiceCard.getByTestId('voice-model-refresh'));
  expect(voiceCard.queryByRole('radiogroup')).toBeNull();
  await waitFor(() => {
    expectValue(voiceCard, 'live-voice-language', '한국어');
    expectValue(voiceCard, 'live-voice-voice', '노을 (한국어)');
    expect(screen.getByTestId('live-voice-language')).toBeEnabled();
    expect(screen.getByTestId('live-voice-voice')).toBeEnabled();
  });
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  jest
    .mocked(voiceSettingsStore.discoverModels)
    .mockRejectedValueOnce(new Error('network'));
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  expect(
    await screen.findByText(t('modelSettings.networkError')),
  ).toBeVisible();
  expect(screen.getByTestId(voiceTool)).toBeDisabled();
  expect(screen.getByTestId('live-voice-language')).toBeEnabled();
  expect(screen.getByTestId('live-voice-voice')).toBeEnabled();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  await act(async () => replaceCredential());
  await waitFor(() => {
    for (const id of ['live-voice-language', 'live-voice-voice']) {
      expect(screen.getByTestId(id)).toBeDisabled();
      expectValue(screen, id, t('modelSettings.featureNotSelected'));
      expect(systemChoices(id)).toEqual([]);
    }
  });
  expect(
    systemChoices(voiceTool).find(item => item.id === 'gpt-6-sol'),
  ).toBeUndefined();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  await openFeatureModelChoices('calendar', 'OpenAI API (Decisions)');
  await waitFor(() =>
    expect(choice(calendarModel, 'GPT-6 Luna')).toBeUndefined(),
  );
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() =>
    expect(choice(conversationModel, 'Synthetic saved model')).toBeUndefined(),
  );
  expect(selectionStore.save).not.toHaveBeenCalled();
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await reopened.unmount();
});

test('does not mount or cache a Conversation catalog returned for the retired credential', async () => {
  const { files, listModels, route, replaceCredential, selectionStore } =
    settingsCatalogFixture();
  let release!: (value: unknown) => void;
  listModels.mockImplementationOnce(
    () => new Promise(resolve => (release = resolve)),
  );
  await render(route());
  await openFeatureModelChoices('conversation', 'ChatGPT');
  const refresh = () => screen.getByTestId('settings-provider-load-models');
  await waitFor(() => expect(refresh()).toBeEnabled());
  const pending = fireEvent.press(refresh());
  await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
  await act(async () => replaceCredential());
  await act(async () =>
    release(
      providerSuccess([
        {
          slug: 'retired-model',
          displayName: 'Synthetic retired catalog result',
        },
      ]),
    ),
  );
  await pending;
  expect(
    choice(conversationModel, 'Synthetic retired catalog result'),
  ).toBeUndefined();
  expect(files.size).toBe(0);
  await waitFor(() => expect(refresh()).toBeEnabled());
  await fireEvent.press(refresh());
  await waitFor(() =>
    expectMenuOption(conversationModel, { label: 'Synthetic saved model' }),
  );
  expect(selectionStore.save).not.toHaveBeenCalled();
});

test('starts without cached choices and does not restore an unsaved voice draft', async () => {
  const { route, selectionStore, listModels } = settingsCatalogFixture();
  selectionStore.load.mockImplementation(async () => null as never);
  jest.mocked(calendarModelStore.load).mockResolvedValue(null);
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.loadDisplayModelCatalog).mockResolvedValue([]);
  const first = await render(route());
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() =>
    expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled(),
  );
  expect(choice(conversationModel, 'Synthetic saved model')).toBeUndefined();
  expect(listModels).not.toHaveBeenCalled();
  expect(systemChoices(conversationModel).every(row => !row.checked)).toBe(
    true,
  );
  await openFeatureModelChoices('calendar', 'OpenAI API (Decisions)');
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  expect(choice(calendarModel, 'GPT-6 Luna')).toBeUndefined();
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  await openFeatureModelChoices('voice', 'OpenAI API');
  await waitFor(() =>
    expect(screen.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  expect(
    systemChoices(voiceTool).find(item => item.id === 'gpt-6-sol'),
  ).toBeUndefined();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  await chooseSystemOption(voiceModel, 'GPT-Live-1.1');
  await chooseSystemOption(voiceTool, 'GPT-6 Sol');
  expect(screen.getByTestId('voice-settings-save')).toBeEnabled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await first.unmount();
  const reopened = await render(route());
  await openFeatureModelChoices('voice', 'Apple');
  await waitFor(() => expectMenuOption(voiceModel, { checked: true }));
  expect(
    systemChoices(voiceTool).find(item => item.id === 'gpt-6-sol'),
  ).toBeUndefined();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await reopened.unmount();
});
