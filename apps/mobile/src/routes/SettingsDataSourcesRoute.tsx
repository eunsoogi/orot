import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { PageHeading } from '../layout/PageHeading';
import { settingsPageInsets } from '../layout/settingsPagePresentation';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { formatNumber, t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { settingsListColors } from './settingsListColors';
import manifest from '../nutritionReference/nutritionReferenceManifest.json';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

type ManifestDataset = (typeof manifest.datasets)[number];

/** Datasets in the order the design lists them: dishes, processed products, then raw ingredients. */
const DISPLAY_ORDER = ['dish', 'processed', 'raw'];

function providerNames(dataset: ManifestDataset): string {
  // File-level providers keep the research institute names the portal lists for raw ingredients.
  // Institute names contain spaces, so a spaced separator keeps each name readable.
  return [...new Set(dataset.files.map(file => file.provider))].join(' · ');
}

/**
 * Settings > Data sources (product specification 15.9, AC-N12): credits every providing agency of the bundled
 * public nutrition data with its version, use condition, and original link. Everything shown comes from the
 * bundled manifest, so the screen works offline and cannot drift from the shipped database.
 */
export function SettingsDataSourcesRoute() {
  const navigationInset = settingsPageInsets(useNavigationContentInset());
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: navigationInset.paddingRight,
  });
  const [openErrorId, setOpenErrorId] = useState<string | null>(null);
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const datasets = DISPLAY_ORDER.flatMap(id =>
    manifest.datasets.filter(dataset => dataset.id === id),
  );

  function openOriginal(dataset: ManifestDataset) {
    setOpenErrorId(null);
    return Linking.openURL(dataset.pageUrl).catch(() =>
      setOpenErrorId(dataset.id),
    );
  }

  return (
    <ScrollView
      testID="settings-data-sources-scroll"
      {...edge.indicatorProps}
      contentContainerStyle={[
        styles.container,
        navigationInset,
        edge.contentStyle,
      ]}
      style={[styles.scrollView, edge.scrollViewStyle]}
    >
      <AdaptiveColumns
        primary={
          <View style={styles.pageSections}>
            <PageHeading testID="settings-data-sources-title">
              {t('settings.dataSources')}
            </PageHeading>
            <View
              style={styles.section}
              testID="settings-data-sources-attribution"
            >
              <Text accessibilityRole="header" style={styles.sectionTitle}>
                {t('settings.dataSources.nutritionTitle')}
              </Text>
              {/* The manifest credits exactly the datasets this build includes. */}
              <Text style={styles.body}>{manifest.attribution}</Text>
              <Text style={styles.caption}>
                {t('settings.dataSources.dataVersion', {
                  version: manifest.dataVersion,
                })}
              </Text>
            </View>
            {datasets.map(dataset => (
              <View
                key={dataset.id}
                style={styles.section}
                testID={`settings-data-source-${dataset.id}`}
              >
                <Text accessibilityRole="header" style={styles.datasetTitle}>
                  {dataset.title}
                </Text>
                <Text style={styles.caption}>
                  {t('settings.dataSources.providers', {
                    providers: providerNames(dataset),
                  })}
                </Text>
                <Text style={styles.caption}>
                  {t('settings.dataSources.modifiedOn', {
                    date: dataset.portalModifiedOn,
                  })}
                </Text>
                <Text style={styles.caption}>
                  {t('settings.dataSources.foodCount', {
                    count: formatNumber(dataset.keptRows),
                  })}
                </Text>
                <Text style={styles.caption}>
                  {t('settings.dataSources.useCondition', {
                    condition: manifest.useConditionLabel,
                  })}
                </Text>
                <Pressable
                  accessibilityLabel={t(
                    'settings.dataSources.openOriginalLabel',
                    { title: dataset.title },
                  )}
                  accessibilityRole="link"
                  onPress={() => openOriginal(dataset)}
                  style={({ pressed }) => [
                    styles.link,
                    pressed && styles.pressed,
                  ]}
                  testID={`settings-data-source-${dataset.id}-original`}
                >
                  <Text style={styles.linkText}>
                    {t('settings.dataSources.openOriginal')}
                  </Text>
                </Pressable>
                {openErrorId === dataset.id ? (
                  <Text
                    accessibilityRole="alert"
                    style={styles.error}
                    testID={`settings-data-source-${dataset.id}-open-error`}
                  >
                    {t('settings.dataSources.openOriginalError')}
                  </Text>
                ) : null}
              </View>
            ))}
            <View style={styles.notices} testID="settings-data-sources-notices">
              <Text style={styles.caption}>
                {t('settings.dataSources.processingNotice')}
              </Text>
              <Text style={styles.caption}>
                {t('settings.dataSources.affiliationNotice')}
              </Text>
              <Text style={styles.caption}>
                {t('settings.dataSources.referenceNotice')}
              </Text>
            </View>
          </View>
        }
        routeKey="settings-data-sources"
        testID="settings-data-sources-columns"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  container: { flexGrow: 1, gap: appSpacing.xl },
  pageSections: { gap: appSpacing.md },
  section: {
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.card,
    gap: appSpacing.tight,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
  },
  sectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  datasetTitle: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  body: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  caption: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  link: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  // primaryText meets WCAG AA 4.5:1 on the row background in light and dark mode.
  linkText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
  notices: { gap: appSpacing.tight, paddingHorizontal: appSpacing.xs },
});
