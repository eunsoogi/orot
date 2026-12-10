import { StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/storage';
import type {
  RestoredSavedVisitQuestions,
  RestoredVisitQuestion,
} from '../aiFeatures/integration/savedVisitQuestionTypes';
import { formatDateTime, t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appointmentTimeLabel } from './nextAppointment';
import { ManualVisitRecords } from '../ragConversation/ManualVisitRecords';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import {
  DOCUMENT_CAVEAT_CODE,
  documentCaveatText,
} from '../nextVisitQuestions/documentCaveat';

/** This read-only grouping does not reinterpret a saved date as the appointment's current date. */
export function VisitDayQuestionsContent({
  appointment,
  saved,
  presentation = 'standalone',
}: {
  readonly appointment: Appointment;
  readonly saved: RestoredSavedVisitQuestions;
  readonly presentation?: 'standalone' | 'overview';
}) {
  const current: RestoredVisitQuestion[] = [];
  const historical = new Map<number | null, RestoredVisitQuestion[]>();
  const date = Date.parse(appointment.effectiveAt);
  for (const question of saved.questions) {
    const savedDate = saved.savedAppointmentDates?.get(question.identity.id);
    const timestamp = Date.parse(savedDate ?? '');
    if (timestamp === date) current.push(question);
    else {
      const key = Number.isFinite(timestamp) ? timestamp : null;
      const group = historical.get(key) ?? [];
      group.push(question);
      historical.set(key, group);
    }
  }
  // Overview already identifies the visit in the surrounding section.
  // The standalone route still reports restoration metadata.
  const showsMetadata = presentation === 'standalone';
  // A warning (such as a cited health period that changed after review) is
  // shown everywhere the questions are, as Conversation and Visit do; only
  // informational provenance stays on the standalone route.
  const showsNotice =
    !!saved.restorationNotice && (showsMetadata || saved.restorationWarning);
  // Every saved question is shown, in the current or an earlier-date group.
  const documentCaveat = documentCaveatText(saved.questions);
  return (
    <>
      {showsMetadata ? (
        <View
          style={[styles.surface, styles.withIcon]}
          testID="visit-day-appointment"
        >
          <View style={styles.icon}>
            <AppSymbol name="calendar" color={appColors.primaryText} />
          </View>
          <View style={styles.copy}>
            <AppText style={styles.label}>
              {t('visitDayQuestions.selectedAppointment')}
            </AppText>
            {appointment.clinicLabel ? (
              <AppText style={styles.sectionTitle}>
                {appointment.clinicLabel}
              </AppText>
            ) : null}
            <AppText style={styles.date}>
              {appointmentTimeLabel(appointment)}
            </AppText>
          </View>
        </View>
      ) : null}
      {showsMetadata || current.length > 0 ? (
        <View style={styles.group} testID="visit-day-current-questions">
          {showsMetadata ? (
            <AppText accessibilityRole="header" style={styles.sectionTitle}>
              {t('visitDayQuestions.currentQuestions')}
            </AppText>
          ) : null}
          {current.length ? (
            <QuestionCards questions={current} numbered={showsMetadata} />
          ) : (
            <AppText style={styles.supporting}>
              {t('visitDayQuestions.empty')}
            </AppText>
          )}
        </View>
      ) : null}
      {[...historical]
        .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
        .map(([time, questions]) => (
          <View
            key={time ?? 'unknown'}
            style={styles.group}
            testID="visit-day-historical-questions"
          >
            <AppText accessibilityRole="header" style={styles.sectionTitle}>
              {t(
                time === null
                  ? 'visitDayQuestions.unknownDate'
                  : 'visitDayQuestions.originalDate',
              )}
            </AppText>
            {time !== null ? (
              <AppText style={styles.supporting}>
                {formatDateTime(new Date(time))}
              </AppText>
            ) : null}
            <QuestionCards questions={questions} numbered={showsMetadata} />
          </View>
        ))}
      {documentCaveat ? (
        <AppText
          accessibilityRole="text"
          style={styles.supporting}
          testID={`visit-day-document-caveat-${DOCUMENT_CAVEAT_CODE}`}
        >
          {documentCaveat}
        </AppText>
      ) : null}
      {showsMetadata ? (
        <ManualVisitRecords
          key={appointment.id}
          appointmentId={appointment.id}
          onlyDeletedSources
        />
      ) : null}
      {showsNotice && showsMetadata ? (
        <View
          style={[styles.surface, styles.withIcon]}
          testID="visit-day-provenance"
        >
          <AppSymbol
            name={
              saved.restorationWarning
                ? 'exclamationmark.circle'
                : 'info.circle'
            }
            color={appColors.secondary}
          />
          <View style={styles.copy}>
            <AppText style={styles.sectionTitle}>
              {t('visitDayQuestions.provenance')}
            </AppText>
            <AppText accessibilityRole="alert" style={styles.supporting}>
              {saved.restorationNotice}
            </AppText>
          </View>
        </View>
      ) : showsNotice ? (
        <AppText accessibilityRole="alert" style={styles.supporting}>
          {saved.restorationNotice}
        </AppText>
      ) : null}
    </>
  );
}

function QuestionCards({
  questions,
  numbered,
}: {
  readonly questions: readonly RestoredVisitQuestion[];
  readonly numbered: boolean;
}) {
  return questions.map((question, index) => (
    <View
      key={question.identity.id}
      style={
        numbered ? [styles.surface, styles.withIcon] : styles.overviewQuestion
      }
    >
      {numbered ? (
        <AppText accessibilityElementsHidden style={styles.number}>
          {index + 1}
        </AppText>
      ) : null}
      <View style={styles.copy}>
        <AppText
          style={styles.question}
          testID={`visit-day-question-${question.identity.id}`}
        >
          {question.questionText}
        </AppText>
        {question.rationale ? (
          <AppText style={styles.supporting}>{question.rationale}</AppText>
        ) : null}
      </View>
    </View>
  ));
}

const styles = StyleSheet.create({
  overviewQuestion: { paddingVertical: appSpacing.xs },
  group: { gap: appSpacing.compact },
  surface: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
  },
  withIcon: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.md,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: appRadii.md,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: appColors.primarySoft,
  },
  copy: { flex: 1, minWidth: 0, gap: appSpacing.tight },
  label: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  date: {
    fontSize: appFontSizes.headline,
    fontWeight: '600',
    lineHeight: appLineHeights.body,
  },
  sectionTitle: {
    fontSize: appFontSizes.body,
    fontWeight: '700',
    lineHeight: appLineHeights.callout,
  },
  question: {
    fontSize: appFontSizes.body,
    fontWeight: '600',
    lineHeight: appLineHeights.body,
  },
  number: { color: appColors.primaryText, fontWeight: '700' },
  supporting: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
