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
  type ConversationToolCatalog,
} from '../aiFeatures/integration/conversationToolCatalog';
import { SettingsAiToolRow } from './SettingsAiToolRow';
import {
  SettingsSubsection,
  settingsSubsectionStyles,
} from './SettingsSubsection';

/**
 * Settings > AI tools: a read-only view of what the assistant can use in
 * ordinary chat and in a Live call. The catalog is projected from the
 * canonical tool registration, so this screen owns no tool list and no
 * control; it never runs a tool or reads personal records. Tests may pass a
 * catalog projected from a synthetic declaration set; the screen renders
 * whatever routes and states its rows carry.
 */
export function SettingsAiToolsRoute({
  catalog: catalogOverride,
}: {
  readonly catalog?: ConversationToolCatalog;
} = {}) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const catalog = useMemo(
    () => catalogOverride ?? conversationToolCatalog(),
    [catalogOverride],
  );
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
});
