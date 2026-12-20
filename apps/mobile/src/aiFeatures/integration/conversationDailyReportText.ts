import {
  dailyReportFocusHeading,
  dailyReportMainClaims,
} from './dailyReportFocus';
import { dailyMealNutritionDisplayOnly } from './dailyReportMealNutrition';
import { dailyReportCoverageMeaning } from './dailyReportCoverageMeaning';
import {
  sourceLabel,
  limitationLabel,
  statusLabel,
} from './dailyReportCoveragePresentation';
import { dailyReportEmptyActivity } from './dailyReportEmptyActivity';
import { dailyReportCoverageCounts } from './dailyReportCoverageCounts';
import type { ConversationReport } from '../../ragConversation/conversationReportTemplate';
import type { DailyReportLookup } from '../../storage/dailyReportStorageTypes';

type Source = Extract<
  DailyReportLookup,
  { status: 'saved' }
>['report']['supportedContext'][number]['sourceReferences'][number];
import { formatDateTime, t } from '../../i18n';

/** Report actual source errors without exposing missingness or counts on new reports. */
export function dailyReportVisibleSourceErrors(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
) {
  const counts = dailyReportCoverageCounts(
    saved.context.sourceSnapshot?.records,
  );
  return saved.report.coverage.flatMap(item => {
    const meaning = dailyReportCoverageMeaning(item);
    // A concrete failed or stale source is not a generic data-sufficiency judgement.
    if (meaning !== 'failed' && meaning !== 'stale') return [];
    const count = counts?.get(item.source);
    const details = [
      ...(saved.report.focusedPresentation || count === undefined
        ? []
        : [t('dailyReport.coverage.count', { count })]),
      statusLabel(meaning),
      ...item.limitationCodes
        .filter(code =>
          ['source_query_failed', 'source_data_stale'].includes(code),
        )
        .map(limitationLabel),
    ];
    return [
      `${sourceLabel(item.source)}: ${[...new Set(details.filter(Boolean))].join('. ')}`,
    ];
  });
}

/** Assemble the display structure from validated fields, never from prose markers. */
export function dailyReportPresentation(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
  /** Display-only: receives each shown section's stored sources, in order. */
  collect?: (sources: readonly Source[]) => void,
  scope: 'local-display' | 'conversation-text' = 'local-display',
): ConversationReport {
  const coverage = dailyReportVisibleSourceErrors(saved);
  const sections: ConversationReport['sections'][number][] = [];
  function add(
    title: string,
    paragraphs: readonly string[],
    display: { list?: boolean; sources?: readonly Source[] } = {},
  ) {
    if (!paragraphs.length) return;
    // Display-only metadata: distinct stored sources and list layout. The
    // persisted text contract below ignores both.
    const evidenceCount = new Set(
      display.sources?.map(ref => JSON.stringify([ref.source, ref.recordId])),
    ).size;
    collect?.(display.sources ?? []);
    sections.push({
      title,
      content: paragraphs.join('\n\n'),
      ...(display.list ? { list: true } : {}),
      ...(evidenceCount ? { evidenceCount } : {}),
    });
  }
  let claims: string[] = [];
  let sources: Source[] = [];
  let focus: string | undefined;
  let heading = t('dailyReport.supportedContext');
  const primary = dailyReportMainClaims(
    saved.report.supportedContext,
    saved.report.focusedPresentation,
  );
  // The answer is also prompt history and a generated-artifact source.
  // The owned section receipt displays these local paragraphs separately.
  const visible =
    scope === 'local-display'
      ? primary
      : primary.filter(claim => !dailyMealNutritionDisplayOnly(claim));
  for (const [index, claim] of visible.entries()) {
    if (
      (claim.focus && claim.focus !== visible[index - 1]?.focus) ||
      (!claim.focus &&
        claim.section &&
        claim.section !== visible[index - 1]?.section)
    ) {
      // A gap names what the records cannot yet judge, so it reads as a list.
      add(heading, claims, { sources, list: focus === 'gap' });
      focus = claim.focus;
      heading = claim.focus
        ? dailyReportFocusHeading(claim.focus)
        : t(`dailyReport.analysis.${claim.section!}`);
      claims = [];
      sources = [];
    }
    claims.push(claim.text);
    sources.push(...(claim.sourceReferences ?? []));
  }
  add(heading, claims, { sources, list: focus === 'gap' });
  if (primary === saved.report.supportedContext)
    add(
      t('dailyReport.observations'),
      [
        ...dailyReportEmptyActivity(saved.report.coverage),
        ...saved.report.observations.map(item => item.text),
      ],
      {
        sources: saved.report.observations.flatMap(
          item => item.sourceReferences ?? [],
        ),
      },
    );
  add(t('dailyReport.suggestedQuestions'), saved.report.followUpQuestions);
  add(t('dailyReport.coverage.attention'), coverage, { list: true });

  return {
    title: t('dailyReport.title'),
    introduction: t('dailyReport.reportCutoff', {
      time: formatDateTime(
        new Date(saved.context.generationCutoff),
        saved.context.identity.timeZone,
      ),
    }),
    sections,
  };
}

/** Conversation and tool payloads cannot include local-only display claims. */
export function dailyReportConversationPresentation(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
) {
  return dailyReportPresentation(saved, undefined, 'conversation-text');
}

/** Keep the existing text contract for persisted chat answers. */
export function conversationDailyReportText(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
) {
  const { title, introduction, sections } =
    dailyReportConversationPresentation(saved);
  return [
    `# ${title}`,
    introduction,
    ...sections.flatMap(section => [`## ${section.title}`, section.content]),
  ].join('\n\n');
}

/** Keep the collapsed Overview in one text region, without promoting a second
 * assessment. Only a distinct same-day record already cited in the saved
 * report may add context; history and coverage-only statements stay out. */
export function dailyReportOverviewTakeaway(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
  report: ConversationReport,
): string | undefined {
  const summary =
    report.sections.find(
      section => section.title === t('dailyReport.focus.takeaway'),
    ) ?? report.sections[0];
  if (!summary || !saved.report.focusedPresentation) return summary?.content;
  const { supportedContext } = saved.report;
  const sourceKey = (ref: Source) => JSON.stringify([ref.source, ref.recordId]);
  const used = new Set(
    supportedContext
      .filter(item => item.focus === 'takeaway')
      .flatMap(item => item.sourceReferences.map(sourceKey)),
  );
  if (!used.size) return summary.content;
  const admitted = new Set(
    saved.context.sourceSnapshot?.records
      .filter(item => item.source === 'health_observation' && !item.contextRole)
      .map(sourceKey),
  );
  const shown = new Set([summary.content.trim()]);
  const extra: string[] = [];
  for (const item of supportedContext) {
    if (item.focus !== 'observation' || shown.has(item.text.trim())) continue;
    const keys = item.sourceReferences.map(sourceKey);
    if (!keys.length || keys.some(key => !admitted.has(key) || used.has(key)))
      continue;
    for (const key of keys) used.add(key);
    shown.add(item.text.trim());
    extra.push(item.text);
    if (extra.length === 2) break;
  }
  return [summary.content, ...extra].join(' ');
}
