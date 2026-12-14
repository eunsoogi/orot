import type { EvidenceItem } from '@orot/agent-runtime';
import { t } from '../../i18n';
import { computedTopicChoices } from '../../diseaseHypotheses/computedTopicChoices';
import {
  factObject,
  renderStatisticChoices,
  statisticSourcePeriod,
  type StatisticChoice,
} from '../../diseaseHypotheses/computedStatisticChoice';
import { maxSummaryCharacters } from '../../diseaseHypotheses/sourceBoundRecordSections';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import { stableJson } from './evidenceUtils';

function exactOrderedLines(
  lines: readonly string[],
  choices: readonly StatisticChoice[],
) {
  return (
    lines.length === choices.length &&
    choices.every((choice, index) =>
      Object.values(choice.texts).includes(lines[index]!),
    )
  );
}

function exactLegacyMedicationBlock(summary: string, content: string): boolean {
  const prefix = 'health_context: ';
  if (!content.startsWith(prefix)) return false;
  try {
    const source: unknown = JSON.parse(content.slice(prefix.length));
    if (!factObject(source) || source.topic !== 'medications') return false;
    const choices = computedTopicChoices(source);
    const period = statisticSourcePeriod(source);
    if (!period || !summary.startsWith(period + '\n') || !choices.length)
      return false;
    const body = summary.slice(period.length + 1);
    const lines = body.split('\n');
    // The original deterministic formatter wrote one exact row in source order.
    if (exactOrderedLines(lines, choices)) return true;
    // Later drafts grouped source-only rows after observed rows. Require the
    // entire known tail AND an exact complete match of all individual rows.
    const observed = choices.filter(choice => !choice.displayGroup);
    const grouped = choices.filter(choice => choice.displayGroup);
    if (
      !grouped.length ||
      !exactOrderedLines(lines.slice(0, observed.length), observed)
    )
      return false;
    const selected = Object.fromEntries(
      grouped.map(choice => [choice.key, Object.keys(choice.texts)[0]]),
    );
    const used = lines.slice(0, observed.length).join('\n').length;
    const tail = renderStatisticChoices(
      selected,
      grouped,
      maxSummaryCharacters -
        period.length -
        1 -
        used -
        (observed.length ? 1 : 0),
    );
    return Boolean(tail) && lines.slice(observed.length).join('\n') === tail;
  } catch {
    return false;
  }
}

/** Presentation only, using the retained source already read for this reopen.
 * Never infer legacy prose intent, refresh it, or mutate the archive. */
export function omitExactLegacyMedicationSections(
  analysis: DiseaseHypothesisAnalysis,
  matchingEvidence: readonly EvidenceItem[],
) {
  const hypotheses = analysis.hypotheses.filter(section => {
    if (
      section.title !== t('computedTopic.title.medications') ||
      section.supportingEvidence.length !== 1 ||
      section.contraryEvidence.length ||
      section.uncertainty ||
      section.missingData.length
    )
      return true;
    const target = stableJson(section.supportingEvidence[0]);
    const proof = matchingEvidence.find(
      ({ content: _content, ...ref }) => stableJson(ref) === target,
    );
    return (
      !proof || !exactLegacyMedicationBlock(section.summary, proof.content)
    );
  });
  return hypotheses.length === analysis.hypotheses.length
    ? analysis
    : { ...analysis, hypotheses };
}
