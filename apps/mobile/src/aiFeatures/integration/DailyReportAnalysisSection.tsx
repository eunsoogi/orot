import type { DailyReportOutput } from '@orot/domain';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { ReportA2UISection } from '../../ragConversation/ReportA2UISection';
import { dailyReportFocusHeading } from './dailyReportFocus';

type Claims = DailyReportOutput['supportedContext'];

/** Split claims where the stored focus or section changes, keeping order. */
function claimGroups(claims: Claims) {
  const groups: { heading?: string; texts: string[] }[] = [];
  claims.forEach((item, index) => {
    const previous = claims[index - 1];
    const heading = item.focus
      ? item.focus !== previous?.focus
        ? dailyReportFocusHeading(item.focus)
        : undefined
      : item.section && item.section !== previous?.section
        ? t(`dailyReport.analysis.${item.section}`)
        : undefined;
    if (heading !== undefined || !groups.length)
      groups.push({ ...(heading !== undefined ? { heading } : {}), texts: [] });
    groups[groups.length - 1]!.texts.push(item.text);
  });
  return groups;
}

/** Render stored prose in its exact order. Older unsectioned reports are not
 * retrospectively classified, rewritten or given a new clinical priority.
 * Headings stay native; each group's claims are one A2UI surface, and the
 * first group is the key-point card. */
export function DailyReportAnalysis({ claims }: { claims: Claims }) {
  if (!claims.length) return null;
  return (
    <>
      {!claims[0]?.focus ? (
        <AppText accessibilityRole="header">
          {t('dailyReport.supportedContext')}
        </AppText>
      ) : null}
      {claimGroups(claims).map((group, index) => (
        <ReportGroup key={index} group={group} emphasis={index === 0} />
      ))}
    </>
  );
}

function ReportGroup({
  group,
  emphasis,
}: {
  group: { heading?: string; texts: string[] };
  emphasis: boolean;
}) {
  return (
    <>
      {group.heading !== undefined ? (
        <AppText accessibilityRole="header">{group.heading}</AppText>
      ) : null}
      <ReportA2UISection
        section={{ paragraphs: group.texts, emphasis }}
        fallback={group.texts.map((text, number) => (
          <AppText key={number}>{text}</AppText>
        ))}
      />
    </>
  );
}
