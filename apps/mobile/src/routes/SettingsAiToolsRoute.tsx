import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import {
  conversationToolCatalog,
  type ConversationToolCatalogEntry,
  type ConversationToolRouteState,
} from '../aiFeatures/integration/conversationToolCatalog';
import { SettingsListRowFrame } from './SettingsListRowFrame';
import {
  SettingsSubsection,
  settingsSubsectionStyles,
} from './SettingsSubsection';

const stateLabel = (state: ConversationToolRouteState) =>
  t(`settings.aiTools.state.${state}`);

/**
 * Settings > AI tools: a read-only view of what the assistant can use in
 * ordinary chat and in a Live call. The catalog is projected from the
 * canonical tool registration, so this screen owns no tool list and no
 * control; it never runs a tool or reads personal records.
 */
export function SettingsAiToolsRoute() {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const catalog = useMemo(() => conversationToolCatalog(), []);
  return (
    <NavigationRouteScrollView testID="settings-ai-tools-scroll">
      <AdaptiveColumns
        routeKey="settings-ai-tools"
        testID="settings-ai-tools-layout"
        primary={
          <View style={styles.content} testID="settings-ai-tools">
            <PageHeading testID="settings-ai-tools-title">
              {t('settings.aiTools')}
            </PageHeading>
            <Text style={styles.intro}>{t('settings.aiTools.intro')}</Text>
            {catalog.liveUnavailable > 0 ? (
              // Both counts come from the rows; only pending tools are
              // described as coming to Live.
              <Text style={styles.intro} testID="settings-ai-tools-live-gap">
                {t('settings.aiTools.liveGap', {
                  count: catalog.liveUnavailable,
                })}
                {catalog.livePending > 0
                  ? ` ${t('settings.aiTools.livePending', {
                      count: catalog.livePending,
                    })}`
                  : null}
              </Text>
            ) : null}
            {catalog.groups.map(({ group, tools }) => (
              <SettingsSubsection
                key={group}
                title={t(`settings.aiTools.group.${group}`)}
                testID={`settings-ai-tools-group-${group}`}
              >
                <View style={settingsSubsectionStyles.card}>
                  {tools.map((tool, index) => (
                    <SettingsAiToolRow
                      key={tool.copyKey}
                      tool={tool}
                      last={index === tools.length - 1}
                    />
                  ))}
                </View>
              </SettingsSubsection>
            ))}
          </View>
        }
      />
    </NavigationRouteScrollView>
  );
}

/** One informational row; VoiceOver reads the name, purpose and both route
 * states as a single element because nothing in it is actionable. */
function SettingsAiToolRow({
  tool,
  last,
}: {
  readonly tool: ConversationToolCatalogEntry;
  readonly last: boolean;
}) {
  const name = t(`settings.aiTools.tool.${tool.copyKey}.name`);
  const description = t(`settings.aiTools.tool.${tool.copyKey}.description`);
  const text = stateLabel(tool.text);
  const live = stateLabel(tool.live);
  return (
    <SettingsListRowFrame
      accessible
      accessibilityLabel={t('settings.aiTools.rowLabel', {
        name,
        description,
        text,
        live,
      })}
      last={last}
      style={styles.row}
      testID={`settings-ai-tool-${tool.copyKey}`}
    >
      <Text style={settingsSubsectionStyles.rowTitle}>{name}</Text>
      <Text style={styles.caption}>{description}</Text>
      <View style={styles.routes}>
        <Text style={styles.route}>
          {`${t('settings.aiTools.route.text')} · ${text}`}
        </Text>
        <Text
          style={[styles.route, tool.live !== 'available' && styles.limited]}
        >
          {`${t('settings.aiTools.route.live')} · ${live}`}
        </Text>
      </View>
    </SettingsListRowFrame>
  );
}

const styles = StyleSheet.create({
  content: {
    // The AdaptiveColumns lane already excludes space reserved by navigation.
    width: '100%',
    minWidth: 0,
    gap: appSpacing.xl,
    ...settingsPageStyles.inset,
    paddingBottom: 28 - NAVIGATION_CONTENT_GAP,
  },
  intro: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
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
  routes: { flexDirection: 'row', flexWrap: 'wrap', columnGap: appSpacing.md },
  route: { color: appColors.text, fontSize: appFontSizes.footnote },
  // The secondary tone marks a Live limit without relying on color alone:
  // the state words themselves say what is missing.
  limited: { color: appColors.secondary },
});
