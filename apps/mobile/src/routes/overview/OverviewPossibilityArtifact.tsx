import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { generatedReportCopy as copy } from '../../generatedReports/text';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import type { ComponentProps } from 'react';
import type { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';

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
          {artifact.state === 'loading'
            ? copy.loading
            : artifact.state === 'error'
              ? copy.failed
              : copy.empty}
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
