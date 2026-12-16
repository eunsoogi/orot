import '../../../test-support/mocks/liveVoiceRuntime';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { providerCatalogContentInset } from '../../layout/providerSettingsPresentation';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { createLiveVoicePreferenceStore } from '../liveVoicePreferenceStore';
import { VoiceSettingsPanel } from '../VoiceSettingsPanel';
import { voiceSettingsStore } from '../voiceSettingsStore';

jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: {
    load: jest.fn(),
    save: jest.fn(),
    accountStatus: jest.fn(),
    discoverModels: jest.fn(),
    subscribe: jest.fn(() => () => {}),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 1 });
  jest.mocked(voiceSettingsStore.discoverModels).mockResolvedValue({
    revision: 1,
    ids: ['gpt-live-1.1', 'gpt-6-luna'],
  });
});

function preferences() {
  const read = jest.fn(async () => ({
    owner: 'test-owner',
    preferences: { schema: 1, language: 'ko', voice: 'noeul' },
  }));
  const write = jest.fn(async () => {});
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'test-owner',
    read,
    write,
  });
  return { read, write, props: { ready: true, store, authorityRevision: 1 } };
}

test.each([
  ['local', 'apple-system-speech'],
  ['local', ''],
  ['openai-api', 'gpt-realtime-2.1'],
] as const)(
  'only a freshly discovered eligible API catalog displays voice preferences (%s / %s)',
  async (mode, model) => {
    jest
      .mocked(voiceSettingsStore.load)
      .mockResolvedValue({ mode, model, hasApiKey: true });
    const { read, write, props } = preferences();
    const view = await render(<VoiceSettingsPanel livePreferences={props} />);
    await view.findByTestId('voice-model-apple-system-speech');
    expect(view.queryByTestId('voice-current-model')).toBeNull();
    expect(view.queryByTestId('live-voice-language')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('voice-model-refresh'));
    await view.findByTestId('voice-model-gpt-live-1.1');
    await view.findByTestId('live-voice-language');
    expect(view.getByTestId('live-voice-voice')).toBeTruthy();
    await fireEvent.press(view.getByTestId('voice-model-apple-system-speech'));
    expect(view.getByTestId('live-voice-language')).toBeTruthy();
    expect(view.getByTestId('live-voice-voice')).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
    expect(voiceSettingsStore.save).not.toHaveBeenCalled();
    expect(view.getAllByTestId('voice-settings-save')).toHaveLength(1);
  },
);

test('saved Live shows the saved catalog preference, with the adjacent option content inset', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  const { props } = preferences();
  const view = await render(<VoiceSettingsPanel livePreferences={props} />);
  expect(view.queryByTestId('live-voice-preferences')).toBeNull();
  await fireEvent.press(await view.findByTestId('voice-model-refresh'));
  const group = await view.findByTestId('live-voice-preferences');
  const language = view.getByTestId('live-voice-language');
  const button = view.getByRole('button', { name: '목소리 언어' });
  expect(language).toBeTruthy();
  expect(language).toHaveProp('accessibilityValue', { text: '한국어' });
  expect(view.getByTestId('live-voice-voice')).toHaveProp(
    'accessibilityValue',
    {
      text: '노을 (한국어)',
    },
  );
  const pane = view.getByTestId('openai-voice-preferences');
  const shellInset =
    StyleSheet.flatten(pane.parent?.props.style).paddingHorizontal ?? 0;
  const boxInset = StyleSheet.flatten(group.props.style).paddingHorizontal;
  for (const [control, selected] of [
    [button, '한국어'],
    [view.getByTestId('live-voice-voice'), '노을 (한국어)'],
  ] as const) {
    expect(control.props.selector.choices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: selected, checked: true }),
      ]),
    );
    const paint = view.getByText(selected, {
      includeHiddenElements: true,
    }).parent;
    const rowStyle = StyleSheet.flatten(paint?.props.style);
    expect(rowStyle.minHeight).toBe(44);
    expect(shellInset + boxInset + rowStyle.paddingHorizontal).toBe(
      providerCatalogContentInset,
    );
  }
  expect(view.queryByRole('radiogroup')).toBeNull();
  expect(StyleSheet.flatten(group.props.style).paddingBottom).toBe(8);
});

test.each([390, 840])(
  'feature Voice at width %i uses the model rows and native selection without saving',
  async width => {
    const dimensions = {
      window: Dimensions.get('window'),
      screen: Dimensions.get('screen'),
    };
    jest.mocked(voiceSettingsStore.load).mockResolvedValue({
      mode: 'openai-api',
      model: 'gpt-live-1.1',
      hasApiKey: true,
    });
    const { props, write } = preferences();
    await act(() =>
      Dimensions.set({
        window: { ...dimensions.window, width },
        screen: { ...dimensions.screen, width },
      }),
    );
    try {
      const view = await render(
        <VoiceSettingsPanel
          featureSection={{
            active: true,
            disabled: false,
            onEngage: jest.fn(),
          }}
          livePreferences={props}
        />,
      );
      await fireEvent.press(await view.findByTestId('voice-model-refresh'));
      const card = within(await view.findByTestId('voice-feature-model'));
      const fields = [
        'voice-feature-model-provider',
        'voice-feature-model-model',
        'live-voice-language',
        'live-voice-voice',
      ];
      for (const id of fields)
        expect(
          card.getByTestId(id).props.selector.choices.length,
        ).toBeGreaterThan(0);
      const row = (id: string) => card.getByTestId(id + '-row');
      const rowStyle = (id: string) => StyleSheet.flatten(row(id).props.style);
      expect(rowStyle('live-voice-language')).toEqual(
        rowStyle('voice-feature-model-provider'),
      );
      expect(rowStyle('live-voice-voice')).toEqual(
        rowStyle('voice-feature-model-model'),
      );
      expect(rowStyle('live-voice-language').minHeight).toBe(44);
      expect(
        StyleSheet.flatten(
          card.getByTestId('live-voice-preferences').props.style,
        ),
      ).toBeUndefined();
      const dividers = (id: string) =>
        within(row(id).parent!).queryAllByTestId('settings-row-divider', {
          includeHiddenElements: true,
        });
      expect(dividers('live-voice-language')).toHaveLength(1);
      expect(dividers('live-voice-voice')).toHaveLength(0);
      await chooseSystemOption('live-voice-language', '영어');
      expect(
        systemChoices('live-voice-voice').map(choice => choice.id),
      ).toContain('quartz');
      expect(
        systemChoices('live-voice-voice').map(choice => choice.id),
      ).not.toContain('noeul');
      await chooseSystemOption('live-voice-voice', 'Quartz (호주 영어)');
      expect(card.getByTestId('live-voice-voice')).toHaveProp(
        'accessibilityValue',
        { text: 'Quartz (호주 영어)' },
      );
      expect(write).not.toHaveBeenCalled();
      expect(voiceSettingsStore.save).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      await act(() => Dimensions.set(dimensions));
    }
  },
);
