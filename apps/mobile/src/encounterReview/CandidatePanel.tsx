import { t } from '../i18n';
import { StyleSheet, TextInput, View } from 'react-native';
import type { EncounterCandidate, EncounterPending } from '@orot/agent-runtime';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { reviewCopy as copy } from './strings';
import { materialLibraryStyles } from '../layout/MaterialLibraryRows';
import { appColors } from '../layout/appColors';
import { useInputObservation } from './useInputObservation';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Keeps identity, kind, speaker and evidence fixed while supported text fields stay editable in one reflowing card. */
export function CandidatePanel({
  candidate,
  pending,
  selected,
  divider = false,
  onToggle,
  onEdit,
}: {
  candidate: EncounterCandidate;
  pending: EncounterPending;
  selected: boolean;
  divider?: boolean;
  onToggle: () => void;
  onEdit: (field: 'text' | 'dosageInstruction', text: string) => void;
}) {
  const onChangeText = useInputObservation(
    candidate.id === 'candidate-0',
    candidate.text,
    text => onEdit('text', text),
  );
  return (
    <View
      style={[styles.candidate, divider && materialLibraryStyles.divider]}
      testID={`encounter-${candidate.id}`}
    >
      <View style={styles.heading}>
        <AppText accessibilityRole="header" style={styles.kind}>
          {candidate.kind === 'medication'
            ? t('candidateDisplay.medication')
            : t('candidateDisplay.plan')}
        </AppText>
        <AppText style={styles.speaker}>
          {t('candidateDisplay.unknownSpeaker')}
        </AppText>
      </View>
      <AppButton
        title={selected ? copy.exclude : copy.include}
        accessibilityLabel={`${selected ? copy.exclude : copy.include}: ${candidate.text}`}
        accessibilityState={{ selected }}
        onPress={onToggle}
        testID={`encounter-select-${candidate.id}`}
        variant="secondary"
      />
      <View style={styles.fields}>
        <TextInput
          multiline
          style={styles.input}
          value={candidate.text}
          accessibilityLabel={copy.text}
          maxLength={2000}
          onChangeText={onChangeText}
          testID={`encounter-text-${candidate.id}`}
        />
        {candidate.kind === 'medication' ? (
          <TextInput
            multiline
            style={styles.input}
            value={candidate.dosageInstruction ?? ''}
            maxLength={1000}
            accessibilityLabel={copy.dosage}
            onChangeText={text => onEdit('dosageInstruction', text)}
            testID={`encounter-dosage-${candidate.id}`}
          />
        ) : null}
      </View>
      <View style={styles.evidenceList}>
        {candidate.evidence.map((evidence, index) => {
          const segment = pending.segments.find(
            value => value.id === evidence.segmentId,
          );
          return (
            <View
              key={index}
              style={[
                styles.evidence,
                index < candidate.evidence.length - 1 &&
                  materialLibraryStyles.divider,
              ]}
              testID={`encounter-evidence-${candidate.id}-${index}`}
            >
              <AppText>{evidence.quote}</AppText>
              <AppText style={styles.evidenceDetail}>
                {t('candidateDisplay.revision', {
                  revision: String(segment?.revision),
                })}
              </AppText>
              <AppText style={styles.evidenceDetail}>
                {t('candidateDisplay.range', {
                  start: evidence.startOffset,
                  end: evidence.endOffset,
                  audioStart: String(segment?.audioRange.startMs),
                  audioEnd: String(segment?.audioRange.endMs),
                })}
              </AppText>
            </View>
          );
        })}
      </View>
      {pending.conflicts
        .filter(conflict => conflict.candidateId === candidate.id)
        .map(conflict => (
          <View key={conflict.recordId} style={styles.conflict}>
            <AppText accessibilityRole="alert" style={styles.conflictText}>
              {t('candidateDisplay.conflict', {
                description: conflict.description,
              })}
            </AppText>
          </View>
        ))}
    </View>
  );
}
const styles = StyleSheet.create({
  candidate: { gap: appSpacing.md, paddingVertical: appSpacing.cozy },
  heading: { gap: appSpacing.xs },
  kind: {
    fontSize: appFontSizes.body,
    fontWeight: '600',
    lineHeight: appLineHeights.callout,
  },
  speaker: { color: appColors.secondary },
  fields: { gap: appSpacing.md },
  evidenceList: { gap: appSpacing.micro },
  evidence: { gap: appSpacing.tight, paddingVertical: appSpacing.compact },
  evidenceDetail: {
    color: appColors.secondary,
    lineHeight: appLineHeights.subhead,
  },
  conflict: {
    padding: appSpacing.md,
    borderRadius: appRadii.sm,
    backgroundColor: appColors.warningSurface,
  },
  conflictText: {
    color: appColors.warning,
    lineHeight: appLineHeights.callout,
  },
  input: {
    color: appColors.text,
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderWidth: 1,
    borderRadius: appRadii.sm,
    minHeight: 72,
    padding: appSpacing.md,
    lineHeight: appLineHeights.callout,
    textAlignVertical: 'top',
  },
});
