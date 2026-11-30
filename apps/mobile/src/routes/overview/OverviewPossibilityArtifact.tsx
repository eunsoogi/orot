import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { generatedReportCopy as copy } from '../../generatedReports/text';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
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
  readonly artifact: ReturnType<typeof useOverviewPossibilityArtifact>;
  readonly onOpenCitation?: ComponentProps<
    typeof GeneratedReportContent
  >['onOpenCitation'];
}) {
  return (
    <View testID="overview-possibility-artifact">
      <AppText accessibilityRole="header">{copy.possibilities}</AppText>
      {artifact.state === 'ready' ? (
        <>
          <AppText>{copy.coverage}</AppText>
          <GeneratedReportContent
            detail={artifact.detail}
            onOpenCitation={onOpenCitation}
          />
        </>
      ) : (
        <AppText accessibilityLiveRegion="polite">
          {possibilityStatus[artifact.state]}
        </AppText>
      )}
      {artifact.state === 'error' ? (
        <AppButton
          title={copy.retry}
          onPress={artifact.retry}
          variant="secondary"
        />
      ) : null}
      <AppButton
        title={t('conversationActions.possibilities')}
        testID="overview-create-possibility"
        onPress={artifact.create}
        disabled={!artifact.canCreate}
        variant="secondary"
      />
    </View>
  );
}
