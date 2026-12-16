import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockSettingsCatalog';
import { render, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { SettingsAiToolsRoute } from '../SettingsAiToolsRoute';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';

test.each([320, 760])(
  'Feature Models and Tools share section heading and card spacing at %ipt',
  async width => {
    const tools = await render(
      <View style={{ width }}>
        <SettingsAiToolsRoute />
      </View>,
    );
    const toolSection = tools.getByTestId('settings-ai-tools-group-health');
    const toolHeading = within(toolSection).getByRole('header');
    const stackGap = StyleSheet.flatten(
      tools.getByTestId('settings-ai-tools').props.style,
    ).gap;
    const sectionGap = StyleSheet.flatten(toolSection.props.style).gap;
    const headingStyle = StyleSheet.flatten(toolHeading.props.style);
    expect(stackGap).toBeGreaterThan(sectionGap);
    await tools.unmount();

    const { route } = settingsCatalogFixture();
    const models = await render(<View style={{ width }}>{route()}</View>);
    for (const [id, title] of [
      ['conversation', 'modelSettings.featureConversation'],
      ['calendar', 'modelSettings.featureCalendar'],
      ['diet', 'modelSettings.featureDiet'],
      ['menu', 'modelSettings.featureMenu'],
      ['voice', 'modelSettings.featureVoice'],
    ] as const) {
      const section = models.getByTestId('feature-model-section-' + id);
      expect(section.parent).toHaveStyle({ gap: stackGap });
      expect(section).toHaveStyle({ gap: sectionGap, minWidth: 0 });
      expect(
        within(section).getByRole('header', { name: t(title) }),
      ).toHaveStyle(headingStyle);
      expect(
        within(section).getByTestId(id + '-feature-model-provider'),
      ).toBeVisible();
    }
  },
);
