import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { useState, type ComponentRef } from 'react';
import { Linking, Modal, ScrollView, View, StyleSheet } from 'react-native';
import { DayImportRetry } from './DayImportRetry';
import { DayPhotoChoices } from './DayPhotoChoices';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { SelectedModelControl } from '../layout/SelectedModelControl';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { appColors } from '../layout/appColors';
import { ClassificationProgressRing } from '../medicalAppointments/ClassificationProgress';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey } from './dietSession';
import { useDayProgressAnnouncements } from './useDayProgressAnnouncements';
import { useDayClassification } from './useDayClassification';

type Props = {
  day: string;
  actions: DietRouteActions;
  manual: () => void;
  disabled?: boolean;
};
export function DayClassification(props: Props) {
  const [visible, setVisible] = useState(false);
  return visible ? (
    <Panel {...props} close={() => setVisible(false)} />
  ) : (
    <View testID="diet-day-classification">
      <Text>{t('diet.day.libraryNotice')}</Text>
      <AppButton
        disabled={props.disabled}
        variant="secondary"
        title={
          props.day === localDateKey()
            ? t('diet.day.today')
            : t('diet.day.chosenDate')
        }
        onPress={() => {
          if (!props.disabled) setVisible(true);
        }}
      />
    </View>
  );
}

function Panel({ day, actions, manual, close }: Props & { close: () => void }) {
  const flow = useDayClassification(day, actions, close);
  const { scan, phase, message, checked, results, target, granted, count } =
    flow;
  const [expanded, setExpanded] = useState(false);
  const focus = useAccessibilityFocus<ComponentRef<typeof View>>(phase);
  const sending = phase === 'sending';
  useDayProgressAnnouncements(sending, count, checked.size);
  const busy = sending || phase === 'saving' || phase === 'loading';
  const denied = scan?.access === 'denied' || scan?.access === 'restricted';
  const photos = scan?.fresh ?? [];
  const entries = photos.filter(p => !results || results.has(p.assetLocalId));
  const settings = () => {
    close();
    actions.push('settings-provider');
  };
  const cancel = () => {
    if (sending) flow.cancel();
    else if (phase !== 'saving') close();
  };
  return (
    <Modal presentationStyle="pageSheet" onRequestClose={cancel}>
      <ScrollView style={styles.page} contentContainerStyle={styles.list}>
        <View accessible ref={focus} accessibilityRole="header">
          <Text>
            {day} · {results ? t('diet.day.results') : t('diet.day.title')}
          </Text>
        </View>
        {target ? (
          <SelectedModelControl
            local={false}
            name={t('diet.day.model', {
              recipient: target.recipient,
              model: target.modelName,
            })}
            onPress={busy || flow.imports.failed.length ? undefined : settings}
          />
        ) : null}
        {results && ![...results.values()].includes('food') && count > 0 ? (
          <Text>{t('diet.day.noFood')}</Text>
        ) : null}
        {message ? <Text accessibilityRole="alert">{message}</Text> : null}
        {phase === 'loading' ? <Text>{t('diet.day.loading')}</Text> : null}
        {phase === 'saving' ? <Text>{t('diet.day.saving')}</Text> : null}
        {sending ? (
          <>
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={t('diet.day.running')}
              accessibilityValue={{ min: 0, max: checked.size, now: count }}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <ClassificationProgressRing
                  classified={count}
                  total={checked.size}
                  size={160}
                  saving={false}
                />
              </View>
            </View>
            <Text>
              {t('diet.day.progress', { count, total: checked.size })}
            </Text>
            <Text>{t('diet.day.cancelHint')}</Text>
          </>
        ) : null}
        {!busy && flow.imports.failed.length ? (
          <DayImportRetry imports={flow.imports} />
        ) : !busy ? (
          <>
            {!target ? (
              <AppButton title={t('diet.day.openModel')} onPress={settings} />
            ) : null}
            {denied ? <Text>{t('diet.day.denied')}</Text> : null}
            {scan?.access === 'limited' ? (
              <>
                <Text>
                  {t('diet.day.limited', { count: scan.ids?.length ?? 0 })}
                </Text>
                <AppButton
                  title={t('diet.day.extend')}
                  onPress={() => flow.load(false, true)}
                />
              </>
            ) : null}
            {denied || scan?.access === 'limited' ? (
              <AppButton
                title={t('diet.openSettings')}
                onPress={() => Linking.openSettings()}
              />
            ) : null}
            {scan?.more ? <Text>{t('diet.day.limit')}</Text> : null}
            {scan && !denied ? (
              <>
                <Text>
                  {t('diet.day.scan', {
                    registered: scan.registered,
                    skipped: scan.skipped,
                    failed: scan.failed,
                  })}
                </Text>
                {scan.failed ? <Text>{t('diet.day.missing')}</Text> : null}
                {!photos.length ? (
                  <Text>
                    {scan.ids?.length
                      ? t('diet.day.noFresh')
                      : t('diet.day.empty')}
                  </Text>
                ) : null}
                {photos.length && !results ? (
                  <>
                    <Text>
                      {t('diet.day.disclosure', { count: checked.size })}
                    </Text>
                    <AppButton
                      title={
                        expanded ? t('diet.day.collapse') : t('diet.day.check')
                      }
                      variant="secondary"
                      onPress={() => setExpanded(!expanded)}
                    />
                  </>
                ) : null}
                {results ? (
                  <>
                    <Text accessibilityLiveRegion="polite">
                      {t('diet.day.summary', {
                        count,
                        selected: checked.size,
                        other: [...results.values()].filter(v => v === 'other')
                          .length,
                      })}
                    </Text>
                    <AppButton
                      title={
                        expanded ? t('diet.day.candidates') : t('diet.day.all')
                      }
                      onPress={() => setExpanded(!expanded)}
                    />
                  </>
                ) : null}
                <DayPhotoChoices
                  entries={entries}
                  expanded={expanded}
                  flow={flow}
                />
                {results && entries.length ? (
                  <AppButton
                    title={
                      checked.size
                        ? t('diet.day.review', { count: checked.size })
                        : t('diet.day.excludeAll')
                    }
                    onPress={flow.review}
                  />
                ) : null}
                {!results && photos.length ? (
                  <AppButton
                    disabled={!checked.size}
                    title={granted ? t('diet.day.start') : t('diet.day.grant')}
                    onPress={() => {
                      setExpanded(false);
                      flow.start();
                    }}
                  />
                ) : null}
                {results || scan.skipped ? (
                  <AppButton
                    variant="secondary"
                    title={t('diet.day.rescan')}
                    onPress={() => flow.load(true)}
                  />
                ) : null}
              </>
            ) : null}
            <AppButton
              variant="secondary"
              title={t('diet.day.manual')}
              onPress={() => {
                close();
                manual();
              }}
            />
          </>
        ) : null}
        <AppButton
          variant="cancel"
          disabled={phase === 'saving'}
          title={t('diet.cancel')}
          onPress={cancel}
        />
      </ScrollView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  page: { backgroundColor: appColors.background },
  list: { padding: appSpacing.xxl, gap: appSpacing.lg },
});
