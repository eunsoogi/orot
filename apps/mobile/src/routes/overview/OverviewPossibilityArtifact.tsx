import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewDocumentNotices } from './OverviewDocumentNotices';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import type { ComponentProps } from 'react';
import type { GeneratedReportDetail } from '../../generatedReports/types';

const possibilityStatus = {
  loading: '저장한 질병 가능성 보고서를 확인하고 있어요.',
  empty: '아직 저장된 질병 가능성 보고서가 없어요.',
  error: '저장한 질병 가능성 보고서를 불러오지 못했어요.',
} as const;

// #3150: a disabled request always says why and how to recover.
const createBlockedReason = {
  model: 'overview.artifact.possibilityBlockedModel',
  connection: 'overview.artifact.possibilityBlockedConnection',
  restore: 'overview.artifact.possibilityBlockedRestore',
  unsaved: 'overview.artifact.possibilityBlockedUnsaved',
  answering: 'overview.artifact.possibilityBlockedAnswering',
  saving: 'overview.artifact.possibilityBlockedSaving',
} as const;
const createRecoveryTitle = {
  model: 'overview.artifact.possibilityRecoverRetry',
  connection: 'overview.artifact.possibilityRecoverRetry',
  restore: 'overview.artifact.possibilityRecoverRetry',
  unsaved: 'overview.artifact.possibilityRecoverSave',
} as const;
type Blocked = keyof typeof createBlockedReason;
const conversationErrors: readonly Blocked[] = [
  'model',
  'connection',
  'restore',
];

export function OverviewPossibilityArtifact({
  artifact,
  onOpenCitation,
  displayOnly,
  verifiedEmpty,
}: {
  readonly displayOnly?: boolean;
  readonly verifiedEmpty?: boolean;
  readonly artifact: (
    | { state: 'ready'; detail: GeneratedReportDetail }
    | { state: 'loading' | 'empty' | 'error' }
  ) & {
    canCreate: boolean;
    create: () => void;
    readonly actionBusy?: boolean;
    /** The shown report is kept while it is read again (#3172). */
    readonly refreshing?: boolean;
    readonly retainedPresentationCurrent?: () => boolean;
    readonly createBlocked?: keyof typeof createBlockedReason;
    /** The conversation's own recovery for `createBlocked`, when one exists. */
    readonly recoverCreate?: () => void;
    /** Read the saved report again after a failed read. */
    readonly reload?: () => void;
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
  // the request. A blocked request states its own cause below the request;
  // only without a failed saved read does a conversation error take the
  // message. Re-read and the conversation's recovery are separate actions.
  const reload = artifact.state === 'error' ? artifact.reload : undefined;
  const blocked: Blocked | undefined =
    !displayOnly && !artifact.canCreate && !artifact.actionBusy
      ? artifact.createBlocked
      : undefined;
  const conversationError =
    !reload &&
    blocked !== undefined &&
    artifact.state === 'error' &&
    conversationErrors.includes(blocked);
  const recover =
    blocked && blocked in createRecoveryTitle
      ? artifact.recoverCreate
      : undefined;
  return (
    <View style={styles.contained} testID="overview-possibility-artifact">
      <OverviewArtifactHeading intent="possibilities" />
      {artifact.state === 'ready' ? (
        <View style={styles.body}>
          <GeneratedReportContent
            detail={artifact.detail}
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
        <AppText
          accessibilityRole={artifact.state === 'error' ? 'alert' : undefined}
          accessibilityLiveRegion={
            artifact.state === 'empty' ? 'none' : 'polite'
          }
          style={styles.caption}
          testID={
            conversationError
              ? 'overview-possibility-create-blocked'
              : undefined
          }
        >
          {conversationError
            ? t(createBlockedReason[blocked!])
            : possibilityStatus[artifact.state]}
        </AppText>
      )}
      {!displayOnly && reload && (
        <AppButton
          title={t('overview.artifact.possibilityReload')}
          testID="overview-possibility-reload"
          onPress={reload}
          variant="secondary"
        />
      )}
      {!displayOnly && recover && (
        <AppButton
          title={t(
            createRecoveryTitle[blocked as keyof typeof createRecoveryTitle],
          )}
          testID="overview-possibility-create-recover"
          onPress={recover}
          variant="secondary"
        />
      )}
      {!displayOnly && (
        <AppButton
          title={t('conversationActions.possibilities')}
          testID="overview-create-possibility"
          onPress={artifact.create}
          disabled={!artifact.canCreate}
          busy={artifact.actionBusy}
          variant="secondary"
        />
      )}
      {!displayOnly && blocked && !conversationError && (
        <AppText
          style={styles.caption}
          testID="overview-possibility-create-blocked"
        >
          {t(createBlockedReason[blocked])}
        </AppText>
      )}
    </View>
  );
}
