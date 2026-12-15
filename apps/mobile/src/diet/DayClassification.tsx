import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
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
  readonly manual: () => void;
  readonly disabled?: boolean;
};

/**
 * Diet home trigger for day photo classification. Starts scanning and batched
 * classification inline without opening an intro or progress modal, renders live
 * percentage progress inside the same cancelable button, and opens a sheet only when first-time
 * consent, candidate review, or original download retry is needed.
 */
export function DayClassification({ day, actions, manual, disabled }: Props) {
  const flow = useDayClassification(day, actions);
  const [expandSheet, setExpandSheet] = useState(false);
  const { phase, count, total, scan, inlineKind, errorReason, message } = flow;
  const running = phase === 'loading' || phase === 'sending';
  const percent =
    phase === 'sending' ? dayClassificationPercent(count, total) : 0;
  useDayProgressAnnouncements(phase === 'sending', count, total);

  const baseLabel =
    day === localDateKey() ? t('diet.day.today') : t('diet.day.chosenDate');
  const buttonLabel = running
    ? t('diet.day.progressLabel', { label: baseLabel, percent })
    : baseLabel;
  const showSheet = phase === 'consent' || flow.sheetOpen;
  const showInlineNotice = !running && !showSheet && inlineKind !== 'none';
  const limited = scan?.access === 'limited' && inlineKind !== 'denied';

  const openModelSettings = () => {
    flow.closeSheet();
    actions.push('settings-provider');
  };
  const openManual = () => {
    flow.closeSheet();
    manual();
  };
  const showOpenModel =
    inlineKind === 'model' ||
    (inlineKind === 'error' &&
      (errorReason === 'auth' || errorReason === 'unavailable'));
  const incompleteReply =
    inlineKind === 'error' &&
    (errorReason === 'invalidResponse' || errorReason === 'refused');
  const showManual =
    inlineKind === 'denied' ||
    inlineKind === 'model' ||
    inlineKind === 'noFood' ||
    incompleteReply ||
    (inlineKind === 'error' &&
      (errorReason === 'quota' ||
        errorReason === 'offline' ||
        errorReason === 'unavailable'));

  return (
    <View style={styles.root} testID="diet-day-classification">
      <View style={styles.actionRow}>
        <AppButton
          testID="diet-day-classification-button"
          style={styles.trigger}
          titleStyle={running ? styles.tabular : undefined}
          variant="secondary"
          busy={running}
          pressableWhileBusy={running}
          disabled={!running && disabled}
          title={buttonLabel}
          accessibilityRole="button"
          accessibilityLabel={
            running ? t('diet.day.cancelActive') : buttonLabel
          }
          accessibilityHint={running ? undefined : t('diet.day.startHint')}
          accessibilityValue={
            running
              ? { min: 0, max: 100, now: percent, text: `${percent}%` }
              : undefined
          }
          onPress={() => {
            if (running) {
              flow.cancel();
            } else if (!disabled) {
              setExpandSheet(false);
              flow.run(false);
            }
          }}
        />
      </View>
      {showInlineNotice ? (
        <View
          style={[
            styles.notice,
            inlineKind === 'denied' || inlineKind === 'error'
              ? styles.noticeWarning
              : styles.noticeInfo,
          ]}
          testID="diet-day-classification-notice"
        >
          <Text accessibilityRole="alert" style={styles.noticeText}>
            {message}
          </Text>
          {limited ? (
            <Text style={styles.noticeDetail}>
              {t('diet.day.limited', { count: scan.ids?.length ?? 0 })}
            </Text>
          ) : null}
          {scan?.more ? (
            <Text style={styles.noticeDetail}>{t('diet.day.limit')}</Text>
          ) : null}
          <View style={styles.noticeActions}>
            {showOpenModel ? (
              <AppButton
                size="compact"
                variant="secondary"
                title={t('diet.day.openModel')}
                onPress={openModelSettings}
              />
            ) : null}
            {inlineKind === 'denied' || limited ? (
              <AppButton
                size="compact"
                variant="secondary"
                title={t('diet.openSettings')}
                onPress={() => Linking.openSettings()}
              />
            ) : null}
            {limited ? (
              <AppButton
                size="compact"
                variant="secondary"
                title={t('diet.day.extend')}
                onPress={() => {
                  setExpandSheet(false);
                  flow.run(false, true);
                }}
              />
            ) : null}
            {inlineKind === 'noFresh' ? (
              <AppButton
                size="compact"
                variant="secondary"
                title={t('diet.day.rescan')}
                onPress={() => {
                  setExpandSheet(false);
                  flow.run(true);
                }}
              />
            ) : null}
            {(inlineKind === 'noFood' || incompleteReply) &&
            flow.results?.size ? (
              <AppButton
                size="compact"
                variant="secondary"
                title={t('diet.day.all')}
                onPress={() => {
                  setExpandSheet(true);
                  flow.openAllResults();
                }}
              />
            ) : null}
            {showManual ? (
              <AppButton
                size="compact"
                variant="secondary"
                title={t('diet.day.manual')}
                onPress={openManual}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      {showSheet ? (
        <DayClassificationSheet
          key={expandSheet ? 'all' : 'default'}
          day={day}
          flow={flow}
          initialExpanded={expandSheet}
          openModelSettings={openModelSettings}
          openManual={openManual}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: appSpacing.sm },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  trigger: { flexGrow: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  notice: {
    borderRadius: appRadii.control,
    gap: appSpacing.sm,
    padding: appSpacing.cozy,
  },
  noticeInfo: { backgroundColor: appColors.primarySoft },
  noticeWarning: { backgroundColor: appColors.warningSurface },
  noticeText: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  noticeDetail: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  noticeActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
  },
});
