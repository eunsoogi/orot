import type { DailyReportOutput } from '@orot/domain';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { ReportA2UISection } from '../../ragConversation/ReportA2UISection';
import { dailyReportFocusHeading } from './dailyReportFocus';

type Claims = DailyReportOutput['supportedContext'];

/** Split claims where the stored focus or section changes, keeping order. */
function claimGroups(claims: Claims) {
  const groups: {
    heading?: string;
    gap: boolean;
    texts: string[];
    sources: Set<string>;
  }[] = [];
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
      groups.push({
        ...(heading !== undefined ? { heading } : {}),
        gap: item.focus === 'gap',
        texts: [],
        sources: new Set(),
      });
    const group = groups[groups.length - 1]!;
    group.texts.push(item.text);
    // Display-only: distinct stored sources behind the group's claims.
    for (const ref of item.sourceReferences ?? [])
      group.sources.add(JSON.stringify([ref.source, ref.recordId]));
  });
  return groups;
}

/** Render stored prose in its exact order. Older unsectioned reports are not
 * retrospectively classified, rewritten or given a new clinical priority.
 * Each group's claims are one A2UI surface; the first group is the key-point
 * card with its heading, and later headings stay native headers. */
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
  group: ReturnType<typeof claimGroups>[number];
  emphasis: boolean;
}) {
  const count = group.sources.size;
  return (
    <ReportA2UISection
      section={{
        title: group.heading,
        paragraphs: group.texts,
        // A gap names what the records cannot yet judge, so it reads as a list.
        list: group.gap,
        evidence: count
          ? t('conversationTemplate.evidenceCount', { count })
          : undefined,
        emphasis,
      }}
      fallback={group.texts.map((text, number) => (
        <AppText key={number}>{text}</AppText>
      ))}
    />
  );
}

/** Retained observation records in stored order as one A2UI surface, with
 * the count of their own distinct sources. An older report that has only
 * observations shows them as its key card. */
export function DailyReportObservations({
  observations,
  keyPoint,
}: {
  observations: DailyReportOutput['observations'];
  keyPoint: boolean;
}) {
  if (!observations.length) return null;
  const sources = new Set(
    observations.flatMap(item =>
      (item.sourceReferences ?? []).map(ref =>
        JSON.stringify([ref.source, ref.recordId]),
      ),
    ),
  );
  const texts = observations.map(item => item.text);
  return (
    <ReportA2UISection
      section={{
        paragraphs: texts,
        evidence: sources.size
          ? t('conversationTemplate.evidenceCount', { count: sources.size })
          : undefined,
        emphasis: keyPoint,
      }}
      fallback={texts.map((text, number) => (
        <AppText key={number}>{text}</AppText>
      ))}
    />
  );
}
