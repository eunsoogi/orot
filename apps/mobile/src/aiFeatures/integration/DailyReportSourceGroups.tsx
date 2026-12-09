import { Fragment } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { t } from '../../i18n';
import { DailyReportCitationControl } from './DailyReportCitationControl';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';

/** The transcript sheet and standalone report keep the same verified grouping and link labels. */
export function DailyReportSourceGroups({
  sources,
  expanded,
  setExpanded,
  otherExpanded,
  setOtherExpanded,
  onSelect,
  busy,
  controlsDisabled = false,
  sourceActionsDisabled = false,
  transcript,
  testIDPrefix,
}: {
  readonly sources?: DailyReportCitationPresentation;
  readonly expanded?: number;
  readonly setExpanded: Dispatch<SetStateAction<number | undefined>>;
  readonly otherExpanded: boolean;
  readonly setOtherExpanded: Dispatch<SetStateAction<boolean>>;
  readonly onSelect: (index: number) => void;
  readonly busy: boolean;
  readonly controlsDisabled?: boolean;
  readonly sourceActionsDisabled?: boolean;
  readonly transcript: boolean;
  readonly testIDPrefix?: string;
}) {
  const sourceLinks = (indices: readonly number[], group: string) =>
    indices.map((index, position) => (
      <DailyReportCitationControl
        key={index}
        testID={
          testIDPrefix
            ? `${testIDPrefix}-${group}-member-${position}`
            : undefined
        }
        title={
          sources?.documentLabels?.[index] ??
          t('dailyReport.sourceLink', { number: position + 1 })
        }
        transcript={transcript}
        wrap={sources?.documentLabels?.[index] !== undefined}
        disabled={busy || controlsDisabled || sourceActionsDisabled}
        onPress={() => {
          if (!controlsDisabled && !sourceActionsDisabled) onSelect(index);
        }}
      />
    ));
  return (
    <>
      {sources?.statistics.map((members, index) => (
        <Fragment key={index}>
          <DailyReportCitationControl
            testID={
              testIDPrefix ? `${testIDPrefix}-statistic-${index}` : undefined
            }
            title={t('dailyReport.statisticCitation', {
              number: index + 1,
              count: members.length,
            })}
            transcript={transcript}
            expanded={expanded === index}
            disabled={controlsDisabled}
            onPress={() => {
              if (!controlsDisabled)
                setExpanded(value => (value === index ? undefined : index));
            }}
          />
          {expanded === index
            ? sourceLinks(members, `statistic-${index}`)
            : null}
        </Fragment>
      ))}
      {sources ? sourceLinks(sources.directSources, 'individual') : null}
      {sources?.otherSources.length ? (
        <>
          <DailyReportCitationControl
            testID={testIDPrefix ? `${testIDPrefix}-other-sources` : undefined}
            title={t('dailyReport.otherBackingSources', {
              count: sources.otherSources.length,
            })}
            transcript={transcript}
            expanded={otherExpanded}
            disabled={controlsDisabled}
            onPress={() => {
              if (!controlsDisabled) setOtherExpanded(value => !value);
            }}
          />
          {otherExpanded ? sourceLinks(sources.otherSources, 'other') : null}
        </>
      ) : null}
    </>
  );
}
