import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { MedicalDocumentImportAction } from '../medicalDocuments/MedicalDocumentImportAction';
import type { NavigationRouteActions } from '../navigation/navigationRouteContracts';
import type { AppNavigationRoute } from './appNavigationRoute';
import { useOverviewImportFeedback } from './overview/OverviewImportFeedback';
import type {
  MedicalDocumentImportService,
  MedicalDocumentSaveResult,
} from '../medicalDocuments/medicalDocumentImportService';
import { useMedicalDocumentImport } from '../medicalDocuments/useMedicalDocumentImport';
import { RecordsDocumentReview } from './RecordsDocumentReview';
import { appSpacing } from '../layout/appSpacing';

const sources = ['files', 'photos'] as const;

/** Uses the same staged review as Records while the Overview draft stays mounted. */
export function MedicalDocumentImportRoute({
  service,
  actions,
}: {
  readonly service?: MedicalDocumentImportService;
  readonly actions: NavigationRouteActions<AppNavigationRoute>;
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
  const [completion, setCompletion] = useState<
    MedicalDocumentSaveResult | 'cancelled'
  >();
  const { setResult } = useOverviewImportFeedback();

  useEffect(() => {
    // The picker or save can finish after this scene has lost its logical route key.
    if (!completion || activity !== null || stagedDocument) return;
    if (!actions.ownership?.isCurrent()) {
      setCompletion(undefined);
      return;
    }
    actions.onBack().then(didLeave => {
      if (didLeave) {
        if (completion !== 'cancelled') setResult(completion);
      } else {
        setCompletion(undefined);
      }
    });
  }, [activity, actions, completion, setResult, stagedDocument]);

  const busy = activity !== null || completion !== undefined;
  if (stagedDocument) {
    return (
      <RecordsDocumentReview
        document={stagedDocument}
        busy={busy}
        message={message}
        onSave={async () => {
          const result = await saveMedicalDocument();
          if (result) setCompletion(result);
        }}
        onCancel={async () => {
          if (await discardMedicalDocument()) setCompletion('cancelled');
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
              setCompletion('cancelled');
          }}
        />
      ))}
      {message && <AppText accessibilityRole="alert">{message}</AppText>}
    </View>
  );
}

const styles = StyleSheet.create({
  chooser: { ...pageHeadingStyles.inset, gap: appSpacing.sm },
});
