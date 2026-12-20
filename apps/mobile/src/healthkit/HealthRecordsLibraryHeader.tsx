import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { HealthRecordsCategoryFilter } from './HealthRecordsCategoryFilter';
import type { HealthRecordFilter } from './HealthRecordsCategoryFilter';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { appSpacing } from '../layout/appSpacing';
import { appLineHeights } from '../layout/appTypography';

export type HealthRecordsLibraryLoadState = 'loading' | 'ready' | 'failed';

interface HealthRecordsLibraryHeaderProps {
  readonly allowHostedTitle?: boolean;
  readonly filterRailWidth?: number;
  readonly filterRightBleed?: number;
  readonly beforeFilters?: ReactNode;
  readonly hasSharedNavigation: boolean;
  readonly hasMore?: boolean;
  readonly loadState: HealthRecordsLibraryLoadState;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly retryInDock?: boolean;
  readonly onSelectCategory: (category: HealthRecordFilter) => void;
  readonly observationCount: number;
  readonly selectedCategory: HealthRecordFilter;
}

/** Keeps the record-library title, filters, and top-level load feedback together. */
export function HealthRecordsLibraryHeader({
  beforeFilters,
  allowHostedTitle = false,
  filterRailWidth = 0,
  filterRightBleed = 0,
  hasSharedNavigation,
  hasMore = false,
  loadState,
  onBack,
  onRetry,
  retryInDock = true,
  onSelectCategory,
  observationCount,
  selectedCategory,
}: HealthRecordsLibraryHeaderProps) {
  const label = t('healthRecords.retry');
  const hasDock = useNavigationRouteActions(
    loadState === 'failed' && retryInDock
      ? [
          {
            id: 'retry-health-library',
            label,
            accessibilityLabel: label,
            testID: 'health-records-retry',
            systemImageName: 'arrow.clockwise',
            onPress: onRetry,
          },
        ]
      : [],
  );
  const geometry = useNavigationGeometry();
  const divided = geometry?.reservedRegions.some(
    region => region.isActive && region.kind === 'division',
  );
  const title = (
    <PageHeading style={styles.title} testID="health-records-title">
      {t('healthRecords.title')}
    </PageHeading>
  );
  // Donate this list's existing title, top inset and following gap once.
  // A physically divided list keeps its title within the original column.
  const hosted = useNavigationRegisteredRouteHeading(title, {
    enabled: allowHostedTitle && hasSharedNavigation && !divided,
    gap: appSpacing.lg,
  });
  return (
    <View style={[styles.header, !hosted && styles.unhostedTitleInset]}>
      {!hosted ? (
        <View style={styles.topBar}>
          {title}
          {hasSharedNavigation ? null : (
            <AppButton
              accessibilityLabel={navigationText.back.accessibilityLabel}
              onPress={onBack}
              testID="health-records-back"
              title={navigationText.back.label}
              variant="secondary"
            />
          )}
        </View>
      ) : null}
      <Text style={styles.description}>{t('healthRecords.description')}</Text>
      {beforeFilters}
      <HealthRecordsCategoryFilter
        selected={selectedCategory}
        onSelect={onSelectCategory}
        rightBleed={filterRightBleed}
        touchClearance={filterRailWidth}
      />
      {loadState === 'loading' ? (
        <Text testID="health-records-loading">
          {t('healthRecords.loading')}
        </Text>
      ) : null}
      {loadState === 'failed' ? (
        <View>
          <Text
            accessibilityRole="alert"
            style={styles.error}
            testID="health-records-error"
          >
            {t('healthRecords.error')}
          </Text>
          {!hasDock || !retryInDock ? (
            <AppButton
              onPress={onRetry}
              testID="health-records-retry"
              title={t('healthRecords.retry')}
              variant="secondary"
            />
          ) : null}
        </View>
      ) : null}
      {loadState === 'ready' &&
      observationCount === 0 &&
      !hasMore &&
      selectedCategory === 'all' ? (
        <Text testID="health-records-empty">{t('healthRecords.empty')}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: appSpacing.lg },
  unhostedTitleInset: { paddingTop: pageHeadingStyles.inset.paddingTop },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  // The shared Settings page title only yields width to the local Back button.
  title: { flexShrink: 1 },
  description: {
    color: appColors.secondary,
    lineHeight: appLineHeights.subhead,
  },
  error: { color: appColors.danger, marginBottom: appSpacing.sm },
});
