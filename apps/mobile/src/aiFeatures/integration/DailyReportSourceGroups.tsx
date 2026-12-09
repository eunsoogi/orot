import { Fragment } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { t } from '../../i18n';
import { DailyReportCitationControl } from './DailyReportCitationControl';
import type { DailyReportCitationPresentation } from './dailyReportCitationPresentation';

/** Display only: a document link shows its name parts joined by "·" and is
 * announced as "출처 열기, …" without the separator. A repeated name gets the
 * same on-screen number that a numbered link uses. */
function sourceLinkCopy(
  labels: readonly (readonly string[] | undefined)[],
  position: number,
) {
  const number = position + 1;
  const parts = labels[position];
  if (!parts) return { title: t('dailyReport.sourceLink', { number }) };
  const name = parts.join(' · ');
  const shown = labels.some(
    (other, at) => at !== position && other?.join(' · ') === name,
  )
    ? [...parts, t('dailyReport.documentSourceOrdinal', { number })]
    : parts;
  return {
    title: shown.join(' · '),
    accessibilityLabel: t('dailyReport.documentSourceOpen', {
      label: shown.join(', '),
    }),
    wrap: true,
  };
}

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
  const sourceLinks = (indices: readonly number[], group: string) => {
    const labels = indices.map(index => sources?.documentLabels?.[index]);
    return indices.map((index, position) => (
      <DailyReportCitationControl
        key={index}
        testID={
          testIDPrefix
            ? `${testIDPrefix}-${group}-member-${position}`
            : undefined
        }
        {...sourceLinkCopy(labels, position)}
        transcript={transcript}
        disabled={busy || controlsDisabled || sourceActionsDisabled}
        onPress={() => {
          if (!controlsDisabled && !sourceActionsDisabled) onSelect(index);
        }}
      />
    ));
  };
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
