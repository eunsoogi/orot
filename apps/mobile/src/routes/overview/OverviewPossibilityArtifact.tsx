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
  restore: 'overview.artifact.possibilityBlockedRestore',
  unsaved: 'overview.artifact.possibilityBlockedUnsaved',
  busy: 'overview.artifact.possibilityBlockedBusy',
  draft: 'overview.artifact.possibilityBlockedDraft',
  photo: 'overview.artifact.possibilityBlockedPhoto',
} as const;
const createRecoveryTitle = {
  model: 'overview.artifact.possibilityRecoverRetry',
  restore: 'overview.artifact.possibilityRecoverRetry',
  unsaved: 'overview.artifact.possibilityRecoverSave',
} as const;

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
  return (
    <View style={styles.contained} testID="overview-possibility-artifact">
      <OverviewArtifactHeading intent="possibilities" />
      {artifact.state === 'ready' ? (
        <View style={styles.body}>
          <GeneratedReportContent
            detail={artifact.detail}
            onOpenCitation={onOpenCitation}
            controlsDisabled={artifact.actionBusy}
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
        >
          {possibilityStatus[artifact.state]}
        </AppText>
      )}
      {!displayOnly && artifact.state === 'error' && artifact.reload && (
        <AppButton
          title={t('overview.artifact.possibilityReload')}
          testID="overview-possibility-reload"
          onPress={artifact.reload}
          variant="secondary"
        />
      )}
      {!displayOnly && (
        <AppButton
          title={t('conversationActions.possibilities')}
          testID="overview-create-possibility"
          onPress={artifact.create}
          disabled={!artifact.canCreate}
          busy={artifact.state === 'loading' || artifact.actionBusy}
          variant="secondary"
        />
      )}
      {!displayOnly &&
        !artifact.canCreate &&
        artifact.state !== 'loading' &&
        !artifact.actionBusy &&
        artifact.createBlocked && (
          <AppText
            style={styles.caption}
            testID="overview-possibility-create-blocked"
          >
            {t(createBlockedReason[artifact.createBlocked])}
          </AppText>
        )}
      {!displayOnly &&
        !artifact.canCreate &&
        artifact.state !== 'loading' &&
        !artifact.actionBusy &&
        artifact.createBlocked &&
        artifact.createBlocked in createRecoveryTitle &&
        artifact.recoverCreate && (
          <AppButton
            title={t(
              createRecoveryTitle[
                artifact.createBlocked as keyof typeof createRecoveryTitle
              ],
            )}
            testID="overview-possibility-create-recover"
            onPress={artifact.recoverCreate}
            variant="secondary"
          />
        )}
    </View>
  );
}
