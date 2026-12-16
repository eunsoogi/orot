import { FeatureModelCatalogIssue } from '../providers/selection/FeatureModelCatalogIssue';
import { StyleSheet } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import {
  providerCatalogContentInset,
  providerSettingsStyles as shared,
} from '../layout/providerSettingsPresentation';
import { liveModel } from './liveVoicePreferences';
import type { useVoiceCatalog } from './useVoiceCatalog';
import { appSpacing } from '../layout/appSpacing';

export function OpenAiVoiceCatalogStatus({
  catalog,
  feature = false,
}: {
  catalog: ReturnType<typeof useVoiceCatalog>;
  feature?: boolean;
}) {
  const emptyTools =
    catalog.fresh &&
    catalog.ids.includes(liveModel) &&
    catalog.toolIds.length === 0;
  const message = emptyTools
    ? t('modelSettings.liveResponsesCatalogEmpty')
    : catalog.message;
  if (feature) {
    const issue = catalog.issue ?? (emptyTools ? message : undefined);
    return !catalog.busy && issue ? (
      <FeatureModelCatalogIssue message={issue} />
    ) : null;
  }
  // Cached rows stay visible and disabled. Keep the explicit refresh button and
  // its real progress/error messages, without a second refresh instruction.
  return message && message !== t('modelSettings.refreshAccountModels') ? (
    <Text accessibilityRole="status" style={[shared.secondary, styles.footer]}>
      {message}
    </Text>
  ) : null;
}

const styles = StyleSheet.create({
  // The shared card has no padding; inset only the footer so rows keep their widths.
  footer: {
    paddingHorizontal: providerCatalogContentInset,
    paddingTop: appSpacing.xs,
    paddingBottom: providerCatalogContentInset,
  },
});
