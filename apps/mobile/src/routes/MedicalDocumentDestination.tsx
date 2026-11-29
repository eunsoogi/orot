import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { medicalDocumentImportService } from '../medicalDocuments/medicalDocumentImportService';
import { MedicalDocumentSourceLibrary } from '../medicalDocuments/MedicalDocumentSourceView';
import { useImportedMedicalDocumentCatalog } from './useImportedMedicalDocumentCatalog';
import { MedicalDocumentDetailRoute } from './MedicalDocumentDetailRoute';

type DetailProps = Parameters<typeof MedicalDocumentDetailRoute>[0];
type CatalogProps = Pick<DetailProps, 'active' | 'service' | 'ownership'> & {
  readonly openDocument?: (id: string) => void;
};

/** The catalog navigates by saved source ID, never by its title or underlying file URL. */
export function MedicalDocumentDestination({
  catalog,
  openDocument,
  ...detail
}: DetailProps &
  Pick<CatalogProps, 'openDocument'> & { readonly catalog: boolean }) {
  return catalog ? (
    <ImportedMedicalDocuments
      active={detail.active}
      service={detail.service}
      ownership={detail.ownership}
      openDocument={openDocument}
    />
  ) : (
    <MedicalDocumentDetailRoute {...detail} />
  );
}

function ImportedMedicalDocuments({
  active,
  service = medicalDocumentImportService,
  ownership,
  openDocument,
}: CatalogProps) {
  // The display stays mounted across Back; only outgoing tap work is retired.
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const { state, opening, retry, open, ready, canOpen, thumbnailScope } =
    useImportedMedicalDocumentCatalog({
      active,
      service,
      ownership,
      openDocument,
    });
  return (
    <AdaptiveColumns
      testID="medical-document-catalog-layout"
      active={active}
      primary={
        <MedicalDocumentSourceLibrary
          heading={t('medicalDocument.source.importedLibraryTitle')}
          documents={ready && state.status === 'ready' ? state.rows : []}
          loading={
            state.status === 'loading' || (state.status === 'ready' && !ready)
          }
          message={
            state.status === 'unavailable'
              ? t('medicalDocument.source.loadError')
              : null
          }
          openingSource={opening}
          interactionDisabled={!canOpen}
          thumbnailScope={canOpen ? thumbnailScope : undefined}
          onOpenDocument={id => {
            open(id).catch(() => undefined);
          }}
          footer={
            state.status === 'unavailable' ? (
              <AppButton
                variant="secondary"
                testID="medical-document-catalog-retry"
                title={t('appointments.retry')}
                onPress={retry}
              />
            ) : null
          }
        />
      }
    />
  );
}
