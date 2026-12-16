import { AppText as Text } from '../../layout/AppText';
import { SavedTemplateTextSurface } from '../../layout/SavedTemplateTextSurface';
import { appTypography } from '../../layout/appTypography';
import { OverviewReportArtifactFrame } from './OverviewReportArtifactFrame';
import type { ComparableHealthPattern } from './healthPatternScreenTypes';

/** One result presentation for live analysis and the protected read-only archive. */
export function HealthPatternResultBody({
  result,
  testID,
}: {
  readonly result: ComparableHealthPattern;
  readonly testID: string;
}) {
  return (
    <SavedTemplateTextSurface>
      <OverviewReportArtifactFrame appearance="contained" testID={testID}>
        <Text accessibilityRole="header" style={appTypography.headline}>
          {result.question}
        </Text>
        <Text style={appTypography.caption}>{result.period}</Text>
        <Text style={appTypography.body}>{result.statement}</Text>
        {!result.comparisonRepeatsStatement ? (
          <Text style={appTypography.body}>{result.comparison}</Text>
        ) : null}
        <Text style={appTypography.caption}>{result.rule}</Text>
      </OverviewReportArtifactFrame>
    </SavedTemplateTextSurface>
  );
}
