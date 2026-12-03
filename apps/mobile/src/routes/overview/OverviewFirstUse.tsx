import { useContext, useLayoutEffect, useReducer, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { OverviewFirstUseComposerContext } from '../../ragConversation/OverviewFirstUseComposer';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { subscribeExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from '../../healthkit/workoutImportEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { subscribeRecentSourceSaved } from '../../storage/recentSourceEvents';
import { useOverviewImportFeedback } from './OverviewImportFeedback';
import { readOverviewRecordPresence } from './readOverviewRecordPresence';

type State = 'loading' | 'failed' | 'locked' | 'empty' | 'populated';
const examples = [
  'overview.firstUse.visitExample',
  'overview.firstUse.diaryExample',
] as const;

/** Only the mounted canonical Overview with an owned composer can show this card. */
export function OverviewFirstUse({
  onImportRecord,
  onRecordVisit,
}: {
  readonly onImportRecord: () => void;
  readonly onRecordVisit: () => void;
}) {
  const { setResult } = useOverviewImportFeedback();
  const composer = useContext(OverviewFirstUseComposerContext);
  const visible = useContext(ConversationOverviewVisibility);
  const [phase, setPhase] = useState(AppState.currentState);
  const [choicesExpanded, setChoicesExpanded] = useState(false);
  const [state, setState] = useState<State>('loading');
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const enabled = composer !== null && visible;

  useLayoutEffect(() => {
    if (!enabled) return;
    // A retained dashboard can miss foreground events while another route covers it.
    setPhase(AppState.currentState);
    const app = AppState.addEventListener('change', next => {
      setPhase(next);
      if (next === 'active') refresh();
    });
    let unlock: (() => void) | undefined;
    try {
      unlock = conversationExecutionNative()?.subscribe(event => {
        if (event.kind === 'protectedData' && event.available) refresh();
      });
    } catch {
      // The protected read handles an unavailable bridge and exposes retry.
    }
    return () => {
      app.remove();
      unlock?.();
    };
  }, [enabled]);

  useLayoutEffect(() => {
    if (!enabled || phase !== 'active') return;
    const controller = new AbortController();
    const { signal } = controller;
    // Invalidate immediately on committed changes and discard a superseded result.
    const invalidate = () => {
      controller.abort();
      setState('loading');
      refresh();
    };
    const subscriptions = [
      subscribeRecentSourceSaved(invalidate),
      subscribeExplicitHealthDataRefresh(invalidate),
      subscribeOverviewHeartRateImportCommitted(invalidate),
      subscribeWorkoutImportCommitted(invalidate),
      subscribeLocalDataClear(invalidate),
      subscribeLocalSourceDeletion(invalidate),
    ];
    setState('loading');
    const protection = watchSavedReportNativeProtection(signal, () => {
      controller.abort();
      setState('locked');
    });
    async function load() {
      try {
        if (!protection || !(await protection.confirm()) || signal.aborted)
          return;
        const records = await readOverviewRecordPresence(signal);
        if (!(await protection.confirm()) || signal.aborted) return;
        if (!records.isCurrent())
          throw new Error('Record presence owner changed.');
        setState(records.present ? 'populated' : 'empty');
      } catch {
        if (!signal.aborted) setState('failed');
      }
    }
    load();
    return () => {
      controller.abort();
      subscriptions.forEach(unsubscribe => unsubscribe());
    };
  }, [enabled, phase, revision]);

  if (!composer || !visible || phase !== 'active' || state === 'populated')
    return null;
  if (state !== 'empty')
    return (
      <View style={styles.card}>
        <AppText accessibilityRole={state === 'loading' ? undefined : 'alert'}>
          {t(`overview.firstUse.${state}`)}
        </AppText>
        {state !== 'loading' && (
          <Action label={t('overview.firstUse.retry')} onPress={refresh} />
        )}
      </View>
    );

  return (
    <View style={styles.card} testID="overview-first-use">
      <AppText accessibilityRole="header" style={styles.heading}>
        {t('overview.firstUse.title')}
      </AppText>
      <AppText>{t('overview.firstUse.description')}</AppText>
      <Action
        label={t('overview.firstUse.add')}
        expanded={choicesExpanded}
        onPress={() => setChoicesExpanded(expanded => !expanded)}
      />
      {choicesExpanded && (
        <>
          <Action
            label={t('overview.firstUse.import')}
            onPress={() => {
              setChoicesExpanded(false);
              setResult();
              onImportRecord();
            }}
          />
          <Action
            label={t('overview.firstUse.record')}
            onPress={() => {
              setChoicesExpanded(false);
              onRecordVisit();
            }}
          />
        </>
      )}
      {composer.providerSelection}
      <AppText>{t('overview.firstUse.examples')}</AppText>
      {examples.map(key => (
        <Action
          key={key}
          label={t(key)}
          disabled={!composer.canInsert}
          onPress={() => composer.insert(t(key))}
        />
      ))}
    </View>
  );
}

function Action({
  label,
  onPress,
  disabled,
  expanded,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly expanded?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={styles.action}
    >
      <AppText
        style={{
          color: disabled ? appColors.secondary : appColors.primaryText,
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: 20,
    gap: 8,
    padding: 16,
  },
  heading: { fontSize: 20, fontWeight: '700' },
  action: { minHeight: 44, justifyContent: 'center', paddingVertical: 8 },
});
