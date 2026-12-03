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
  expandWhenBlocked = false,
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
  readonly expandWhenBlocked?: boolean;
  readonly transcript: boolean;
  readonly testIDPrefix?: string;
}) {
  const expandDisabled = controlsDisabled && !expandWhenBlocked;
  const sourceLinks = (indices: readonly number[], group: string) =>
    indices.map((index, position) => (
      <DailyReportCitationControl
        key={index}
        testID={
          testIDPrefix
            ? `${testIDPrefix}-${group}-member-${position}`
            : undefined
        }
        title={t('dailyReport.sourceLink', { number: position + 1 })}
        transcript={transcript}
        disabled={busy || controlsDisabled}
        onPress={() => {
          if (!controlsDisabled) onSelect(index);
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
            disabled={expandDisabled}
            onPress={() => {
              if (!expandDisabled)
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
            disabled={expandDisabled}
            onPress={() => {
              if (!expandDisabled) setOtherExpanded(value => !value);
            }}
          />
          {otherExpanded ? sourceLinks(sources.otherSources, 'other') : null}
        </>
      ) : null}
    </>
  );
}
