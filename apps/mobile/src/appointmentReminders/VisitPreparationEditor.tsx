import { StyleSheet, TextInput, View } from 'react-native';
import type { Appointment } from '@orot/storage';
import type { RestoredSavedVisitQuestions } from '../aiFeatures/integration/savedVisitQuestionTypes';
import { formatDateTime, t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { useVisitPreparationEditor } from './useVisitPreparationEditor';
export function VisitPreparationEditor({
  appointment,
  saved,
}: {
  appointment: Appointment;
  saved: RestoredSavedVisitQuestions;
}) {
  const {
    loaded,
    draft,
    editing,
    failed,
    busy,
    setDraft,
    setEditing,
    reload,
    close,
    save,
    setQuestion,
    move,
  } = useVisitPreparationEditor({ appointment, saved });
  if (!draft || !loaded)
    return (
      <View style={styles.group}>
        <AppText accessibilityRole={failed ? 'alert' : undefined}>
          {t(
            failed
              ? 'visitPreparation.unavailable'
              : 'appointments.preparation.loading',
          )}
        </AppText>
        {failed ? (
          <AppButton
            title={t('appointments.preparation.retry')}
            onPress={reload}
          />
        ) : null}
      </View>
    );

  const originalDates = saved.savedAppointmentDates;
  const showQuestionDate = (id: string) => {
    const date = originalDates?.get(id);
    if (Date.parse(date ?? '') === Date.parse(appointment.effectiveAt))
      return null;
    return (
      <AppText>
        {date
          ? t('visitDayQuestions.originalDate') +
            ' ' +
            formatDateTime(new Date(date))
          : t('visitDayQuestions.unknownDate')}
      </AppText>
    );
  };
  const choices = new Map(
    loaded.recent.map(row => [
      row.id,
      row.title ?? formatDateTime(new Date(row.createdAt)),
    ]),
  );
  for (const row of loaded.references) {
    if (!choices.has(row.id))
      choices.set(
        row.id,
        row.title ??
          t(
            row.available
              ? 'visitPreparation.untitledRecord'
              : 'visitPreparation.missingRecord',
          ),
      );
  }
  return (
    <View style={styles.group} testID="visit-preparation-workspace">
      {draft.appointmentDate !== appointment.effectiveAt ? (
        <AppText accessibilityRole="alert">
          {t('visitPreparation.rescheduled')}{' '}
          {formatDateTime(new Date(draft.appointmentDate))}
        </AppText>
      ) : null}
      <AppText accessibilityRole="header">
        {t('appointments.preparation.savedQuestions')}
      </AppText>
      {!draft.questions.some(row => editing || row.included) ? (
        <AppText>{t('appointments.preparation.noQuestions')}</AppText>
      ) : null}
      {draft.questions.map((row, index) =>
        editing ? (
          <View key={row.id} style={styles.group}>
            {showQuestionDate(row.id)}
            <TextInput
              accessibilityLabel={t('visitPreparation.question', {
                number: index + 1,
              })}
              editable={!busy}
              maxLength={4000}
              multiline
              onChangeText={text => setQuestion(index, { text })}
              style={styles.input}
              value={row.text}
            />
            <AppButton
              title={t(
                row.included
                  ? 'visitPreparation.exclude'
                  : 'visitPreparation.include',
              )}
              accessibilityLabel={t(
                row.included
                  ? 'visitPreparation.excludeQuestion'
                  : 'visitPreparation.includeQuestion',
                { number: index + 1 },
              )}
              accessibilityState={{ selected: row.included }}
              disabled={busy}
              onPress={() => setQuestion(index, { included: !row.included })}
              variant="secondary"
            />
            <AppButton
              title={t('visitPreparation.up')}
              accessibilityLabel={t('visitPreparation.upQuestion', {
                number: index + 1,
              })}
              disabled={busy || index === 0}
              onPress={() => move(index, -1)}
              variant="text"
            />
            <AppButton
              title={t('visitPreparation.down')}
              accessibilityLabel={t('visitPreparation.downQuestion', {
                number: index + 1,
              })}
              disabled={busy || index === draft.questions.length - 1}
              onPress={() => move(index, 1)}
              variant="text"
            />
          </View>
        ) : row.included ? (
          <View key={row.id}>
            <AppText>{row.text}</AppText>
            {showQuestionDate(row.id)}
          </View>
        ) : null,
      )}
      {!editing && saved.restorationNotice ? (
        <AppText>{saved.restorationNotice}</AppText>
      ) : null}
      <AppText accessibilityRole="header">
        {t('visitPreparation.references')}
      </AppText>
      {editing
        ? [...choices].map(([id, label]) => {
            const selected = draft.sourceIds.includes(id);
            return (
              <AppButton
                key={id}
                title={label}
                accessibilityState={{ selected }}
                disabled={
                  busy ||
                  (!selected &&
                    loaded.references.some(
                      row => row.id === id && !row.available,
                    ))
                }
                onPress={() =>
                  setDraft({
                    ...draft,
                    sourceIds: selected
                      ? draft.sourceIds.filter(value => value !== id)
                      : [...draft.sourceIds, id],
                  })
                }
                variant={selected ? 'primary' : 'secondary'}
              />
            );
          })
        : draft.sourceIds.map(id => (
            <AppText key={id}>
              {choices.get(id) ?? t('visitPreparation.missingRecord')}
            </AppText>
          ))}
      <AppText accessibilityRole="header">{t('visitPreparation.note')}</AppText>
      {editing ? (
        <TextInput
          accessibilityLabel={t('visitPreparation.note')}
          editable={!busy}
          maxLength={8000}
          multiline
          onChangeText={note => setDraft({ ...draft, note })}
          style={styles.input}
          testID="visit-preparation-note"
          value={draft.note}
        />
      ) : (
        <AppText>{draft.note || t('visitPreparation.noNote')}</AppText>
      )}
      {failed ? (
        <AppText accessibilityRole="alert">
          {t('visitPreparation.saveFailed')}
        </AppText>
      ) : null}
      {editing ? (
        <>
          <AppButton
            title={t('appointments.actions.save')}
            onPress={save}
            busy={busy}
            disabled={draft.questions.some(row => !row.text.trim())}
            testID="visit-preparation-save"
          />
          <AppButton
            title={t('appointments.actions.close')}
            disabled={busy}
            variant="text"
            onPress={close}
          />
        </>
      ) : (
        <AppButton
          title={t('visitPreparation.edit')}
          onPress={() => setEditing(true)}
          testID="visit-preparation-edit"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 12 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.secondary,
    color: appColors.primaryText,
    borderRadius: 12,
    fontSize: 17,
    minHeight: 48,
    padding: 12,
  },
});
