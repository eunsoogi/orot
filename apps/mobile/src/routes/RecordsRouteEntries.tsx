import { View, useWindowDimensions } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { t } from '../i18n';
import { MedicalDocumentImportAction } from '../medicalDocuments/MedicalDocumentImportAction';
import { RecordsMaterialLauncher } from './RecordsMaterialLauncher';
import { styles } from './recordsRouteEntryStyles';

interface RecordsRouteEntriesProps {
  readonly materialsActive?: boolean;
  readonly onOpenGeneratedReports?: () => void;
  readonly onOpenImportedMedicalDocuments?: () => void;
  readonly onOpenSavedRecordings: () => void;
  readonly onOpenSchedule?: () => void;
  readonly onOpenHealthLibrary: () => void;
  readonly onOpenHealthTimeline?: () => void;
  readonly onOpenManualHistory?: () => void;
  readonly medicalDocumentOpening: boolean;
  readonly medicalDocumentDisabled: boolean;
  readonly onImportMedicalDocument: () => void;
  readonly onImportMedicalPhoto: () => void;
}

/** Keep the Records heading on the same shared layout after removing capture. */
export function RecordsHeading() {
  return (
    <View style={styles.heading} testID="records-hub-header">
      <PageHeading style={styles.title} testID="records-title">
        {t('records.title')}
      </PageHeading>
    </View>
  );
}

/** Groups destinations separately from imports without adding a new vertical scroll owner. */
export function RecordsRouteEntries({
  materialsActive = true,
  onOpenGeneratedReports,
  onOpenImportedMedicalDocuments,
  onOpenManualHistory,
  onOpenSavedRecordings,
  onOpenSchedule,
  onOpenHealthLibrary,
  onOpenHealthTimeline,
  medicalDocumentOpening,
  medicalDocumentDisabled,
  onImportMedicalDocument,
  onImportMedicalPhoto,
}: RecordsRouteEntriesProps) {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.4;
  // Keep the approved destinations in launcher order; the tint reinforces, never replaces, their names.
  const items = [
    {
      icon: 'calendar',
      iconBackground: '#5e83d0',
      title: t('schedule.title'),
      onPress: onOpenSchedule,
      // A native document picker already owns the active route until it settles.
      disabled: medicalDocumentDisabled,
      testID: 'records-open-schedule',
    },
    {
      icon: 'waveform',
      iconBackground: '#8068ad',
      title: t('recording.library.title'),
      hint: t('records.savedRecordingsSummary'),
      onPress: onOpenSavedRecordings,
      testID: 'records-open-saved-recordings',
    },
    {
      icon: 'folder.badge.plus',
      iconBackground: '#3c8a92',
      title: t('records.healthRecords'),
      hint: t('healthRecords.description'),
      onPress: onOpenHealthLibrary,
      testID: 'records-open-health-library',
    },
    ...(onOpenHealthTimeline
      ? [
          {
            icon: 'clock',
            iconBackground: '#3c8a92',
            title: t('healthTimeline.title'),
            onPress: onOpenHealthTimeline,
            testID: 'records-open-health-timeline',
          },
        ]
      : []),
    {
      icon: 'bookmark',
      iconBackground: '#ae701c',
      title: t('savedMemory.title'),
      hint: t('records.conversationMemorySummary'),
      onPress: onOpenManualHistory,
      disabled: !materialsActive,
      testID: 'records-open-memory',
    },
    {
      icon: 'doc.on.doc',
      iconBackground: '#557da3',
      title: t('records.generatedConversationMaterials'),
      hint: t('records.generatedConversationMaterialsSummary'),
      onPress: onOpenGeneratedReports,
      disabled: !materialsActive,
      testID: 'records-open-generated-reports',
    },
    {
      icon: 'doc.text',
      iconBackground: '#447d70',
      title: t('medicalDocument.source.importedLibraryTitle'),
      onPress: onOpenImportedMedicalDocuments,
      disabled: !materialsActive || medicalDocumentDisabled,
      testID: 'records-open-imported-medical-documents',
    },
  ];
  return (
    <View style={styles.sections}>
      <View style={styles.section} testID="records-materials">
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {t('records.myMaterials')}
        </Text>
        <RecordsMaterialLauncher items={items} largeText={largeText} />
      </View>
      <View style={styles.section} testID="records-document-import">
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {t('records.importHeading')}
        </Text>
        <View style={[styles.importRow, largeText && styles.importStack]}>
          <MedicalDocumentImportAction
            compact
            opening={medicalDocumentOpening}
            disabled={medicalDocumentDisabled}
            onPress={onImportMedicalDocument}
          />
          <MedicalDocumentImportAction
            compact
            source="photos"
            opening={medicalDocumentOpening}
            disabled={medicalDocumentDisabled}
            onPress={onImportMedicalPhoto}
          />
        </View>
      </View>
    </View>
  );
}
