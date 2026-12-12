// View-only boundary; actual grant persistence and revocation use dedicated SQLite service tests.
jest.mock('../../../agent/execution/saveModelSettingsConsent', () => ({
  saveModelSettingsConsent: async (input: {
    store: { save(value: unknown): Promise<void> };
    selection: unknown;
  }) => input.store.save(input.selection),
}));
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import ProviderSelectionScreen from '../ProviderSelectionScreen';
import { createAppleSelectionOption } from '../options';
import { providerSelectionText } from '../text';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../../../voiceSettings/VoiceSettingsPanel', () => ({
  VoiceSettingsPanel: () => {
    const { Text } = require('react-native');
    return <Text testID="synthetic-voice-panel">Voice choices</Text>;
  },
}));
const apple = createAppleSelectionOption('available');
const saved = {
  providerId: 'chatgpt-plan:synthetic',
  modelId: 'gpt-synthetic',
};
const store = () => ({
  load: async () => saved,
  save: jest.fn(),
  clear: jest.fn(),
});
const requirements = { inputTypes: ['text'] as const };

it('does not auto-select an alternative when the saved model is missing', async () => {
  const storage = store();
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[apple]}
      requirements={requirements}
      selectionStore={storage}
    />,
  );
  expect(screen.queryByTestId('provider-selection-current')).toBeNull();
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(false);
  expect(
    screen.queryByText(new RegExp(providerSelectionText.unavailableSelection)),
  ).toBeNull();
  expect(storage.clear).not.toHaveBeenCalled();
  expect(storage.save).not.toHaveBeenCalled();
});
it('marks only the exact saved catalog row selected, even when unavailable, without saving', async () => {
  const storage = store();
  const props = {
    presentation: 'settings-provider' as const,
    requirements,
    selectionStore: storage,
  };
  const view = await render(
    <ProviderSelectionScreen {...props} options={[apple]} />,
  );
  const selected = () =>
    screen.getByTestId('provider-option-0').props.accessibilityState.selected;
  expect(selected()).toBe(false);
  const matching = {
    ...apple,
    provider: { ...apple.provider, id: saved.providerId },
    modelId: saved.modelId,
    displayName: 'Synthetic GPT',
    privacyBoundary: 'selected-context-remote' as const,
    availability: { status: 'unavailable' as const, message: 'Unavailable' },
  };
  await view.rerender(
    <ProviderSelectionScreen
      {...props}
      options={[
        {
          ...matching,
          provider: { ...matching.provider, id: 'wrong-account' },
        },
      ]}
    />,
  );
  expect(selected()).toBe(false);
  await view.rerender(
    <ProviderSelectionScreen {...props} options={[matching]} />,
  );
  expect(selected()).toBe(true);
  expect(screen.getByTestId('provider-option-0')).toBeDisabled();
  expect(screen.getByTestId('provider-option-0')).toContainElement(
    screen.getByText('Synthetic GPT'),
  );
  expect(storage.save).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();
});

it('switches accessible tabs and removes the hidden language action surface', async () => {
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[apple]}
      requirements={requirements}
      selectionStore={store()}
    />,
  );
  expect(screen.queryByTestId('synthetic-voice-panel')).toBeNull();
  await fireEvent.press(screen.getByTestId('model-tab-voice'));
  expect(
    screen.getByTestId('model-tab-voice').props.accessibilityState.selected,
  ).toBe(true);
  expect(screen.getByTestId('synthetic-voice-panel')).toBeTruthy();
  expect(screen.queryByTestId('provider-selection-footer')).toBeNull();
  await fireEvent.press(screen.getByTestId('model-tab-language'));
  expect(screen.queryByTestId('provider-selection-current')).toBeNull();
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(false);
  expect(screen.queryByTestId('synthetic-voice-panel')).toBeNull();
});
it('keeps pending confirmation visible and uses neutral card styling', async () => {
  const storage = store();
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[apple]}
      requirements={requirements}
      selectionStore={storage}
    />,
  );
  const card = screen.getByTestId('provider-option-0');
  const before = StyleSheet.flatten(card.props.style);
  await fireEvent.press(card);
  expect(
    StyleSheet.flatten(screen.getByTestId('provider-option-0').props.style),
  ).toEqual(before);
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(true);
  expect(screen.getByTestId('model-tab-voice')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('model-tab-voice'));
  expect(screen.getByTestId('provider-selection-confirm')).toBeTruthy();
  expect(storage.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('provider-selection-cancel'));
  expect(screen.getByTestId('model-tab-voice')).toBeEnabled();
});

it('allows explicit replacement of an unavailable saved model without automatic routing', async () => {
  const storage = store();
  const committed = jest.fn();
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[apple]}
      requirements={requirements}
      selectionStore={storage}
      onSelectionCommitted={committed}
    />,
  );
  expect(committed).not.toHaveBeenCalled();
  const option = screen.getByTestId('provider-option-0');
  expect(option.props.accessibilityRole).toBe('radio');
  await fireEvent.press(option);
  expect(storage.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('provider-selection-cancel'));
  expect(storage.save).not.toHaveBeenCalled();
  expect(screen.queryByTestId('provider-selection-current')).toBeNull();
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(false);
  await fireEvent.press(screen.getByTestId('provider-option-0'));
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  expect(storage.save).not.toHaveBeenCalled();
  await fireEvent.press(
    await screen.findByTestId('inference-disclosure-allow'),
  );
  expect(storage.save).toHaveBeenCalledTimes(1);
  expect(committed).toHaveBeenCalledTimes(1);
  expect(storage.clear).not.toHaveBeenCalled();
});

it('does not present a separate search review on any model tab', async () => {
  const searchPublicWeb = jest.fn();
  const option = {
    ...apple,
    provider: { ...apple.provider, id: saved.providerId, searchPublicWeb },
    modelId: saved.modelId,
    privacyBoundary: 'selected-context-remote' as const,
  };
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[option]}
      requirements={requirements}
      selectionStore={store()}
    />,
  );
  const entry = 'settings-provider-review-web-search';
  expect(screen.queryByTestId(entry)).toBeNull();
  for (const tab of ['calendar', 'voice']) {
    await fireEvent.press(screen.getByTestId('model-tab-' + tab));
    expect(screen.queryByTestId(entry)).toBeNull();
    expect(screen.queryByTestId('settings-consent-web')).toBeNull();
  }
  await fireEvent.press(screen.getByTestId('model-tab-language'));
  expect(screen.queryByTestId(entry)).toBeNull();
  expect(searchPublicWeb).not.toHaveBeenCalled();
});

it('uses the stationary shared glass to animate the measured model tabs', async () => {
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[apple]}
      requirements={requirements}
      selectionStore={store()}
    />,
  );
  const first = { x: 4, y: 4, width: 92, height: 44 };
  const next = { x: 96, y: 4, width: 108, height: 44 };
  const language = screen.getByTestId('model-tab-language');
  const voice = screen.getByTestId('model-tab-voice');
  await fireEvent(language, 'layout', { nativeEvent: { layout: first } });
  await fireEvent(voice, 'layout', { nativeEvent: { layout: next } });
  await fireEvent.press(voice);
  const glass = screen.getByTestId('model-tab-selection-glass', {
    includeHiddenElements: true,
  });
  expect(glass.props.selectionTarget).toMatchObject({
    ...next,
    origin: first,
    animated: true,
  });
  expect(voice.props.accessibilityState.selected).toBe(true);
  expect(language.props.accessibilityState.selected).toBe(false);
});
