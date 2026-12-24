import { Linking, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { DayClassificationSheet } from './DayClassificationSheet';
import { DietNotice } from './DietNotice';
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
  const showSheet = phase === 'consent' || flow.sheetOpen;
  const outcome =
    !running && !saving && !showSheet ? message || undefined : undefined;
  const idleLabel = outcome ?? baseLabel;
  const buttonLabel = running
    ? t('diet.day.progressLabel', { label: baseLabel, percent })
    : saving
      ? t('diet.day.saving')
      : idleLabel;
  const openModel =
    inlineKind === 'model' ||
    (inlineKind === 'error' &&
      (errorReason === 'auth' || errorReason === 'unavailable'));
  const extend = Boolean(
    outcome && scan?.access === 'limited' && inlineKind !== 'denied',
  );
  const rescan = inlineKind === 'noFresh';
  const hint =
    inlineKind === 'denied'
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
          if (inlineKind === 'denied') {
            flow.closeSheet();
            return Linking.openSettings();
          }
          if (openModel) return openModelSettings();
          flow.run(!extend && rescan, extend);
        }}
      />
      {flow.imports.unopened ? (
        <DietNotice notice={flow.imports.unopened} />
      ) : null}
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
