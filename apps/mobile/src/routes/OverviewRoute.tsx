import type { ReactElement } from 'react';
import {
  OverviewVisitArtifactBoundary,
  useOverviewOwnedTemplates,
} from './overview/OverviewOwnedArtifacts';
import { OverviewPreparedVisits } from './OverviewPreparedVisits';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/storage';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { OverviewNextVisitCard } from './OverviewNextVisitCard';
import { ChartTooltipHost } from '../ui/charts/ChartTooltipHost';
import { OverviewImportFeedback } from './overview/OverviewImportFeedback';
import { OverviewFirstUse } from './overview/OverviewFirstUse';
import { OverviewMetrics } from './overview/OverviewMetrics';
import type { OverviewPreparationLoaders } from './useOverviewPreparationData';

export interface OverviewRouteProps extends OverviewPreparationLoaders {
  /** A supplied inline owner replaces the legacy Visit actions as one unit. */
  readonly visitQuestionsTemplate?: ReactElement;
  readonly quickActions?: ReactElement;
  readonly dailyReportTemplate?: ReactElement;
  readonly diseasePossibilityWidget?: ReactElement;
  readonly healthSummaryWidget?: ReactElement;
  readonly discoverManualVisits?: AiFeatureServices['conversationArtifacts'];
  readonly appointment: Appointment | null;
  readonly appointmentState: 'loading' | 'ready' | 'failed';
  readonly onPrepareVisit: () => void;
  readonly onOpenSchedule: () => void;
  readonly onImportFirstRecord?: () => void;
  readonly onRecordFirstVisit?: () => void;
  readonly onEditMetricSelection: () => void;
}

/** Keeps visit preparation and health metrics in one ordered page. */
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
  onPrepareVisit,
  quickActions,
  onOpenSchedule,
  onEditMetricSelection,
  onImportFirstRecord,
  onRecordFirstVisit,
  discoverManualVisits,
  visitQuestionsTemplate,
  dailyReportTemplate,
  diseasePossibilityWidget,
  healthSummaryWidget,
}: OverviewRouteProps) {
  const owned = useOverviewOwnedTemplates();
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });

  return (
    <ChartTooltipHost style={styles.container} testID="overview-screen">
      <PageHeading testID="overview-title">{t('overview.title')}</PageHeading>
      <OverviewImportFeedback />
      {/* The shell consumes system/navigation geometry once and owns the only vertical scroll. */}
      <View style={styles.sections} testID="overview-overview-sections">
        {onImportFirstRecord && onRecordFirstVisit && (
          <OverviewFirstUse
            onImportRecord={onImportFirstRecord}
            onRecordVisit={onRecordFirstVisit}
          />
        )}
        {quickActions}
        <OverviewNextVisitCard
          appointment={appointment}
          appointmentState={appointmentState}
          onOpenSchedule={onOpenSchedule}
          onPrepareVisit={visitQuestionsTemplate ? undefined : onPrepareVisit}
        />
        {visitQuestionsTemplate ?? (
          <OverviewPreparedVisits
            appointmentId={appointment?.id}
            discover={discoverManualVisits}
          />
        )}
        <OverviewMetrics
          onEdit={onEditMetricSelection}
          dailyReportTemplate={dailyReportTemplate ?? owned.daily}
          diseasePossibilityWidget={
            diseasePossibilityWidget ?? owned.possibility
          }
          healthSummaryWidget={healthSummaryWidget ?? owned.summary}
        />
      </View>
    </ChartTooltipHost>
  );
}

const styles = StyleSheet.create({
  container: {
    // Let the shared ScrollView measure long Dynamic Type content past its viewport.
    gap: 24,
    ...pageHeadingStyles.inset,
    // The route scroller supplies the only end gutter before the composer.
    backgroundColor: appColors.background,
  },
  sections: { gap: 24, minWidth: 0 },
});

// Keep shared error-route styling available to CalendarAppRoute while using the Toss palette.
export const appRouteStyles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 24,
    backgroundColor: appColors.background,
  },
  title: {
    color: appColors.text,
    fontSize: 24,
    fontWeight: '700',
    textAlign: 'center',
  },
  message: {
    color: appColors.secondary,
    fontSize: 16,
    textAlign: 'center',
  },
});
