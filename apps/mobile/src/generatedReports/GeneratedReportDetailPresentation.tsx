import { reportReadingLayout } from '../layout/reportReadingLayout';
import { useContext } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { generatedMaterialDate } from './generatedMaterialDate';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { SavedReportDetail } from '../layout/SavedReportDetail';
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
  recordedAt: (value: string) => `기록 시각: ${value}`,
  origin: {
    conversation: '보관 위치: 대화',
    summary: '보관 위치: 저장된 분석',
    visit: '보관 위치: 저장된 진료 질문',
  } satisfies Record<GeneratedReportRow['origin'], string>,
  loading: '이 자료를 불러오는 중이에요.',
  failed: '이 자료를 불러오지 못했어요.',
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
    citation?: SavedArchivedCitation,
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
  const savedDate = generatedMaterialDate(createdAt);
  return (
    <SavedReportDetail
      testID="generated-material-detail"
      {...(row.kind === 'unavailable_summary'
        ? { title: generatedReportCopy.unavailable_summary }
        : { kind: row.kind })}
      focusKey={row.key}
      hidden={!visible}
      metadata={
        <View
          testID="generated-material-detail-metadata"
          style={styles.metadata}
        >
          {savedDate ? (
            <AppText style={styles.metadataText}>
              {detailCopy.recordedAt(savedDate)}
            </AppText>
          ) : null}
          <AppText style={styles.metadataText}>
            {detailCopy.origin[row.origin]}
          </AppText>
        </View>
      }
    >
      {state.status === 'ready' ? (
        <>
          <View style={reportReadingLayout.sections}>
            <GeneratedReportContent
              detail={state.detail}
              savedReader
              controlsDisabled={controlsDisabled}
              onOpenVisitSource={
                onOpenCitation &&
                (target => {
                  if (isCurrent()) onOpenCitation({ target, ordinal: 0 });
                })
              }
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
                stored={state.detail.bookmarkStored}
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
            {generatedReportCopy.unavailableMaterial}
          </AppText>
          {row.kind !== 'unavailable_summary' ? (
            <AppText style={styles.description}>
              {generatedReportCopy.unavailable}
            </AppText>
          ) : null}
        </View>
      )}
    </SavedReportDetail>
  );
}

const styles = StyleSheet.create({
  metadata: { gap: appSpacing.xs },
  metadataText: { color: appColors.secondary, fontSize: appFontSizes.subhead },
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
