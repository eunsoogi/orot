import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { generatedReportCopy as copy } from '../../generatedReports/text';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import type { ComponentProps } from 'react';
import type { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';

const possibilityStatus = {
  loading: '저장한 질병 가능성 보고서를 확인하고 있어요.',
  empty: '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.',
  error: '저장한 질병 가능성 보고서를 불러오지 못했어요.',
} as const;

export function OverviewPossibilityArtifact({
  artifact,
  onOpenCitation,
}: {
  readonly artifact: ReturnType<
    typeof useOverviewPossibilityArtifact
  > extends infer Artifact
    ? Artifact extends { actionBusy: boolean }
      ? Omit<Artifact, 'actionBusy'> & { readonly actionBusy?: boolean }
      : never
    : never;
  readonly onOpenCitation?: ComponentProps<
    typeof GeneratedReportContent
  >['onOpenCitation'];
}) {
  return (
    <View style={styles.contained} testID="overview-possibility-artifact">
      <OverviewArtifactHeading intent="possibilities" />
      {artifact.state === 'ready' ? (
        <View style={styles.body}>
          <AppText style={styles.caption}>{copy.coverage}</AppText>
          <GeneratedReportContent
            detail={artifact.detail}
            onOpenCitation={onOpenCitation}
            controlsDisabled={artifact.actionBusy}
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
      <AppButton
        title={t('conversationActions.possibilities')}
        testID="overview-create-possibility"
        onPress={artifact.create}
        disabled={!artifact.canCreate}
        busy={artifact.state === 'loading' || artifact.actionBusy}
        variant="secondary"
      />
    </View>
  );
}
