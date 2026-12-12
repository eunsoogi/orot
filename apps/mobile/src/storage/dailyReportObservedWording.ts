import type { DailyReportOutput } from '@orot/domain';
import {
  activityOccurrence,
  isCaveat,
  uncertainOccurrence,
  observationEvidence,
  type ObservationEvidence,
} from './dailyReportObservationEvidence';
import { t } from '../i18n';
import {
  maskParentheticals,
  rewriteParentheticals,
} from './dailyReportParentheticals';

const observationTopic = /운동|활동|수면|잠을|걸음\s*수/u;
// The same inflected connectors define both where a clause can be split and
// how to finish it when the clause after it is removed.
const nominalConnector = /(?:이고|이지만|인\s+(?:반면|데\s+비해))/u;
const pastConnector = /[했됐었았였](?:고|지만|으나|는데)/u;
const connector = `${nominalConnector.source}|${pastConnector.source}`;
const clauseBoundary = new RegExp(
  String.raw`,\s*|(?<=(?:${connector}|지만)\0*)\s+`,
  'gu',
);
const clauseEnding = new RegExp(String.raw`(?:${connector})(?=[\s\0]*$)`, 'u');
const sentenceBoundary = /(?<=[.!?])\s+|\n+/gu;
const observationWording = /기록(?:된|됐|되었)|확인(?:된|됐|되었)/u;
const subjectlessSync = /^동기화(?:가|되지)?\s*않/u;
const subjectlessRecordCaveat =
  /^(?:동기화|집계|누락|빠졌|빠질|기록되지|넘어오지)/u;
const dependentOccurrenceEnding = /(?:는지|건지|것인지)(?:는|를)?$/u;
const uncertaintyContinuation = new RegExp(
  String.raw`^(?:[\p{L}\p{N}\s]+?(?:으로|로|에서)(?:는|도)?\s+)?(?:${uncertainOccurrence.source})`,
  'u',
);

const proseText = (text: string) =>
  maskParentheticals(text).replace(/\0+/gu, ' ').trim();

function retainedAsides(text: string) {
  const mask = maskParentheticals(text);
  // Slice each run from the screened original, including adjacent asides.
  return Array.from(mask.matchAll(/\0+/gu), ({ 0: span, index }) =>
    text.slice(index, index + span.length),
  ).join('');
}

function finishClause(text: string) {
  const ending = clauseEnding.exec(maskParentheticals(text));
  if (!ending) return text;
  const [connectorText] = ending;
  const replacement = nominalConnector.test(connectorText)
    ? '이에요'
    : `${connectorText[0]}어요`;
  return (
    text.slice(0, ending.index) +
    replacement +
    text.slice(ending.index + connectorText.length)
  );
}

function splitProse(text: string, boundary: RegExp) {
  const parts: string[] = [];
  let cursor = 0;
  for (const { 0: separator, index } of maskParentheticals(text).matchAll(
    boundary,
  )) {
    parts.push(text.slice(cursor, index));
    cursor = index + separator.length;
  }
  parts.push(text.slice(cursor));
  return parts;
}

/** Remove conjecture while retaining separately screened asides. */
function withoutCaveat(
  sentence: string,
  evidence: ObservationEvidence,
  inheritsObservationTopic = false,
) {
  const hasObservationTopic = observationTopic.test(proseText(sentence));
  if (!inheritsObservationTopic && !hasObservationTopic) return sentence;
  const clauses = splitProse(sentence, clauseBoundary);
  const mainClauses = clauses.map(proseText);
  const supported = new Set<number>();
  let lastMain = -1;
  for (let index = 0; index < clauses.length; index++) {
    const main = mainClauses[index]!;
    const next = mainClauses[index + 1];
    // A comma can interrupt an indirect question without ending its meaning.
    if (
      next &&
      dependentOccurrenceEnding.test(main) &&
      evidence.emptyWorkout &&
      activityOccurrence.test(main) &&
      uncertaintyContinuation.test(next)
    ) {
      index++;
    } else if (
      !(hasObservationTopic || subjectlessRecordCaveat.test(main)) ||
      !isCaveat(main, evidence)
    ) {
      supported.add(index);
      if (main) lastMain = index;
    }
  }
  if (supported.size === clauses.length) return sentence;
  const truncated = lastMain >= 0 && lastMain < clauses.length - 1;
  let remaining = '';
  let hasMain = false;
  clauses.forEach((clause, index) => {
    if (!supported.has(index) || !mainClauses[index]) {
      remaining += retainedAsides(clause);
      return;
    }
    if (hasMain) remaining += ', ';
    remaining +=
      truncated && index === lastMain ? finishClause(clause) : clause;
    hasMain = true;
  });
  return truncated ? `${remaining}.` : remaining;
}

function screenSentences(
  text: string,
  screen: (sentence: string, previous: string | undefined) => string,
) {
  const sentences = splitProse(text, sentenceBoundary);
  const screened = sentences.map((part, index) =>
    screen(part, sentences[index - 1]),
  );
  if (screened.every((sentence, index) => sentence === sentences[index]))
    return text;
  return screened.filter(Boolean).join(' ').trim();
}

function asideTopicAt(masked: string, offset: number, inheritsTopic: boolean) {
  let start = 0;
  for (const { 0: separator, index } of masked.matchAll(sentenceBoundary)) {
    if (index > offset)
      return scopeHasTopic(masked.slice(start, index), !start && inheritsTopic);
    start = index + separator.length;
  }
  return scopeHasTopic(masked.slice(start), !start && inheritsTopic);
}

function scopeHasTopic(masked: string, inheritsTopic: boolean) {
  const prose = masked.replace(/\0+/gu, ' ').trim();
  return (
    observationTopic.test(prose) ||
    (inheritsTopic && (!prose || subjectlessRecordCaveat.test(prose)))
  );
}

function followsMeasuredSleep(previous: string, evidence: ObservationEvidence) {
  const prior = proseText(previous);
  return (
    evidence.matchesSleep(prior) &&
    observationWording.test(prior) &&
    !isCaveat(prior, evidence)
  );
}

function screenPart(
  part: string,
  previous: string | undefined,
  evidence: ObservationEvidence,
  inherits = false,
) {
  // Only the immediately preceding observation can supply an omitted subject.
  const follows = previous && followsMeasuredSleep(previous, evidence);
  if (follows && /^얼마나\s*잤는지(?:는)?\s*알\s*수\s*없어요[.!]?$/u.test(part))
    return '';
  return withoutCaveat(
    part,
    evidence,
    previous
      ? Boolean(follows && subjectlessSync.test(proseText(part)))
      : inherits,
  );
}

function screenAside(
  evidence: ObservationEvidence,
  inner: string,
  open: string,
  close: string,
  inheritsTopic: boolean,
) {
  const screened = screenSentences(inner, (part, previous) =>
    screenPart(part, previous, evidence, inheritsTopic),
  );
  // If only an independent nested aside survives, retain its own delimiters.
  const prose = screened === inner ? screened : proseText(screened);
  return /[\p{L}\p{N}]/u.test(prose)
    ? `${open}${screened}${close}`
    : retainedAsides(screened);
}

function screenObservationSentence(
  evidence: ObservationEvidence,
  sentence: string,
  previous: string | undefined,
) {
  const outsideAsides = rewriteParentheticals(
    sentence,
    asideTopicAt,
    screenAside.bind(null, evidence),
  );
  if (!/[\p{L}\p{N}]/u.test(outsideAsides) && outsideAsides !== sentence)
    return '';
  return screenPart(outsideAsides, previous, evidence);
}

function screenInterpretation(text: string, evidence: ObservationEvidence) {
  const screened = screenSentences(
    text,
    screenObservationSentence.bind(null, evidence),
  );
  return screened === text
    ? text
    : screened.replace(/\s+([.!?])/gu, '$1').trim();
}

/** Screen stock conjecture in generated Daily Report sentences. Reviewed
 * guidance and app-authored observations and limitations use other labels. */
export function screenDailyReportInterpretations(report: DailyReportOutput) {
  const prefix = t('dailyReport.analysis.generated', { text: '' });
  const supportedContext = report.supportedContext.flatMap(claim => {
    if (claim.section !== 'model' || !claim.text.startsWith(prefix))
      return [claim];
    const text = claim.text.slice(prefix.length);
    const remaining = screenInterpretation(
      text,
      observationEvidence(report, claim),
    );
    if (remaining === text) return [claim];
    return remaining
      ? [
          {
            ...claim,
            text: t('dailyReport.analysis.generated', { text: remaining }),
          },
        ]
      : [];
  });
  return { ...report, supportedContext };
}
