import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import {
  MaterialLibraryRow,
  MaterialLibraryRows,
  MaterialLibraryScreen,
  materialLibraryStyles,
} from '../layout/MaterialLibraryRows';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { formatDateTime, t } from '../i18n';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';

export { MedicalDocumentSourceView } from './MedicalDocumentSourceDetail';

interface MedicalDocumentSourceLibraryProps {
  readonly heading?: string;
  readonly footer?: ReactNode;
  readonly documents: readonly MedicalDocumentSourceRecord[];
  readonly loading: boolean;
  readonly openingSource: boolean;
  readonly interactionDisabled?: boolean;
  readonly message: string | null;
  readonly onOpenDocument: (sourceId: string) => void;
}

/** Lists only imported medical sources and keeps their saved provenance reachable from Records. */
export function MedicalDocumentSourceLibrary({
  heading,
  footer,
  documents,
  loading,
  openingSource,
  interactionDisabled = false,
  message,
  onOpenDocument,
}: MedicalDocumentSourceLibraryProps) {
  return (
    <MaterialLibraryScreen testID="medical-document-source-library">
      <Text accessibilityRole="header" style={materialLibraryStyles.heading}>
        {heading ?? t('medicalDocument.source.libraryTitle')}
      </Text>
      {loading ? (
        <Text testID="medical-document-source-loading">
          {t('medicalDocument.source.loading')}
        </Text>
      ) : documents.length === 0 && !message ? (
        <Text testID="medical-document-source-empty-list">
          {t('medicalDocument.source.emptyList')}
        </Text>
      ) : documents.length > 0 ? (
        <MaterialLibraryRows
          rowOwnedPaint
          testID="medical-document-catalog-rows"
        >
          {documents.map((document, index) => {
            const title =
              document.title ?? t('medicalDocument.source.untitled');
            const date = formatDateTime(new Date(document.ingestedAt));
            return (
              <MaterialLibraryRow
                accessibilityLabel={
                  heading
                    ? `${title}, ${t('medicalDocument.source.importedAt', { date })}`
                    : title
                }
                disabled={openingSource || interactionDisabled}
                divider={index + 1 < documents.length}
                key={document.id}
                onPress={() => onOpenDocument(document.id)}
                testID={`medical-document-source-${index}`}
                title={title}
                summary={date}
              />
            );
          })}
        </MaterialLibraryRows>
      ) : null}
      {openingSource ? (
        <Text accessibilityLiveRegion="polite">
          {t('medicalDocument.source.opening')}
        </Text>
      ) : null}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={styles.libraryStatus}>
          {message}
        </Text>
      ) : null}
      {footer}
    </MaterialLibraryScreen>
  );
}

const styles = StyleSheet.create({
  libraryStatus: { color: appColors.secondary, fontSize: 14, lineHeight: 20 },
});
