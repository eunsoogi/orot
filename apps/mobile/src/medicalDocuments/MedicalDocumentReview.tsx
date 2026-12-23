import { Image, Pressable, View } from 'react-native';
import type { StagedMedicalDocument } from './medicalDocumentNativeBridge';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { appSpacing } from '../layout/appSpacing';
import { styles } from './MedicalDocumentReview.styles';

interface MedicalDocumentReviewProps {
  readonly document: StagedMedicalDocument;
  readonly reviewGeneration: number;
  readonly busy: boolean;
  readonly message: string | null;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

interface MedicalDocumentReviewPreviewProps {
  readonly document: StagedMedicalDocument;
}

/** Keeps review status and save/discard actions attached to the selected staged request. */
export function MedicalDocumentReview({
  message,
  document,
  reviewGeneration,
  busy,
  onSave,
  onCancel,
}: MedicalDocumentReviewProps) {
  const saveLabel = busy
    ? t('medicalDocument.review.saving')
    : t('medicalDocument.review.save');
  const cancelLabel = t('medicalDocument.review.cancel');
  // Only the active route host knows what fits. Keep the commit registered
  // through rail contraction; let the shared host page the direct controls when needed.
  const hasRouteHost = useNavigationRouteActions(
    [
      {
        id: 'save-medical-document',
        label: saveLabel,
        navigationLabel: busy ? navigationText.saving : navigationText.save,
        accessibilityLabel: saveLabel,
        testID: 'medical-document-save',
        systemImageName: 'checkmark',
        directCommit: { kind: 'save' },
        disabled: busy,
        busy,
        onPress: onSave,
      },
      {
        id: 'cancel-medical-document',
        label: cancelLabel,
        accessibilityLabel: cancelLabel,
        testID: 'medical-document-cancel',
        systemImageName: 'xmark',
        directCommit: { kind: 'cancel' },
        disabled: busy,
        onPress: onCancel,
      },
    ],
    true,
    reviewGeneration,
  );
  const heading = (
    <PageHeading testID="medical-document-review-title">
      {t('medicalDocument.review.title')}
    </PageHeading>
  );
  // This review replaces the Records page. Lend its existing heading and
  // seam to the common measured title owner, never an extra action row.
  const hostedHeading = useNavigationRegisteredRouteHeading(heading, {
    gap: appSpacing.cozy,
    enabled: hasRouteHost,
  });
  return (
    <View
      style={[styles.detailsPanel, hostedHeading && styles.hostedHeadingBody]}
      testID="medical-document-review-details"
    >
      {hostedHeading ? null : heading}
      <Text style={styles.filename} testID="medical-document-review-filename">
        {document.displayName}
      </Text>
      <Text
        style={styles.description}
        testID="medical-document-review-description"
      >
        {t('medicalDocument.review.description')}
      </Text>
      {document.previewData ? (
        <Text style={styles.description}>
          {t('medicalDocument.review.photoReselect')}
        </Text>
      ) : null}
      {message ? (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.status}
          testID="medical-document-import-status"
        >
          {message}
        </Text>
      ) : null}

      {!hasRouteHost ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onSave}
          style={[styles.saveButton, busy && styles.disabled]}
          testID="medical-document-save"
        >
          <Text style={styles.saveText}>{saveLabel}</Text>
        </Pressable>
      ) : null}
      {!hasRouteHost ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onCancel}
          style={[styles.cancelButton, busy && styles.disabled]}
          testID="medical-document-cancel"
        >
          <Text style={styles.cancelText}>{cancelLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Contributes every extracted page's intrinsic height to the Records scene's scroll owner. */
export function MedicalDocumentReviewPreview({
  document,
}: MedicalDocumentReviewPreviewProps) {
  return (
    <View
      style={styles.previewPanel}
      testID="medical-document-review-preview-panel"
    >
      <View
        accessibilityLabel={t('medicalDocument.review.content')}
        style={[styles.preview, styles.previewContent]}
        testID="medical-document-review-content"
      >
        {document.previewData ? (
          <Image
            accessibilityLabel={t('medicalDocument.review.originalPhoto')}
            source={{ uri: document.previewData }}
            resizeMode="contain"
            style={styles.originalPhoto}
            testID="medical-document-review-original-photo"
          />
        ) : null}
        {document.sections.map((section, index) => (
          <View
            key={section.id}
            style={styles.section}
            testID={`medical-document-review-section-${index}`}
          >
            {section.pageNumber === undefined ? null : (
              <Text
                style={styles.page}
                testID={`medical-document-review-page-${index}`}
              >
                {t('medicalDocument.review.page', { page: section.pageNumber })}
              </Text>
            )}
            <Text
              selectable
              style={styles.text}
              testID={`medical-document-review-text-${index}`}
            >
              {section.text}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
