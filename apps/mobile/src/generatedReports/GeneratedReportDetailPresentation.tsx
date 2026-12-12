import { reportReadingLayout } from '../layout/reportReadingLayout';
import { useContext } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { formatDateTime } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { appColors } from '../layout/appColors';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { GeneratedReportBookmarkAction } from './GeneratedReportBookmarkAction';
import { t } from '../i18n';
import type { SavedArchivedCitation } from '../ragConversation/savedArchivedCitations';
import { GeneratedReportContent } from './GeneratedReportContent';
import { generatedReportCopy } from './text';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportDetail,
  GeneratedReportRow,
} from './types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export type GeneratedReportDetailPresentationState =
  | { readonly status: 'loading' | 'failed' | 'unavailable' }
  | {
      readonly status: 'ready';
      readonly detail: GeneratedReportDetail;
      readonly generation: number;
    };

const detailCopy = {
  body: '저장된 내용',
  recordedAt: (value: string) => `기록 시각: ${value}`,
  origin: {
    conversation: '보관 위치: 대화',
    summary: '보관 위치: 저장된 분석',
    visit: '보관 위치: 저장된 진료 질문',
  } satisfies Record<GeneratedReportRow['origin'], string>,
  loading: '이 자료를 불러오는 중이에요.',
  failed: '이 자료를 불러오지 못했어요.',
  unavailable: '현재 열 수 없는 자료예요.',
} as const;

/** One readable column inside the route's existing scroll owner. Metadata is
 * shown during loading, but only an exact ready detail can mount report content.
 * The route owns permission, retry, insets and the only Back control.
 */
export function GeneratedReportDetailPresentation({
  row,
  state,
  onRetry,
  isCurrent,
  onOpenCitation,
  sourceOpenFailed,
  controlsDisabled,
  visible = true,
}: {
  readonly row: GeneratedReportRow;
  readonly state: GeneratedReportDetailPresentationState;
  readonly onRetry: () => void;
  readonly isCurrent: () => boolean;
  readonly onOpenCitation?: (
    selection: GeneratedReportCitationSelection,
    citation: SavedArchivedCitation,
  ) => void;
  readonly sourceOpenFailed?: boolean;
  readonly controlsDisabled?: boolean;
  readonly visible?: boolean;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  const createdAt =
    row.kind === 'visit_questions'
      ? state.status === 'ready'
        ? state.detail.savedReportCreatedAt
        : undefined
      : row.createdAt;
  const created = createdAt ? new Date(createdAt) : null;
  const contents = (
    <View
      testID="generated-material-detail"
      style={[
        reportReadingLayout.column,
        styles.reader,
        !visible && styles.hidden,
      ]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'auto' : 'none'}
    >
      <View style={styles.header}>
        <PageHeading testID="generated-material-detail-title">
          {generatedReportCopy[row.kind]}
        </PageHeading>
        <View
          testID="generated-material-detail-metadata"
          style={styles.metadata}
        >
          {created && Number.isFinite(created.getTime()) ? (
            <AppText style={styles.metadataText}>
              {detailCopy.recordedAt(formatDateTime(created))}
            </AppText>
          ) : null}
          <AppText style={styles.metadataText}>
            {detailCopy.origin[row.origin]}
          </AppText>
        </View>
      </View>
      {state.status === 'ready' ? (
        <>
          <View style={reportReadingLayout.sections}>
            {state.detail.dailyReport ? null : (
              <AppText accessibilityRole="header" style={styles.sectionTitle}>
                {detailCopy.body}
              </AppText>
            )}
            <GeneratedReportContent
              detail={state.detail}
              savedReader
              controlsDisabled={controlsDisabled}
              onOpenCitation={
                onOpenCitation &&
                ((selection, citation) => {
                  if (isCurrent()) onOpenCitation(selection, citation);
                })
              }
            />
            {sourceOpenFailed ? (
              <AppText accessibilityRole="alert" style={styles.statusTitle}>
                {t('ragConversation.conversation.sourceOpenFailed')}
              </AppText>
            ) : null}
          </View>
          {state.detail.bookmarkOriginal ? (
            <View style={styles.actions}>
              <GeneratedReportBookmarkAction
                key={`${row.key}:${state.generation}`}
                bookmark={state.detail.bookmarkOriginal}
                current={isCurrent}
                blocked={controlsDisabled}
              />
            </View>
          ) : null}
        </>
      ) : state.status === 'loading' ? (
        <View testID="generated-material-detail-loading" style={styles.loading}>
          {!reduceMotion ? (
            <ActivityIndicator
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              size="small"
              color={appColors.primaryText}
              testID="generated-material-detail-progress"
            />
          ) : null}
          <AppText
            accessibilityLiveRegion="polite"
            accessibilityState={{ busy: true }}
            style={styles.loadingText}
          >
            {detailCopy.loading}
          </AppText>
        </View>
      ) : state.status === 'failed' ? (
        <View style={styles.status}>
          <AppText accessibilityRole="alert" style={styles.statusTitle}>
            {detailCopy.failed}
          </AppText>
          <AppButton
            testID="generated-report-detail-retry"
            title={generatedReportCopy.retry}
            variant="secondary"
            size="compact"
            style={styles.retry}
            onPress={onRetry}
          />
        </View>
      ) : (
        <View style={styles.status}>
          <AppText accessibilityRole="alert" style={styles.statusTitle}>
            {detailCopy.unavailable}
          </AppText>
          <AppText style={styles.description}>
            {generatedReportCopy.unavailable}
          </AppText>
        </View>
      )}
    </View>
  );
  return contents;
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  reader: {
    gap: appSpacing.xl,
    paddingTop: pageHeadingStyles.inset.paddingTop,
    paddingBottom: appSpacing.bottom,
  },
  header: {
    gap: appSpacing.compact,
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: appSpacing.xl,
  },
  metadata: { gap: appSpacing.xs },
  metadataText: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  sectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '700',
  },
  actions: {
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: appSpacing.lg,
  },
  loading: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: appSpacing.compact,
  },
  loadingText: { color: appColors.secondary, flex: 1, minWidth: 0 },
  status: { gap: appSpacing.compact },
  statusTitle: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '600',
  },
  description: { color: appColors.secondary },
  retry: { alignSelf: 'flex-start', maxWidth: '100%' },
});
