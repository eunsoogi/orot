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
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';

beforeEach(() => jest.clearAllMocks());

test('reopens all three tabs with owner-scoped saved choices and read-only catalogs', async () => {
  const { files, listModels, selectionStore, route, replaceCredential } = settingsCatalogFixture();
  const first = await render(route());
  assertFeatureModelSelectLayout('idle');
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() => expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled());
  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  await waitFor(() =>
    expect(systemChoices('conversation-feature-model-model')).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Synthetic saved model' })]),
    ),
  );
  await waitFor(() => expect(files.size).toBeGreaterThan(0));
  await openFeatureModelChoices('calendar', 'OpenAI API');
  await waitFor(() => expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled());
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  await waitFor(() =>
    expect(systemChoices('calendar-feature-model-model')).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'GPT-6 Luna' })]),
    ),
  );
  await first.unmount();
  listModels.mockClear();
  jest.mocked(voiceSettingsStore.discoverModels).mockClear();

  const reopened = await render(route());
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() =>
    expect(systemChoices('conversation-feature-model-model')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Synthetic saved model', checked: true, disabled: true }),
      ]),
    ),
  );
  expect(screen.getByTestId('conversation-feature-model-model')).toHaveProp('accessibilityValue', {
    text: 'Synthetic saved model',
  });
  expect(listModels).not.toHaveBeenCalled();
  listModels.mockResolvedValue(
    providerFailure({
      code: 'provider_unavailable',
      message: 'Offline',
      retryable: true,
    }),
  );
  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  expect(screen.getByTestId('conversation-feature-model-model')).toHaveProp('accessibilityValue', {
    text: 'Synthetic saved model',
  });
  expect(selectionStore.save).not.toHaveBeenCalled();

  await openFeatureModelChoices('calendar', 'OpenAI API');
  await waitFor(() =>
    expect(systemChoices('calendar-feature-model-model')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'GPT-6 Luna', checked: true, disabled: true }),
      ]),
    ),
  );
  expect(screen.getByTestId('calendar-feature-model-model')).toHaveProp('accessibilityValue', {
    text: 'GPT-6 Luna',
  });
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  jest.mocked(voiceSettingsStore.discoverModels).mockRejectedValueOnce(new Error('network'));
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  expect(systemChoices('calendar-feature-model-model')).toEqual(
    expect.arrayContaining([expect.objectContaining({ checked: true, disabled: true })]),
  );
  expect(calendarModelStore.save).not.toHaveBeenCalled();

  await openFeatureModelChoices('voice', 'OpenAI API');
  await waitFor(() =>
    expect(screen.getByTestId('voice-feature-model-tool')).toHaveProp('accessibilityValue', {
      text: 'GPT-6 Sol',
    }),
  );
  expect(systemChoices('voice-feature-model-model')).toEqual(
    expect.arrayContaining([expect.objectContaining({ checked: true, disabled: true })]),
  );
  const voiceCard = within(screen.getByTestId('voice-feature-model'));
  expect(voiceCard.getByTestId('voice-feature-model-model-refresh-lane')).toContainElement(
    voiceCard.getByTestId('voice-model-refresh'),
  );
  expect(voiceCard.queryByRole('radiogroup')).toBeNull();
  expect(voiceCard.getByTestId('live-voice-language')).toHaveProp('accessibilityValue', {
    text: '한국어',
  });
  expect(voiceCard.getByTestId('live-voice-voice')).toHaveProp('accessibilityValue', {
    text: '노을 (한국어)',
  });
  expect(screen.getByTestId('live-voice-language')).toBeDisabled();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  jest.mocked(voiceSettingsStore.discoverModels).mockRejectedValueOnce(new Error('network'));
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  expect(screen.getByTestId('voice-feature-model-tool')).toBeDisabled();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  await act(async () => replaceCredential());
  await waitFor(() => expect(screen.queryByTestId('live-voice-language')).toBeNull());
  expect(
    systemChoices('voice-feature-model-tool').some((choice) => choice.id === 'gpt-6-sol'),
  ).toBe(false);
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  await openFeatureModelChoices('calendar', 'OpenAI API');
  await waitFor(() =>
    expect(
      systemChoices('calendar-feature-model-model').some((choice) => choice.label === 'GPT-6 Luna'),
    ).toBe(false),
  );
  await openFeatureModelChoices('conversation', 'ChatGPT');
  await waitFor(() =>
    expect(
      systemChoices('conversation-feature-model-model').some(
        (choice) => choice.label === 'Synthetic saved model',
      ),
    ).toBe(false),
  );
  expect(selectionStore.save).not.toHaveBeenCalled();
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await reopened.unmount();
});

test('does not mount or cache a Conversation catalog returned for the retired credential', async () => {
  const { files, listModels, route, replaceCredential, selectionStore } = settingsCatalogFixture();
  let release!: (value: unknown) => void;
  listModels.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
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
    systemChoices('conversation-feature-model-model').some(
      (choice) => choice.label === 'Synthetic retired catalog result',
    ),
  ).toBe(false);
  expect(files.size).toBe(0);
  await waitFor(() => expect(refresh()).toBeEnabled());
  await fireEvent.press(refresh());
  await waitFor(() =>
    expect(systemChoices('conversation-feature-model-model')).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Synthetic saved model' })]),
    ),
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
  await waitFor(() => expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled());
  expect(
    systemChoices('conversation-feature-model-model').some(
      (choice) => choice.label === 'Synthetic saved model',
    ),
  ).toBe(false);
  expect(listModels).not.toHaveBeenCalled();
  expect(systemChoices('conversation-feature-model-model').every((row) => !row.checked)).toBe(true);
  await openFeatureModelChoices('calendar', 'OpenAI API');
  await waitFor(() => expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled());
  expect(
    systemChoices('calendar-feature-model-model').some((choice) => choice.label === 'GPT-6 Luna'),
  ).toBe(false);
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  await openFeatureModelChoices('voice', 'OpenAI API');
  await waitFor(() => expect(screen.getByTestId('voice-model-refresh')).toBeEnabled());
  expect(
    systemChoices('voice-feature-model-tool').some((choice) => choice.id === 'gpt-6-sol'),
  ).toBe(false);
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  await chooseSystemOption('voice-feature-model-model', 'GPT-Live-1.1');
  await chooseSystemOption('voice-feature-model-tool', 'GPT-6 Sol');
  expect(screen.getByTestId('voice-settings-save')).toBeEnabled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await first.unmount();
  const reopened = await render(route());
  await openFeatureModelChoices('voice', 'Apple');
  await waitFor(() =>
    expect(systemChoices('voice-feature-model-model')).toEqual(
      expect.arrayContaining([expect.objectContaining({ checked: true })]),
    ),
  );
  expect(
    systemChoices('voice-feature-model-tool').some((choice) => choice.id === 'gpt-6-sol'),
  ).toBe(false);
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await reopened.unmount();
});
