import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { MedicalDocumentImportAction } from '../medicalDocuments/MedicalDocumentImportAction';
import type { MedicalDocumentImportService } from '../medicalDocuments/medicalDocumentImportService';
import { useMedicalDocumentImport } from '../medicalDocuments/useMedicalDocumentImport';
import { RecordsDocumentReview } from './RecordsDocumentReview';

const sources = ['files', 'photos'] as const;

/** Uses the same staged review as Records while the Overview draft stays mounted. */
export function MedicalDocumentImportRoute({
  service,
  onBack,
}: {
  readonly service?: MedicalDocumentImportService;
  readonly onBack: () => Promise<boolean>;
}) {
  const {
    activity,
    discardMedicalDocument,
    message,
    saveMedicalDocument,
    selectMedicalDocument,
    stagedDocument,
  } = useMedicalDocumentImport(service, false);
  const [pickerSource, setPickerSource] = useState<(typeof sources)[number]>();
  const [returnToOverview, setReturnToOverview] = useState(false);

  useEffect(() => {
    // Wait for the import owner's clean leave state before asking the guard to go back.
    if (!returnToOverview || activity !== null || stagedDocument) return;
    onBack().then(didLeave => {
      if (!didLeave) setReturnToOverview(false);
    });
  }, [activity, onBack, returnToOverview, stagedDocument]);

  const busy = activity !== null || returnToOverview;
  if (stagedDocument) {
    return (
      <RecordsDocumentReview
        document={stagedDocument}
        busy={busy}
        message={message}
        onSave={async () => {
          if (await saveMedicalDocument()) setReturnToOverview(true);
        }}
        onCancel={async () => {
          if (await discardMedicalDocument()) setReturnToOverview(true);
        }}
      />
    );
  }

  return (
    <View style={styles.chooser}>
      <PageHeading>{t('overview.firstUse.import')}</PageHeading>
      {sources.map(source => (
        <MedicalDocumentImportAction
          key={source}
          source={source}
          opening={activity === 'selecting' && pickerSource === source}
          disabled={busy}
          showDivider={source === 'files'}
          onPress={async () => {
            setPickerSource(source);
            if ((await selectMedicalDocument(source)) === false)
              setReturnToOverview(true);
          }}
        />
      ))}
      {message && <AppText accessibilityRole="alert">{message}</AppText>}
    </View>
  );
}

const styles = StyleSheet.create({
  chooser: { ...pageHeadingStyles.inset, gap: 8 },
});
