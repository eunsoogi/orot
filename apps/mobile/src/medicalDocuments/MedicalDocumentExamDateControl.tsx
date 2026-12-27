import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { DateSelectionSheet } from '../dateSelection/DateSelectionSheet';
import { medicalDocumentExamDate } from './medicalDocumentExamDate';
import type { SetMedicalDocumentExamDate } from './medicalDocumentExamDateService';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { deviceTimeZone } from '../i18n/civilTime';

interface MedicalDocumentExamDateControlProps {
  readonly sourceId: string;
  readonly effectiveAt?: string;
  readonly setExamDate: SetMedicalDocumentExamDate;
  readonly timeZone?: () => string;
}

/**
 * Lets the user confirm the exam date written on a saved document. AI features
 * show "unknown" until this is set; the import time is never used instead.
 * A dismissed sheet changes nothing, and a failed save keeps the previous date.
 * While saving it says so and marks the pressed button busy; after a commit it
 * confirms the save, even when the follow-up read failed (that case is a
 * stored date, not a save failure). iOS has no live regions, so each status is
 * also announced to VoiceOver.
 */
export function MedicalDocumentExamDateControl({
  sourceId,
  effectiveAt,
  setExamDate,
  timeZone = deviceTimeZone,
}: MedicalDocumentExamDateControlProps) {
  const [examDate, setDisplayedDate] = useState(
    medicalDocumentExamDate({ effectiveAt }),
  );
  const [busy, setBusy] = useState<'choose' | 'clear' | undefined>();
  const [notice, setNotice] = useState<
    'saved' | 'cleared' | 'saved_unconfirmed' | undefined
  >();
  const [request, setRequest] = useState({ id: 0, date: '' });
  const pending = useRef(false);

  const status = busy
    ? t('medicalDocument.examDate.saving')
    : notice === 'cleared'
      ? t('medicalDocument.examDate.cleared')
      : notice === 'saved_unconfirmed'
        ? t('medicalDocument.examDate.savedUnconfirmed')
        : notice
          ? t('medicalDocument.examDate.saved')
          : undefined;
  useEffect(() => {
    if (Platform.OS === 'ios' && status)
      AccessibilityInfo.announceForAccessibility(status);
  }, [status]);

  async function save(localDate: string | null) {
    setBusy(localDate === null ? 'clear' : 'choose');
    setNotice(undefined);
    try {
      const result = await setExamDate(sourceId, localDate, timeZone());
      if (result.status === 'saved') {
        setDisplayedDate(medicalDocumentExamDate(result.document));
        setNotice(localDate === null ? 'cleared' : 'saved');
      } else {
        setDisplayedDate(result.examDate);
        setNotice('saved_unconfirmed');
      }
    } catch {
      Alert.alert(t('medicalDocument.examDate.saveFailed'));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <View style={styles.field} testID="medical-document-exam-date">
      <Text style={styles.label}>
        {t('medicalDocument.examDate.label')}{' '}
        <Text testID="medical-document-exam-date-value">
          {examDate ?? t('medicalDocument.examDate.unknown')}
        </Text>
      </Text>
      <Text style={styles.hint}>{t('medicalDocument.examDate.hint')}</Text>
      {status ? (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.hint}
          testID="medical-document-exam-date-status"
        >
          {status}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          variant="secondary"
          busy={busy === 'choose'}
          disabled={busy !== undefined}
          title={t('medicalDocument.examDate.choose')}
          onPress={() => {
            if (pending.current) return;
            pending.current = true;
            setRequest(previous => ({
              id: previous.id + 1,
              date: examDate ?? '',
            }));
          }}
          testID="medical-document-exam-date-choose"
        />
        {examDate ? (
          <Button
            variant="secondary"
            busy={busy === 'clear'}
            disabled={busy !== undefined}
            title={t('medicalDocument.examDate.clear')}
            onPress={() => {
              save(null).catch(() => undefined);
            }}
            testID="medical-document-exam-date-clear"
          />
        ) : null}
      </View>
      <DateSelectionSheet
        request={request}
        onResult={result => {
          // Only the sheet this control opened may write a date.
          const accepts = pending.current;
          pending.current = false;
          if (!accepts) return;
          if (result.date) save(result.date).catch(() => undefined);
          if (result.error)
            Alert.alert(t('medicalDocument.examDate.pickerFailed'));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: appSpacing.sm },
  label: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  hint: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.compact },
});
