import type { ComparableHealthPattern } from './healthPatternScreenTypes';

/** The answer's paragraphs below its question, as Conversation keeps them and
 * the source viewer shows them. A single mean is stated once, like the card. */
export function healthPatternAnswerParagraphs(
  shown: ComparableHealthPattern,
): readonly string[] {
  return [
    shown.period,
    shown.statement,
    ...(shown.comparisonRepeatsStatement ? [] : [shown.comparison]),
    shown.rule,
  ];
}
