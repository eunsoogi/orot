import { useState } from 'react';
import { t } from '../i18n';
import { StyleSheet, View } from 'react-native';
import { SelectedModelControl } from '../layout/SelectedModelControl';
import { appColors } from '../layout/appColors';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import type { ProviderSelectionOption } from '../providers/selection/types';
import type { CandidateReview } from './classificationWorkflow';
import { ClassificationPagedStage } from './ClassificationPagedStage';
import {
  formatCalendarEventCompactRange,
  formatCalendarEventRange,
} from '../calendar/dateTime';
import { ClassificationResultsStage } from './ClassificationResultsStage';
import { ClassificationMovingStage } from './ClassificationMovingStage';
import type { classificationDockGeometry } from './ClassificationCircle';
import { medicalAppointmentCopy as copy } from './copy.ko';
import { isConfidentMedical } from './saveCalendarCandidate';

interface Props {
  readonly provider: ProviderSelectionOption | null;
  readonly providerUnavailable: boolean;
  readonly providerReady: boolean;
  readonly loading: boolean;
  readonly calendarLoading: boolean;
  readonly calendarUnavailable: boolean;
  readonly classifying?: boolean;
  readonly workCount?: number;
  readonly completed?: boolean;
  readonly accessAvailable: boolean;
  readonly queryComplete: boolean;
  readonly message: string;
  readonly eventCount: number;
  readonly candidates: readonly CandidateReview[];
  readonly savingId: string | null;
  readonly savedIds: ReadonlySet<string>;
  readonly onImport: () => Promise<void>;
  readonly onOpenCalendarSettings?: () => void;
  /** Set after a run saw changed events; classification waits for a reload. */
  readonly reloadRequired?: boolean;
  readonly onReloadCalendar?: () => void;
  readonly onOpenProviderSelection?: () => void;
}

/** Three full-height stages share one native usable region; only validated results enter the final stage. */
export function MedicalAppointmentReviewView(props: Props) {
  const inset = useNavigationContentInset();
  const [laneWidth, setLaneWidth] = useState(0);
  const [confirmAgain, setConfirmAgain] = useState(false);
  const workCount = props.workCount ?? props.eventCount;
  const busy =
    props.loading ||
    (props.classifying ?? workCount > 0) ||
    props.savingId !== null;
  const complete = props.completed ?? props.candidates.length > 0;
  const stage = busy
    ? 'progress'
    : complete && !confirmAgain
      ? 'results'
      : 'confirmation';
  const classified = props.candidates.filter(
    item => item.status === 'classified',
  ).length;
  const reused = props.candidates.filter(
    item => item.reusedClassification,
  ).length;
  const unresolved = props.candidates.filter(
    item => item.unresolvedCalendarIdentity,
  ).length;
  const medical = props.candidates.filter(isConfidentMedical);
  const unavailable =
    props.providerUnavailable ||
    props.provider?.availability.status === 'unavailable';
  const start = () => {
    setConfirmAgain(false);
    props.onImport();
  };
  const confirmation = {
    title: t('medicalAppointments.confirmClassification'),
    supporting: copy.description,
    privacy:
      props.provider?.privacyBoundary === 'on-device'
        ? copy.localNotice
        : copy.remoteNotice,
    warning: [unavailable ? copy.providerUnavailable : '', props.message]
      .filter(Boolean)
      .join('\n'),
  };
  const resultSummary = [
    copy.coverage(props.eventCount, classified),
    reused
      ? t('medicalAppointments.reusedResults', {
          reused,
          classified: classified - reused,
        })
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  const resultNotice = [
    props.message,
    unresolved
      ? t('medicalAppointments.unresolvedIdentity', { count: unresolved })
      : '',
    !props.queryComplete ? copy.incompleteCalendar : '',
  ]
    .filter(Boolean)
    .join('\n');
  const content = (
    dock: ReturnType<typeof classificationDockGeometry>,
    interactive: boolean,
  ) =>
    stage === 'progress' ? null : stage === 'confirmation' ? (
      <ClassificationPagedStage
        key="confirmation"
        testID="medical-appointment-confirmation"
        circleSize={dock.size}
        hideAction={!interactive}
        documents={[Object.values(confirmation).filter(Boolean).join('\n\n')]}
        caption={confirmation}
        actionTitle={t('medicalAppointments.startShort')}
        actionLabel={copy.loadCalendar}
        onAction={start}
        disabled={
          !props.providerReady ||
          props.calendarLoading ||
          props.calendarUnavailable ||
          props.reloadRequired
        }
        supplementaryAction={
          props.calendarUnavailable && props.onOpenCalendarSettings
            ? {
                title: copy.calendarSettings,
                onPress: props.onOpenCalendarSettings,
              }
            : props.reloadRequired && props.onReloadCalendar
              ? {
                  title: copy.reloadCalendar,
                  onPress: props.onReloadCalendar,
                  testID: 'medical-appointment-calendar-reload',
                }
              : undefined
        }
      />
    ) : (
      <ClassificationResultsStage
        key="results"
        movingCircle={dock}
        routeRightGutter={classificationSideGutter}
        routeOwnerWidth={laneWidth}
        rows={medical.map(candidate => ({
          id: candidate.candidateId,
          title: candidate.event.calendarEventSnapshot.title,
          when: formatCalendarEventCompactRange(candidate.event),
          category: copy.labels[candidate.classification!],
          details: [
            {
              label: t('medicalAppointments.detailTitle'),
              value: candidate.event.calendarEventSnapshot.title,
            },
            {
              label: t('medicalAppointments.detailDateTime'),
              value: formatCalendarEventRange(candidate.event),
            },
            {
              label: t('medicalAppointments.detailCategory'),
              value: copy.labels[candidate.classification!],
            },
            ...(candidate.reason
              ? [{ label: copy.reason, value: candidate.reason }]
              : []),
            ...(candidate.uncertainty
              ? [
                  {
                    label: copy.uncertainty,
                    value: copy.labels[candidate.uncertainty],
                  },
                ]
              : []),
            ...(props.savedIds.has(candidate.candidateId)
              ? [
                  {
                    label: t('medicalAppointments.resultStatus'),
                    value: copy.saved,
                  },
                ]
              : []),
          ],
        }))}
        summary={resultSummary}
        notice={medical.length ? resultNotice : resultNotice || copy.noMedical}
        restart={() => setConfirmAgain(true)}
      />
    );
  return (
    <View
      testID="medical-appointment-fullscreen"
      style={[styles.screen, inset]}
    >
      <AdaptiveColumns
        testID="medical-appointment-columns-frame"
        primary={
          <View
            style={styles.lane}
            testID="medical-appointment-columns"
            onLayout={event => setLaneWidth(event.nativeEvent.layout.width)}
          >
            <SelectedModelControl
              name={props.provider?.displayName ?? copy.chooseProvider}
              nameNumberOfLines={1}
              local={props.provider?.privacyBoundary === 'on-device'}
              onPress={props.onOpenProviderSelection}
              label={`${t('medicalAppointments.chooseClassifier')}: ${props.provider?.displayName ?? copy.chooseProvider}`}
              testID="medical-appointment-select-provider"
            />
            <ClassificationMovingStage
              stage={stage}
              classified={classified - reused}
              total={workCount}
              saving={
                props.savingId !== null || (props.loading ? 'checking' : false)
              }
              onRestart={() => setConfirmAgain(true)}
            >
              {content}
            </ClassificationMovingStage>
          </View>
        }
      />
    </View>
  );
}
const classificationSideGutter = 24;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: appColors.background },
  lane: {
    flex: 1,
    flexDirection: 'column',
    paddingHorizontal: classificationSideGutter,
  },
});
