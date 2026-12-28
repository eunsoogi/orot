import type { DailyReportOutput } from '@orot/domain';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { ReportA2UISection } from '../../ragConversation/ReportA2UISection';
import { dailyReportFocusHeading } from './dailyReportFocus';

type Claims = DailyReportOutput['supportedContext'];

/** Split claims where the stored focus or section changes, keeping order. */
function claimGroups(claims: Claims, takeawayHeading: string) {
  const groups: {
    heading?: string;
    gap: boolean;
    texts: string[];
  }[] = [];
  claims.forEach((item, index) => {
    const previous = claims[index - 1];
    const heading = item.focus
      ? item.focus !== previous?.focus
        ? item.focus === 'takeaway'
          ? takeawayHeading
          : dailyReportFocusHeading(item.focus)
        : undefined
      : item.section && item.section !== previous?.section
        ? t(`dailyReport.analysis.${item.section}`)
        : undefined;
    if (heading !== undefined || !groups.length)
      groups.push({
        ...(heading !== undefined ? { heading } : {}),
        gap: item.focus === 'gap',
        texts: [],
      });
    const group = groups[groups.length - 1]!;
    group.texts.push(item.text);
  });
  return groups;
}

/** Render stored prose in its exact order. Older unsectioned reports are not
 * retrospectively classified, rewritten or given a new clinical priority.
 * Each group's claims are one A2UI surface; the first group is the key-point
 * card with its heading, and later headings stay native headers. */
export function DailyReportAnalysis({
  claims,
  takeawayHeading = t('dailyReport.focus.takeaway'),
}: {
  claims: Claims;
  takeawayHeading?: string;
}) {
  if (!claims.length) return null;
  return (
    <>
      {!claims[0]?.focus ? (
        <AppText accessibilityRole="header">
          {t('dailyReport.supportedContext')}
        </AppText>
      ) : null}
      {claimGroups(claims, takeawayHeading).map((group, index) => (
        <ReportGroup key={index} group={group} emphasis={index === 0} />
      ))}
    </>
  );
}

function ReportGroup({
  group,
  emphasis,
}: {
  group: ReturnType<typeof claimGroups>[number];
  emphasis: boolean;
}) {
  return (
    <ReportA2UISection
      section={{
        title: group.heading,
        paragraphs: group.texts,
        // A gap names what the records cannot yet judge, so it reads as a list.
        list: group.gap,
        emphasis,
      }}
      fallback={group.texts.map((text, number) => (
        <AppText key={number}>{text}</AppText>
      ))}
    />
  );
}

/** Retained observations stay in stored order; the separate footer owns source UI. */
export function DailyReportObservations({
  observations,
  keyPoint,
}: {
  observations: DailyReportOutput['observations'];
  keyPoint: boolean;
}) {
  if (!observations.length) return null;
  const texts = observations.map(item => item.text);
  return (
    <ReportA2UISection
      section={{
        paragraphs: texts,
        emphasis: keyPoint,
      }}
      fallback={texts.map((text, number) => (
        <AppText key={number}>{text}</AppText>
      ))}
    />
  );
}
