import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockSettingsCatalog';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, StyleSheet, View } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { loadDietClassificationSelection } from '../../diet/dietClassificationModel';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { t } from '../../i18n';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';

jest.mock('../../diet/dietClassificationModel', () => ({
  ...jest.requireActual('../../diet/dietClassificationModel'),
  loadDietClassificationSelection: jest.fn(async () => null),
}));

test.each([320, 760])(
  'feature catalogue at %i pt keeps refresh beside its label without account cards or success copy',
  async width => {
    const { route, listModels, selectionStore } = settingsCatalogFixture();
    await render(<View style={{ width }}>{route()}</View>);
    for (const [feature, family, refreshID] of [
      ['conversation', 'ChatGPT', 'settings-provider-load-models'],
      ['calendar', 'OpenAI API (Decisions)', 'calendar-model-refresh'],
      ['diet', 'ChatGPT', 'settings-provider-load-models'],
      ['voice', 'OpenAI API', 'voice-model-refresh'],
    ] as const) {
      await waitFor(() =>
        expect(
          screen.getByTestId(feature + '-feature-model-provider'),
        ).toBeEnabled(),
      );
      await openFeatureModelChoices(feature, family);
      const providers = systemChoices(feature + '-feature-model-provider');
      expect(providers.map(option => option.label)).toEqual(
        providers
          .map(option => option.label)
          .slice()
          .sort(),
      );
      expect(
        providers.filter(option => option.checked).map(option => option.label),
      ).toEqual([family]);
      const panel = within(
        screen.getByTestId('feature-model-section-' + feature),
      );
      expect(panel.queryByTestId('chatgpt-account-setup')).toBeNull();
      expect(
        panel.queryByTestId('settings-provider-manage-accounts'),
      ).toBeNull();
      const row = feature + '-feature-model-provider';
      const model = feature + '-feature-model-model';
      expect(panel.queryByTestId(model + '-refresh-lane')).toBeNull();
      const layout = panel.getByTestId(row + '-row');
      const lane = panel.getByTestId(row + '-refresh-lane');
      expect(
        layout.children
          .filter(child => typeof child !== 'string')
          .map(child => child.props.testID),
      ).toEqual([row, row + '-label', row + '-refresh-lane', row + '-value']);
      expect(StyleSheet.flatten(layout.props.style)).toMatchObject({
        minHeight: 44,
      });
      const refresh = panel.getByTestId(refreshID);
      expect(StyleSheet.flatten(refresh.props.style)).toMatchObject({
        width: 44,
        height: 44,
      });
      expect(lane).toContainElement(refresh);
      expect(lane).toHaveProp('pointerEvents', 'box-none');
      expect(StyleSheet.flatten(lane.props.style)).toMatchObject({
        marginLeft: appSpacing.micro,
      });
      const icon = refresh.children.find(
        child =>
          typeof child !== 'string' &&
          child.props.symbolName === 'arrow.triangle.2.circlepath',
      );
      expect(icon && typeof icon !== 'string' && icon.props.tintColor).toEqual(
        appColors.secondary,
      );
      if (feature === 'voice') {
        expect(panel.getByTestId('voice-feature-model-tool')).toBeVisible();
        expect(
          panel.queryByTestId('voice-feature-model-tool-refresh-lane'),
        ).toBeNull();
      }
      expect(panel.getByTestId(row)).toHaveProp('accessibilityRole', 'button');
      expect(panel.getByTestId(model)).toHaveProp(
        'accessibilityRole',
        'button',
      );
      expect(
        panel.getByTestId(row + '-value', { includeHiddenElements: true }).props
          .style,
      ).toEqual(
        panel.getByTestId(model + '-value', { includeHiddenElements: true })
          .props.style,
      );
      const reload =
        feature === 'calendar' || feature === 'voice'
          ? jest.mocked(voiceSettingsStore.refreshMenuResponsesCatalog)
          : listModels;
      const before = reload.mock.calls.length;
      await fireEvent.press(refresh);
      await waitFor(() => expect(reload.mock.calls.length).toBe(before + 1));
      await waitFor(() => expect(panel.getByTestId(refreshID)).toBeEnabled());
      expect(panel.queryByTestId('chatgpt-account-setup')).toBeNull();
      expect(panel.queryByText(t('modelSettings.modelListNotice'))).toBeNull();
      expect(
        panel.queryByText(t('modelSettings.refreshAccountModels')),
      ).toBeNull();
    }
    await openFeatureModelChoices('calendar', 'OpenAI API (Decisions)');
    await chooseSystemOption('calendar-feature-model-model', 'GPT-6 Luna');
    const calendar = within(
      screen.getByTestId('feature-model-section-calendar'),
    );
    expect(calendar.queryByText(t('modelSettings.apiUsageCost'))).toBeNull();
    expect(
      calendar.queryByTestId('provider-selection-confirmation'),
    ).toBeNull();
    expect(screen.getByTestId('provider-selection-confirm')).toBeEnabled();
    expect(selectionStore.save).not.toHaveBeenCalled();
  },
);

test('passive model and account-read failures fail closed without a footer or unrequested alert', async () => {
  const { route, selectionStore, listModels } = settingsCatalogFixture();
  jest.mocked(voiceSettingsStore.refreshMenuResponsesCatalog).mockClear();
  const failed = new Error('Synthetic account read failure.');
  jest.mocked(calendarModelStore.load).mockRejectedValueOnce(failed);
  jest.mocked(loadDietClassificationSelection).mockRejectedValueOnce(failed);
  jest.mocked(voiceSettingsStore.accountStatus).mockRejectedValue(failed);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const mounted = await render(route());
    await waitFor(() => {
      expect(
        screen.getByTestId('calendar-feature-model-provider'),
      ).toBeDisabled();
      expect(screen.getByTestId('diet-feature-model-provider')).toBeDisabled();
      expect(voiceSettingsStore.accountStatus).toHaveBeenCalled();
      expect(screen.getByTestId('voice-feature-model-tool')).toBeDisabled();
      for (const id of ['live-voice-language', 'live-voice-voice']) {
        const row = screen.getByTestId(id);
        expect(row).toBeDisabled();
        expect(row).toHaveProp('accessibilityValue', {
          text: t('modelSettings.featureNotSelected'),
        });
        expect(systemChoices(id)).toEqual([]);
      }
    });
    expect(screen.queryAllByText(t('modelSettings.accountReadFailed'))).toEqual(
      [],
    );
    expect(screen.queryByTestId('voice-model-refresh')).toBeNull();
    expect(screen.queryByTestId('calendar-model-refresh')).toBeNull();
    expect(screen.queryByTestId('provider-selection-confirm')).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    expect(listModels).not.toHaveBeenCalled();
    expect(
      voiceSettingsStore.refreshMenuResponsesCatalog,
    ).not.toHaveBeenCalled();
    expect(selectionStore.save).not.toHaveBeenCalled();
    await mounted.unmount();
  } finally {
    alert.mockRestore();
  }
});

test.each([false, true])(
  'Apple Voice always has disabled neutral preference rows (connected=%p)',
  async connected => {
    const { route } = settingsCatalogFixture();
    jest.mocked(voiceSettingsStore.refreshMenuResponsesCatalog).mockClear();
    jest.mocked(voiceSettingsStore.load).mockResolvedValue({
      mode: 'local',
      model: 'apple-system-speech',
      hasApiKey: connected,
    });
    jest
      .mocked(voiceSettingsStore.accountStatus)
      .mockResolvedValue({ connected, revision: 1 });
    const view = await render(route());
    const voice = within(screen.getByTestId('feature-model-section-voice'));
    await waitFor(() =>
      expect(voice.getByTestId('voice-feature-model-model')).toHaveProp(
        'accessibilityValue',
        { text: t('modelSettings.appleVoice') },
      ),
    );
    for (const id of ['live-voice-language', 'live-voice-voice']) {
      const selector = voice.getByTestId(id);
      expect(selector).toBeDisabled();
      expect(selector).toHaveProp('accessibilityValue', {
        text: t('modelSettings.featureNotSelected'),
      });
      expect(systemChoices(id)).toEqual([]);
    }
    expect(voice.queryByTestId('voice-model-refresh')).toBeNull();
    expect(
      voiceSettingsStore.refreshMenuResponsesCatalog,
    ).not.toHaveBeenCalled();
    expect(voiceSettingsStore.save).not.toHaveBeenCalled();
    await view.unmount();
  },
);
