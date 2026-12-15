import { StyleSheet, View } from 'react-native';
import type { ConversationToolCatalogEntry } from '../aiFeatures/integration/conversationToolCatalog';
import { t } from '../i18n';
import { AppPill } from '../layout/AppPill';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { SettingsListRowFrame } from './SettingsListRowFrame';
import { settingsSubsectionStyles } from './SettingsSubsection';
import {
  settingsAiToolPills,
  settingsAiToolSpokenRoutes,
} from './settingsAiToolRowPresentation';

/**
 * One informational row of Settings > AI tools. Nothing in it is actionable,
 * so VoiceOver reads it as a single element: name, purpose, then every
 * route's state in words. The pills under the description are plain text
 * inside that element and take no focus of their own.
 */
export function SettingsAiToolRow({
  tool,
  last,
}: {
  readonly tool: ConversationToolCatalogEntry;
  readonly last: boolean;
}) {
  const name = t(`settings.aiTools.tool.${tool.copyKey}.name`);
  const description = t(`settings.aiTools.tool.${tool.copyKey}.description`);
  return (
    <SettingsListRowFrame
      accessible
      accessibilityLabel={t('settings.aiTools.rowLabel', {
        name,
        description,
        routes: settingsAiToolSpokenRoutes(tool),
      })}
      last={last}
      style={styles.row}
      testID={`settings-ai-tool-${tool.copyKey}`}
    >
      <Text style={settingsSubsectionStyles.rowTitle}>{name}</Text>
      <Text style={styles.caption}>{description}</Text>
      <View
        style={styles.pills}
        testID={`settings-ai-tool-${tool.copyKey}-pills`}
      >
        {settingsAiToolPills(tool).map(pill => (
          <AppPill key={pill.key} label={pill.label} tone={pill.tone} />
        ))}
      </View>
    </SettingsListRowFrame>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: appSpacing.tight,
    paddingVertical: appSpacing.md,
  },
  caption: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  // No fixed height: at large text sizes pills move to further lines and the
  // row grows with them.
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.tight },
});
