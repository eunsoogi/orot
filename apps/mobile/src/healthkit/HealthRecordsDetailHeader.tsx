import { SectionGlassSelector } from '../layout/SectionGlassSelector';
import { NavigationEdgeMenuScrollView } from '../navigation/NavigationEdgeMenuScrollView';
import type { useNavigationEdgeMenu } from '../navigation/navigationEdgeScroll';
import type { HealthRecordPeriod } from './healthRecordsLibraryModel';
import { AppSymbol } from '../layout/AppSymbol';
import { healthRecordCategoryPresentation } from './healthRecordCategoryPresentation';
import { healthRecordCategoryTitle } from './healthRecordsLibraryModel';
import { Pressable, View } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import type { HealthRecordsDetailSelection } from './healthRecordsLibraryModel';
import { healthRecordPeriodTitle } from './healthRecordsLibraryModel';
import { healthRecordPeriods } from './healthRecordsDetailModel';
import { healthRecordsDetailStyles as styles } from './HealthRecordsDetailScreen.styles';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';

/** Shows period selection and honest loaded counts while the selected period remains paged. */
export function HealthRecordsDetailHeader({
  menu = { rightBleed: 0, touchClearance: 0 },
  title,
  hasSharedNavigation,
  onBack,
  selection,
  onSelectionChange,
  recordCount,
  observationCount,
  loadState,
  onRetry,
  hasMore,
}: {
  readonly menu?: ReturnType<typeof useNavigationEdgeMenu>;
  readonly title: string;
  readonly hasSharedNavigation: boolean;
  readonly onBack: () => void;
  readonly selection: HealthRecordsDetailSelection;
  readonly onSelectionChange: (selection: HealthRecordsDetailSelection) => void;
  readonly recordCount: number;
  readonly observationCount: number;
  readonly loadState: 'loading' | 'ready' | 'failed';
  readonly onRetry: () => void;
  readonly hasMore: boolean;
}) {
  const selectPeriod = (period: HealthRecordPeriod) =>
    onSelectionChange({ ...selection, period });
  const appearance = healthRecordCategoryPresentation[selection.category];
  const label = t('healthRecords.retry');
  const initialFailure =
    loadState === 'failed' && observationCount === 0 && !hasMore;
  const hasDock = useNavigationRouteActions(
    initialFailure
      ? [
          {
            id: 'retry-health-detail',
            label,
            accessibilityLabel: label,
            testID: 'health-records-detail-retry',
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
  const titleNode = (
    <PageHeading style={styles.title} testID="health-records-detail-title">
      {title}
    </PageHeading>
  );
  // Only whole-screen recovery belongs to the route. Pagination keeps its
  // footer action and the normal title inside the existing list.
  const hosted = useNavigationRegisteredRouteHeading(titleNode, {
    enabled: hasSharedNavigation && hasDock && initialFailure && !divided,
    gap: styles.header.gap,
  });
  return (
    <View style={[styles.header, !hosted && styles.unhostedTitleInset]}>
      {!hosted ? (
        <View style={styles.topBar}>
          {titleNode}
          {hasSharedNavigation ? null : (
            <AppButton
              accessibilityLabel={navigationText.back.accessibilityLabel}
              onPress={onBack}
              testID="health-records-detail-back"
              title={navigationText.back.label}
              variant="secondary"
            />
          )}
        </View>
      ) : null}
      <Text style={styles.description}>
        {t('healthRecords.detailDescription')}
      </Text>
      {selection.category === 'workouts' ? (
        <View accessibilityRole="radiogroup">
          <NavigationEdgeMenuScrollView
            {...menu}
            showsHorizontalScrollIndicator={false}
            testID="health-record-period-filter"
          >
            <SectionGlassSelector
              options={healthRecordPeriods.map(id => ({
                id,
                title: healthRecordPeriodTitle(id),
              }))}
              selected={selection.period}
              onSelect={selectPeriod}
              optionTestID={id => `health-record-period-${id}`}
              glassTestID="health-record-period-selection-glass"
              layout="intrinsic"
              role="radio"
            />
          </NavigationEdgeMenuScrollView>
        </View>
      ) : (
        <View accessibilityRole="radiogroup" style={styles.periods}>
          {healthRecordPeriods.map(period => (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: selection.period === period }}
              key={period}
              onPress={() => selectPeriod(period)}
              style={[
                styles.period,
                selection.period === period && styles.selectedPeriod,
              ]}
              testID={'health-record-period-' + period}
            >
              <Text
                style={[
                  styles.periodText,
                  selection.period === period && styles.selectedPeriodText,
                ]}
              >
                {healthRecordPeriodTitle(period)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.summaryCard}>
        <View
          style={[
            styles.summaryIcon,
            { backgroundColor: appearance.background },
          ]}
        >
          <AppSymbol name={appearance.symbol} color={appearance.color} />
        </View>
        <View style={styles.summaryCopy}>
          <Text style={styles.summaryTitle}>
            {t('legacySymptom.categoryRecords', {
              category: healthRecordCategoryTitle(selection.category),
            })}
          </Text>
          {loadState === 'ready' || observationCount > 0 || hasMore ? (
            <Text style={styles.count}>
              {t(
                hasMore
                  ? 'healthRecords.loadedRecordCount'
                  : 'healthRecords.recordCount',
                { count: recordCount },
              )}
            </Text>
          ) : null}
        </View>
      </View>
      {loadState === 'loading' && observationCount === 0 && !hasMore ? (
        <Text testID="health-records-detail-loading">
          {t('healthRecords.loading')}
        </Text>
      ) : null}
      {loadState === 'failed' && observationCount === 0 && !hasMore ? (
        <View>
          <Text accessibilityRole="alert" style={styles.error}>
            {t('healthRecords.error')}
          </Text>
          {!hasDock ? (
            <AppButton
              onPress={onRetry}
              testID="health-records-detail-retry"
              title={t('healthRecords.retry')}
              variant="secondary"
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
