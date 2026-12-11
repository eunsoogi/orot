import { ScrollView, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { appSpacing } from '../layout/appSpacing';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import {
  SettingsSyncStatusHealthPanel,
  SettingsSyncStatusRecoveryPanel,
} from './SettingsSyncStatusPanels';

/** Legacy direct status callers keep the query-only recovery controls. */
export function SettingsStandaloneSyncStatus({
  loaded,
  reload,
  sync,
  ...panel
}: Parameters<typeof SettingsSyncStatusHealthPanel>[0] & {
  loaded: boolean;
  reload: () => void;
  sync: { busy: boolean; retry(): Promise<void> };
}) {
  const { selected, loadFailed } = panel;
  const inset = useNavigationContentInset();
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: inset.paddingRight,
  });
  return (
    <ScrollView
      {...edge.indicatorProps}
      contentContainerStyle={[styles.container, inset, edge.contentStyle]}
      style={[styles.scroll, edge.scrollViewStyle]}
      testID="settings-sync-status-scroll"
    >
      <AdaptiveColumns
        primary={
          <View style={styles.pageSections} testID="settings-sync-status-page">
            <SettingsSyncStatusHealthPanel {...panel} />
            {loadFailed ? (
              <AppButton
                onPress={reload}
                title={t('appointments.retry')}
                testID="health-data-status-retry"
                variant="secondary"
              />
            ) : null}
            <SettingsSyncStatusRecoveryPanel
              hasSelection={selected.length > 0}
              loaded={loaded}
              onRetry={() => {
                if (selected.length > 0) sync.retry();
              }}
              retrying={sync.busy}
            />
          </View>
        }
        testID="settings-sync-status-layout"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  pageSections: { ...settingsPageStyles.inset, gap: appSpacing.lg },
  container: {
    flexGrow: 1,
  },
});
