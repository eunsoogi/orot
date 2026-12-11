import { useContext, type ReactElement } from 'react';
import {
  OverviewVisitArtifactBoundary,
  useOverviewOwnedTemplates,
} from './overview/OverviewOwnedArtifacts';
import { OverviewPreparedVisits } from './OverviewPreparedVisits';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Appointment } from '@orot/storage';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRootLayoutContext } from '../navigation/navigationRootLayout';
import { OverviewNextVisitCard } from './OverviewNextVisitCard';
import { ChartTooltipHost } from '../ui/charts/ChartTooltipHost';
import { OverviewMetrics } from './overview/OverviewMetrics';
import type { OverviewPreparationLoaders } from './useOverviewPreparationData';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export interface OverviewRouteProps extends OverviewPreparationLoaders {
  /** A supplied inline owner replaces the legacy Visit actions as one unit. */
  readonly visitQuestionsTemplate?: ReactElement;
  readonly footer?: ReactElement;
  readonly dailyReportTemplate?: ReactElement;
  readonly diseasePossibilityWidget?: ReactElement;
  readonly healthSummaryWidget?: ReactElement;
  readonly discoverManualVisits?: AiFeatureServices['conversationArtifacts'];
  readonly appointment: Appointment | null;
  readonly appointmentState: 'loading' | 'ready' | 'failed';
  readonly onOpenSchedule: () => void;
  readonly onConnectHealthData?: () => void;
  readonly onEditMetricSelection: () => void;
}

/** Keeps the next visit and health metrics in one ordered page. */
export default function OverviewRoute(props: OverviewRouteProps) {
  return (
    <OverviewVisitArtifactBoundary
      appointment={props.appointment}
      appointmentState={props.appointmentState}
      loadSaved={props.loadSavedVisitQuestions}
      render={visit => (
        <OverviewRouteBody
          {...props}
          visitQuestionsTemplate={props.visitQuestionsTemplate ?? visit}
        />
      )}
    />
  );
}

function OverviewRouteBody({
  appointment,
  appointmentState,
  onOpenSchedule,
  onEditMetricSelection,
  onConnectHealthData,
  discoverManualVisits,
  footer,
  visitQuestionsTemplate,
  dailyReportTemplate,
  diseasePossibilityWidget,
  healthSummaryWidget,
}: OverviewRouteProps) {
  const owned = useOverviewOwnedTemplates();
  const rootLayout = useContext(NavigationRootLayoutContext);
  const { width } = useWindowDimensions();
  const wide = rootLayout.placement === 'right' || width >= 630;
  const visit = (
    <OverviewNextVisitCard
      appointment={appointment}
      appointmentState={appointmentState}
      onOpenSchedule={onOpenSchedule}
    >
      {visitQuestionsTemplate ?? undefined}
    </OverviewNextVisitCard>
  );
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });

  return (
    <ChartTooltipHost
      style={[styles.container, wide && styles.wide]}
      testID="overview-screen"
    >
      <PageHeading style={styles.accessibleTitle} testID="overview-title">
        {t('overview.title')}
      </PageHeading>
      {/* The shell consumes system/navigation geometry once and owns the only vertical scroll.
          The page renders the same sections whether or not records are saved: each section
          owns its own empty state, so no record-presence read gates the layout. */}
      <View style={styles.sections} testID="overview-overview-sections">
        <OverviewMetrics
          onEdit={onEditMetricSelection}
          onConnectHealthData={onConnectHealthData}
          nextVisit={visit}
          manualVisits={
            !visitQuestionsTemplate ? (
              <OverviewPreparedVisits
                appointmentId={appointment?.id}
                discover={discoverManualVisits}
              />
            ) : undefined
          }
          dailyReportTemplate={dailyReportTemplate ?? owned.daily}
          diseasePossibilityWidget={
            diseasePossibilityWidget ?? owned.possibility
          }
          healthSummaryWidget={healthSummaryWidget ?? owned.summary}
        />
        {footer}
      </View>
    </ChartTooltipHost>
  );
}

const styles = StyleSheet.create({
  container: {
    // Let the shared ScrollView measure long Dynamic Type content past its viewport.
    gap: appSpacing.xxl,
    ...pageHeadingStyles.inset,
    // The measured floating profile already reserves the start of this page.
    paddingTop: appSpacing.none,
    // The route scroller supplies the only end gutter before the composer.
    backgroundColor: appColors.background,
  },
  wide: { paddingHorizontal: appSpacing.lg + appSpacing.sm },
  accessibleTitle: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
  sections: { gap: appSpacing.xxl, minWidth: 0 },
});

// Keep shared error-route styling available to CalendarAppRoute while using the Toss palette.
export const appRouteStyles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: appSpacing.lg,
    padding: appSpacing.xxl,
    backgroundColor: appColors.background,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.sectionLarge,
    fontWeight: '700',
    textAlign: 'center',
  },
  message: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    textAlign: 'center',
  },
});
