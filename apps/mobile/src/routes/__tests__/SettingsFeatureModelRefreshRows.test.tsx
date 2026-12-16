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
import { StyleSheet, View } from 'react-native';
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
  loadDietClassificationSelection: async () => null,
}));

test.each([320, 760])(
  'feature catalogue at %i pt keeps refresh beside its label without account cards or success copy',
  async width => {
    const { route, listModels, selectionStore } = settingsCatalogFixture();
    await render(<View style={{ width }}>{route()}</View>);
    for (const [feature, family, refreshID] of [
      ['conversation', 'ChatGPT', 'settings-provider-load-models'],
      ['calendar', 'OpenAI API - Decisions', 'calendar-model-refresh'],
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
      const row = feature + '-feature-model-model';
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
      expect(panel.getByTestId(row)).toHaveProp('accessibilityRole', 'button');
      const reload =
        feature === 'calendar' || feature === 'voice'
          ? jest.mocked(voiceSettingsStore.discoverModels)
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
    await openFeatureModelChoices('calendar', 'OpenAI API - Decisions');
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
