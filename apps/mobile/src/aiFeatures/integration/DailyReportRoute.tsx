import { DailyReportHeading } from './DailyReportHeading';
import { DailyReportLocalRecovery } from './DailyReportLocalRecovery';
import { dailyReportRouteStyles as styles } from './dailyReportRouteStyles';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { todayIdentity } from './dailyReportTodayIdentity';
import type { DailyReportRouteProps } from './DailyReportRouteProps';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { useNavigationContentInset } from '../../navigation/useNavigationContentInset';
import { useAiFeatureScreenNavigationState } from './useAiFeatureNavigationState';
import { useDailyReportRoute } from './useDailyReportRoute';
import { dailyReportFailureMessage } from './dailyReportFailurePresentation';
import { DailyReportPreview } from './DailyReportPreviewSection';
import { useRetainExistingReport } from './useRetainExistingReport';
import { dailyReportLookupNotice } from './dailyReportLookupNotice';
import { DailyReportSavedSection } from './DailyReportSavedSection';
import { DailyReportResultRecovery } from './DailyReportResultRecovery';
import { DailyReportSelectToday } from './DailyReportSelectToday';
import { useReportTaskPersistence } from './useReportTaskPersistence';
import { useDailyReportScopeUpgrade } from './useDailyReportScopeUpgrade';

const LookupRetryNotice = ({ onRetry }: { readonly onRetry: () => void }) => (
  <>
    <AppText accessibilityRole="alert">{t('dailyReport.lookupError')}</AppText>
    <AppButton
      title={t('dailyReport.retry')}
      variant="secondary"
      onPress={onRetry}
    />
  </>
);

export function DailyReportRoute(props: DailyReportRouteProps) {
  const {
    feature,
    initialIdentity,
    reminder,
    onSelectToday,
    navigationRouteKey,
    ownsOperation = true,
    inline = false,
    showTodaySelection = true,
    expectedReport,
    onTaskResult,
  } = props;
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const navigationInset = useNavigationContentInset();
  const today = todayIdentity();
  const [identity, setIdentity] = useState(initialIdentity ?? today);
  const taskPersistence = useReportTaskPersistence(
    identity,
    props.onTaskIdentity,
  );
  const [chosenToday, setChosenToday] = useState(
    !initialIdentity || initialIdentity.key === today?.key,
  );
  const state = useDailyReportRoute(
    feature,
    identity,
    identity?.key === initialIdentity?.key ? props.initialOperation : undefined,
    ownsOperation,
    onTaskResult,
  );
  const scopeUpgrade = useDailyReportScopeUpgrade(
    identity?.key,
    props.scopeUpgradeEnabled ?? !inline,
    props.scopeUpgradeServices,
  );
  const onGenerate = () => {
    if (identity)
      scopeUpgrade.requestBeforeGenerate(identity.key, state.generate);
  };
  const resultPersistence = useRetainExistingReport(
    state.lookup,
    expectedReport,
    props.taskRevision,
    onTaskResult,
  );
  useAiFeatureScreenNavigationState(
    navigationRouteKey,
    {
      hasUnsavedChanges: false,
      isRecording: false,
      hasOngoingOperation: state.busy || recoveryBusy,
    },
    0,
    props.onNavigationStateChange,
  );
  useEffect(() => {
    const current = todayIdentity();
    const next = initialIdentity
      ? createDailyReportIdentity(
          initialIdentity.localDate,
          initialIdentity.timeZone,
        )
      : current;
    setIdentity(previous => (previous?.key === next?.key ? previous : next));
    setChosenToday(!initialIdentity || next?.key === current?.key);
  }, [initialIdentity?.localDate, initialIdentity?.timeZone, initialIdentity]);
  const isToday = identity?.key === today?.key;
  const hasTodaySelector = showTodaySelection && (!chosenToday || !isToday);
  const canGenerate = Boolean(
    isToday &&
    chosenToday &&
    state.lookup &&
    state.lookup.status !== 'error' &&
    state.failure !== 'report_read_failed' &&
    taskPersistence.status === 'ready' &&
    resultPersistence.status === 'ready' &&
    !state.resultSaveFailed,
  );
  useEffect(() => {
    if (!props.claimRequestedStart || (!canGenerate && !state.busy)) return;
    if (
      props.claimRequestedStart() &&
      !state.busy &&
      state.lookup?.status !== 'saved'
    )
      state.generate();
  }, [props, canGenerate, state]);
  const { lookup, failure } = state;
  const revisionChanged = Boolean(
    expectedReport &&
    !reminder &&
    lookup?.status === 'saved' &&
    (lookup.runId !== expectedReport.runId ||
      lookup.revision !== expectedReport.revision),
  );
  const saved = lookup?.status === 'saved' && !revisionChanged ? lookup : null;
  const notice = dailyReportLookupNotice(lookup, isToday, hasTodaySelector);
  const regenerate = saved || revisionChanged || lookup?.status === 'stale';
  const generateTitle = regenerate
    ? 'dailyReport.regenerate'
    : inline && reminder
      ? null
      : 'dailyReport.generate';
  const persistenceFailed =
    taskPersistence.status === 'failed' ||
    resultPersistence.status === 'failed';
  const readFailed =
    lookup?.status === 'error' ||
    state.preview?.status === 'error' ||
    failure === 'report_read_failed';
  const content = (
    <>
      {!navigationRouteKey && !inline ? (
        <AppButton
          title={t('dailyReport.back')}
          accessibilityLabel={t('dailyReport.backAccessibility')}
          variant="text"
          onPress={props.onBack}
        />
      ) : null}
      <DailyReportHeading identity={identity} />
      {reminder && !chosenToday ? (
        <AppText>{t('dailyReport.reminderZone')}</AppText>
      ) : null}
      {props.providerSelection}
      <AppText>{t('dailyReport.consent')}</AppText>
      {state.loading ? <AppText>{t('dailyReport.preparing')}</AppText> : null}
      {persistenceFailed ? (
        <LookupRetryNotice
          onRetry={
            taskPersistence.status === 'failed'
              ? taskPersistence.retry
              : resultPersistence.retry
          }
        />
      ) : null}
      <DailyReportPreview preview={state.preview} />
      {saved ? (
        <DailyReportSavedSection
          saved={saved}
          feature={feature}
          resolveSources={props.resolveSources}
          onOpenSource={props.onOpenSource}
          onChat={props.onChat}
          onStale={state.refresh}
        />
      ) : null}
      {notice ? <AppText>{t(notice)}</AppText> : null}
      <DailyReportResultRecovery
        state={state}
        identity={identity}
        revisionChanged={revisionChanged}
        enabled={Boolean(onTaskResult)}
      />
      {readFailed ? <LookupRetryNotice onRetry={state.retry} /> : null}
      {hasTodaySelector ? (
        <DailyReportSelectToday
          persist={onSelectToday}
          onSelected={selected => {
            setIdentity(selected);
            setChosenToday(true);
          }}
        />
      ) : null}
      {state.busy ? (
        <>
          <AppText>{t('dailyReport.loading')}</AppText>
          <AppButton
            title={t('dailyReport.cancel')}
            variant="secondary"
            onPress={state.cancel}
          />
        </>
      ) : null}
      {failure && failure !== 'report_read_failed' ? (
        <AppText accessibilityRole="alert">
          {dailyReportFailureMessage(failure, !!saved, hasTodaySelector)}
        </AppText>
      ) : null}
      <DailyReportLocalRecovery
        feature={feature}
        identity={identity}
        busy={state.busy}
        revision={failure}
        onBusy={setRecoveryBusy}
        onSaved={runId => {
          state.refresh();
          if (identity) state.retainResult(identity, runId);
        }}
      />
      {generateTitle && canGenerate && !state.busy && !recoveryBusy ? (
        <AppButton title={t(generateTitle)} onPress={onGenerate} />
      ) : null}
      {scopeUpgrade.sheet}
    </>
  );
  return inline ? (
    <View style={styles.content} testID="inline-daily-report-task">
      {content}
    </View>
  ) : (
    <ScrollView
      contentContainerStyle={[styles.content, navigationInset]}
      testID="daily-report-screen"
    >
      {content}
    </ScrollView>
  );
}
