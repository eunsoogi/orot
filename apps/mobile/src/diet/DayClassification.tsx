import { Linking, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { DayClassificationSheet } from './DayClassificationSheet';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey } from './dietSession';
import { useDayClassification } from './useDayClassification';
import {
  dayClassificationPercent,
  useDayProgressAnnouncements,
} from './useDayProgressAnnouncements';

type Props = {
  readonly day: string;
  readonly actions: DietRouteActions;
  readonly disabled?: boolean;
};

/** Keeps progress, cancellation and inline outcomes in one Diet home action. */
export function DayClassification({ day, actions, disabled }: Props) {
  const flow = useDayClassification(day, actions);
  const { phase, count, total, scan, inlineKind, errorReason, message } = flow;
  const running = phase === 'loading' || phase === 'sending';
  const saving = phase === 'saving';
  const percent =
    phase === 'sending' ? dayClassificationPercent(count, total) : 0;
  useDayProgressAnnouncements(phase === 'sending', count, total);

  const baseLabel =
    day === localDateKey() ? t('diet.day.today') : t('diet.day.chosenDate');
  const buttonLabel = running
    ? t('diet.day.progressLabel', { label: baseLabel, percent })
    : saving
      ? t('diet.day.saving')
      : baseLabel;
  const showSheet = phase === 'consent' || flow.sheetOpen;
  const canReview =
    !running && !saving && !showSheet && flow.candidateCount > 0;
  const reviewLabel = t('diet.day.reviewCandidates', {
    count: flow.candidateCount,
  });
  const outcome =
    !running && !saving && !showSheet
      ? [canReview ? reviewLabel : '', message].filter(Boolean).join(' · ') ||
        undefined
      : undefined;
  const openModel =
    inlineKind === 'model' ||
    (inlineKind === 'error' &&
      (errorReason === 'auth' || errorReason === 'unavailable'));
  const extend = Boolean(
    outcome && scan?.access === 'limited' && inlineKind !== 'denied',
  );
  const rescan = inlineKind === 'noFresh';
  const hint = canReview
    ? undefined
    : inlineKind === 'denied'
      ? t('diet.openSettings')
      : openModel
        ? t('diet.day.openModel')
        : extend
          ? t('diet.day.extend')
          : rescan
            ? t('diet.day.rescan')
            : t('diet.day.startHint');

  const openModelSettings = () => {
    flow.closeSheet();
    actions.push('settings-provider');
  };
  return (
    <View testID="diet-day-classification">
      <AppButton
        testID="diet-day-classification-button"
        titleStyle={running ? styles.tabular : undefined}
        variant="secondary"
        busy={running || saving}
        pressableWhileBusy={running}
        disabled={!running && disabled}
        title={buttonLabel}
        summary={outcome}
        accessibilityLabel={running ? t('diet.day.cancelActive') : undefined}
        accessibilityHint={running ? undefined : hint}
        accessibilityValue={
          running
            ? { min: 0, max: 100, now: percent, text: `${percent}%` }
            : undefined
        }
        onPress={() => {
          if (running) return flow.cancel();
          if (disabled || saving || showSheet) return;
          if (canReview) return void flow.review();
          if (inlineKind === 'denied') {
            flow.closeSheet();
            return void Linking.openSettings();
          }
          if (openModel) return openModelSettings();
          flow.run(!extend && rescan, extend);
        }}
      />
      {showSheet ? (
        <DayClassificationSheet
          day={day}
          flow={flow}
          openModelSettings={openModelSettings}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tabular: { fontVariant: ['tabular-nums'] },
});
