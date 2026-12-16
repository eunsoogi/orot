import { MedicalDocumentDeleteAction } from './MedicalDocumentDeleteAction';
import type { EvidenceSpan } from '@orot/domain';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatDateTime, t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { appColors } from '../layout/appColors';
import { useNavigationBackAction } from '../navigation/useNavigationPrimaryAction';
import type { SavedMedicalDocument } from './medicalDocumentImportService';
import { setMedicalDocumentExamDate } from './medicalDocumentExamDateService';
import type { SetMedicalDocumentExamDate } from './medicalDocumentExamDateService';
import { MedicalDocumentExamDateControl } from './MedicalDocumentExamDateControl';
import { MedicalDocumentOriginalFile } from './MedicalDocumentOriginalFile';
import { MedicalDocumentOriginalPhoto } from './MedicalDocumentOriginalPhoto';
import { isSavedMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoUtils';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
interface MedicalDocumentSourceViewProps {
  readonly document: SavedMedicalDocument;
  readonly onBack: () => void;
  readonly usesStackBack?: boolean;
  readonly originalCurrent?: () => boolean;
  readonly subscribeOriginalOwner?: (
    listener: (withdraw?: boolean) => void,
  ) => () => void;
  readonly onDeleted?: () => void;
  readonly onDeletionCommitted?: () => void;
  readonly onDeletionBusyChange?: (busy: boolean) => void;
  /** Saves the user-confirmed exam date; omitted in read-only previews. */
  readonly setExamDate?: SetMedicalDocumentExamDate;
}
/** Keeps saved metadata, original photos, and OCR spans in the Records scene's measured scroll. */
export function MedicalDocumentSourceView({
  document,
  originalCurrent,
  subscribeOriginalOwner,
  onBack,
  usesStackBack,
  onDeleted,
  onDeletionCommitted,
  onDeletionBusyChange,
  setExamDate = setMedicalDocumentExamDate,
}: MedicalDocumentSourceViewProps) {
  const hasSharedBack = useNavigationBackAction(
    usesStackBack ? undefined : onBack,
  );
  return (
    <AdaptiveColumns
      primary={
        <View>
          <View
            style={[styles.panel, styles.summaryContent]}
            testID="medical-document-source-view"
          >
            {hasSharedBack ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={onBack}
                style={styles.backButton}
                testID="medical-document-source-back"
              >
                <Text style={styles.backText}>
                  {t('medicalDocument.source.back')}
                </Text>
              </Pressable>
            )}
            <PageHeading testID="medical-document-source-title">
              {document.title ?? t('medicalDocument.source.untitled')}
            </PageHeading>
            <Text
              style={styles.detailStatus}
              testID="medical-document-source-review-state"
            >
              {reviewStateText(document.reviewState.status)}
            </Text>
            <Text
              style={styles.ingestedAt}
              testID="medical-document-source-imported-at"
            >
              {t('medicalDocument.source.importedAt', {
                date: formatDateTime(new Date(document.ingestedAt)),
              })}
            </Text>
            {setExamDate ? (
              <MedicalDocumentExamDateControl
                key={document.id}
                sourceId={document.id}
                effectiveAt={document.effectiveAt}
                setExamDate={setExamDate}
              />
            ) : null}
          </View>
          {onDeleted && onDeletionBusyChange ? (
            <MedicalDocumentDeleteAction
              key={document.id}
              sourceId={document.id}
              onDeleted={onDeleted}
              onCommitted={onDeletionCommitted}
              onBusyChange={onDeletionBusyChange}
            />
          ) : null}
          {isSavedMedicalDocumentPhoto(document.title) ? (
            <MedicalDocumentOriginalPhoto
              currentOwner={originalCurrent}
              expectedContentHash={document.contentHash ?? null}
              sourceId={document.id}
            />
          ) : originalCurrent ? (
            <MedicalDocumentOriginalFile
              document={document}
              currentOwner={originalCurrent}
              subscribeOwner={subscribeOriginalOwner}
            />
          ) : null}
          <View
            style={[styles.panel, styles.evidenceContent]}
            testID="medical-document-source-evidence"
          >
            {document.evidenceSpans.length === 0 ? (
              <Text testID="medical-document-source-empty">
                {t('medicalDocument.source.empty')}
              </Text>
            ) : (
              document.evidenceSpans.map((span, index) => (
                <EvidenceExcerpt key={span.id} span={span} index={index} />
              ))
            )}
          </View>
        </View>
      }
      testID="medical-document-source-detail-layout"
    />
  );
}

function EvidenceExcerpt({
  span,
  index,
}: {
  span: EvidenceSpan;
  index: number;
}) {
  return (
    <View style={styles.excerpt}>
      <Text
        style={styles.locator}
        testID={'medical-document-source-locator-' + index}
      >
        {locatorText(span)}
      </Text>
      <Text
        selectable
        style={styles.text}
        testID={'medical-document-source-text-' + index}
      >
        {span.text}
      </Text>
    </View>
  );
}

function reviewStateText(status: string): string {
  switch (status) {
    case 'reviewed':
      return t('medicalDocument.source.status.reviewed');
    case 'needs_review':
      return t('medicalDocument.source.status.needsReview');
    default:
      return t('medicalDocument.source.status.unreviewed');
  }
}

function locatorText(span: EvidenceSpan): string {
  if (span.locator?.kind === 'document_range') {
    return t('medicalDocument.source.documentRange', {
      page: span.locator.pageNumber,
      start: span.locator.startOffset + 1,
      end: span.locator.endOffset,
    });
  }
  if (span.locator?.kind === 'text_range') {
    return t('medicalDocument.source.textRange', {
      start: span.locator.startOffset + 1,
      end: span.locator.endOffset,
    });
  }
  if (span.pageNumber !== undefined) {
    return t('medicalDocument.source.page', { page: span.pageNumber });
  }
  return t('medicalDocument.source.noLocator');
}
const styles = StyleSheet.create({
  panel: { minWidth: 0, minHeight: 0, backgroundColor: appColors.background },
  summaryContent: {
    flexGrow: 1,
    gap: appSpacing.lg,
    ...pageHeadingStyles.inset,
    paddingBottom: appSpacing.xxl,
  },
  evidenceContent: {
    flexGrow: 1,
    gap: appSpacing.lg,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.xxl,
    paddingBottom: appSpacing.xxl,
  },
  backButton: {
    alignSelf: 'flex-start',
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.cozy,
  },
  backText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  detailStatus: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  ingestedAt: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  excerpt: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 0,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  locator: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  text: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
});
