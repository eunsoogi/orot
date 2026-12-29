import { ConversationHistoryStatus } from '../../ragConversation/ConversationHistoryStatus';
import { OverviewReportArtifactFrame } from './OverviewReportArtifactFrame';
import { OverviewReportRemoval } from './OverviewReportRemoval';
import { useContext } from 'react';
import {
  OverviewReportDetailContext,
  useOverviewInitialAnalysisPanel,
} from './OverviewReportNavigation';
import { reportReadingLayout } from '../../layout/reportReadingLayout';
import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { t } from '../../i18n';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { OverviewPossibilityInlineError } from './OverviewPossibilityInlineError';
import {
  useOverviewInlineErrorOwner,
  type PossibilityInlineError,
} from './overviewInlineErrorOwnership';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import { OverviewDocumentNotices } from './OverviewDocumentNotices';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import { overviewWidgetBlockedCopy } from './overviewWidgetBlocked';
import type { PossibilityCreateBlocked } from './useOverviewPossibilityGeneration';
import type { PossibilityWithdrawal } from './overviewPossibilityWithdrawal';
import type { ComponentProps } from 'react';
import type { GeneratedReportDetail } from '../../generatedReports/types';

// Conversation errors that also make the saved-report widget unavailable.
const conversationErrors: readonly PossibilityCreateBlocked[] = [
  'model',
  'connection',
  'restore',
];

/** The Possibility widget keeps its own report body and startup group, and
 * uses the shared status line and create action of every report widget, so
 * its empty, loading and failed-read states and its disabled reasons are
 * the same as the other widgets'. */
export function OverviewPossibilityArtifact({
  artifact,
  onOpenCitation,
  displayOnly,
  verifiedEmpty,
  verifiedEmptyAnalysis,
}: {
  readonly displayOnly?: boolean;
  readonly verifiedEmpty?: boolean;
  readonly verifiedEmptyAnalysis?: boolean;
  readonly artifact: (
    | { state: 'ready'; detail: GeneratedReportDetail }
    | { state: 'loading' | 'empty' | 'error' }
  ) & {
    readonly withdrawal?: PossibilityWithdrawal;
    canAct?: () => boolean;
    canCreate: boolean;
    create: () => void;
    readonly actionBusy?: boolean;
    /** The shown report is kept while it is read again (#3172). */
    readonly refreshing?: boolean;
    readonly retainedPresentationCurrent?: () => boolean;
    readonly createBlocked?: PossibilityCreateBlocked;
    /** The conversation's own recovery for `createBlocked`, when one exists. */
    readonly recoverCreate?: () => void;
    /** Read the saved report again after a failed read. */
    readonly reload?: () => void;
    readonly retryRollback?: () => void;
    readonly sessionId?: number;
    readonly requestError?: PossibilityInlineError;
    /** A press that waited for the conversation and could not start. */
    readonly startFailure?: PossibilityInlineError | undefined;
  };
  readonly onOpenCitation?: ComponentProps<
    typeof GeneratedReportContent
  >['onOpenCitation'];
}) {
  // The current presentation also uses empty before it has positive local
  // proof. Only the protected owner may later authorize an empty receipt.
  useStartupOverviewGroupReceipt(
    'possibility',
    artifact.state === 'ready'
      ? 'ready'
      : artifact.state === 'error'
        ? 'unavailable'
        : artifact.state === 'empty' && verifiedEmpty
          ? 'verified-empty'
          : undefined,
  );
  // A failed saved read keeps its own message and '다시 불러오기', whatever
  // blocks a new request (#3150): reading the archive again is independent of
  // the request. Only without a failed saved read does a conversation error
  // take the status line. Re-read and the conversation's recovery are
  // separate actions.
  const initialAnalysis = useOverviewInitialAnalysisPanel(
    artifact.state === 'empty' &&
      !artifact.withdrawal &&
      verifiedEmptyAnalysis === true &&
      !displayOnly &&
      (artifact.canCreate || artifact.actionBusy === true),
  );
  const reportDetail = useContext(OverviewReportDetailContext);
  const reload = artifact.state === 'error' ? artifact.reload : undefined;
  const blocked =
    !displayOnly &&
    !artifact.canCreate &&
    !artifact.actionBusy &&
    artifact.createBlocked !== 'answering'
      ? artifact.createBlocked
      : undefined;
  const inlineErrorHosted = useOverviewInlineErrorOwner(
    artifact.sessionId,
    !displayOnly && !blocked,
  );
  const requestError =
    artifact.startFailure ??
    (inlineErrorHosted ? artifact.requestError : undefined);
  const conversationError =
    !reload &&
    blocked !== undefined &&
    artifact.state === 'error' &&
    conversationErrors.includes(blocked);
  return (
    <OverviewReportArtifactFrame
      appearance={initialAnalysis ? 'initialAnalysisPanel' : 'contained'}
      testID="overview-possibility-artifact"
    >
      <OverviewArtifactHeading
        intent="possibilities"
        reportDate={
          artifact.state === 'ready'
            ? artifact.detail.savedReportCreatedAt
            : undefined
        }
      />
      {artifact.state === 'ready' ? (
        <View
          style={[styles.body, reportDetail && reportReadingLayout.sections]}
        >
          {!displayOnly && artifact.canAct && (
            <OverviewReportRemoval
              body={artifact.detail}
              current={() =>
                Boolean(
                  !artifact.actionBusy &&
                  !artifact.refreshing &&
                  artifact.canAct?.() &&
                  artifact.detail.possibilityOriginalCurrent?.(),
                )
              }
            />
          )}
          <GeneratedReportContent
            detail={artifact.detail}
            savedReader={reportDetail}
            showPossibilityDocumentNotice={false}
            onOpenCitation={onOpenCitation}
            controlsDisabled={artifact.actionBusy || artifact.refreshing}
            retainedPresentationCurrent={artifact.retainedPresentationCurrent}
          />
          <OverviewDocumentNotices
            notices={artifact.detail.documentNotices}
            testID="overview-possibility-document-notice"
          />
        </View>
      ) : (
        <OverviewArtifactStatus
          intent="possibilities"
          status={artifact.state}
          testID="overview-possibility"
          statusTestID={
            conversationError
              ? 'overview-possibility-create-blocked'
              : 'overview-possibility-status'
          }
          retryTestID="overview-possibility-reload"
          displayOnly={displayOnly}
          generationBusy={artifact.actionBusy}
          archiveEmptyVerified={verifiedEmptyAnalysis}
          emphasizeEmpty={initialAnalysis}
          onRetry={artifact.reload}
          message={
            artifact.withdrawal === 'evidence-deleted'
              ? 'overview.widget.possibility.evidenceDeleted'
              : artifact.withdrawal === 'conversation-hidden'
                ? 'overview.widget.possibility.conversationHidden'
                : artifact.withdrawal === 'linked-material-deleted'
                  ? 'overview.widget.possibility.linkedMaterialDeleted'
                  : conversationError
                    ? overviewWidgetBlockedCopy[blocked]
                    : undefined
          }
        />
      )}
      {!displayOnly && !blocked && requestError && !artifact.retryRollback ? (
        <OverviewPossibilityInlineError
          error={requestError}
          hasVisibleReport={artifact.state === 'ready'}
        />
      ) : null}
      {!displayOnly &&
        (artifact.retryRollback ? (
          <ConversationHistoryStatus
            error={t('ragConversation.conversation.answerSaveFailed')}
            unsavedCount={1}
            retryingSave={false}
            restoreFailed={false}
            onRetrySave={artifact.retryRollback}
          />
        ) : (
          <OverviewArtifactCreateAction
            testID="overview-create-possibility"
            blockedTestID="overview-possibility-create-blocked"
            recoverTestID="overview-possibility-create-recover"
            title={t(overviewArtifactCopy.possibilities.create)}
            disabled={!artifact.canCreate}
            busy={artifact.actionBusy}
            blocked={
              blocked
                ? { reason: blocked, recover: artifact.recoverCreate }
                : undefined
            }
            reasonShownAbove={conversationError}
            onPress={artifact.create}
          />
        ))}
    </OverviewReportArtifactFrame>
  );
}
