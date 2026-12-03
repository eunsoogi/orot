import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import {
  OverviewProtectedSnapshot,
  type OverviewSnapshotPresentation,
} from './OverviewProtectedSnapshot';
import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { generatedReportCopy as copy } from '../../generatedReports/text';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import type { ComponentProps } from 'react';
import type { GeneratedReportDetail } from '../../generatedReports/types';

const possibilityStatus = {
  loading: '저장한 질병 가능성 보고서를 확인하고 있어요.',
  empty: '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.',
  error: '저장한 질병 가능성 보고서를 불러오지 못했어요.',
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
    readonly snapshot?: OverviewSnapshotPresentation;
    readonly retainedPresentationCurrent?: () => boolean;
  };
  readonly onOpenCitation?: ComponentProps<
    typeof GeneratedReportContent
  >['onOpenCitation'];
}) {
  // The current presentation also uses empty before it has positive local
  // proof. Only the protected owner may later authorize an empty receipt.
  useStartupOverviewGroupReceipt(
    'possibility',
    artifact.snapshot?.certified === false
      ? undefined
      : artifact.state === 'ready'
        ? 'ready'
        : artifact.state === 'error'
          ? 'unavailable'
          : artifact.state === 'empty' && verifiedEmpty
            ? 'verified-empty'
            : undefined,
  );
  const body =
    artifact.state === 'ready' ? (
      <View style={styles.body}>
        <AppText style={styles.caption}>{copy.coverage}</AppText>
        <GeneratedReportContent
          detail={artifact.detail}
          onOpenCitation={onOpenCitation}
          controlsDisabled={
            artifact.actionBusy || artifact.snapshot?.interactive === false
          }
          retainedPresentationCurrent={
            artifact.snapshot?.certified === false
              ? artifact.retainedPresentationCurrent
              : undefined
          }
        />
      </View>
    ) : null;
  const content = (
    <>
      <OverviewArtifactHeading intent="possibilities" />
      {artifact.state === 'ready' ? (
        body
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
      {!displayOnly && (
        <AppButton
          title={t('conversationActions.possibilities')}
          testID="overview-create-possibility"
          onPress={artifact.create}
          disabled={
            !artifact.canCreate || artifact.snapshot?.interactive === false
          }
          busy={artifact.state === 'loading' || artifact.actionBusy}
          variant="secondary"
        />
      )}
    </>
  );
  return (
    <View style={styles.contained} testID="overview-possibility-artifact">
      {artifact.snapshot ? (
        <OverviewProtectedSnapshot
          {...artifact.snapshot}
          contentStyle={styles.contained}
        >
          {content}
        </OverviewProtectedSnapshot>
      ) : (
        content
      )}
    </View>
  );
}
