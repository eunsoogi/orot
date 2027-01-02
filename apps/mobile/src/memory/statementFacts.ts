import {
  mayKeep,
  sameWords,
  sentencesAround,
  sentencesOf,
  withoutOpening,
  withoutSaveRequest,
} from './statementMeaning';
import { peopleIn } from './statementPeople';
import { wordCase, wordsOf } from './statementWords';
import { isStatement } from '../manualHistory/conversationHistoryIntent';
import type { ProposedConversationChange } from './conversationChangeText';

type Fact = {
  readonly from: string;
  readonly words: readonly string[];
  readonly text: string;
};
const clauseEnd = /^(.+?)(?:고|으며|며|는데|아서|어서)(?:요)?$/u;
const sharedEnd = /^(?:있어요|있습니다|있다)$/u;
const auxiliary =
  /^(?:있|없|싶|말|보|되|않|못하)(?:어|아|어요|아요|다|습니다|고|는데)$|^(?:있는|없는|되는|않는)$/u;
const conditional =
  /(?:으면|려면|거든|라면|다면|면|일까|일지)(?:\s|[.!?,]|$)|(?:것 같|수도 있|지도 모)/u;
const dependentInitial =
  /^(?:작년|재작년|올해|오늘|어제|요즘|최근|예전|\d+(?:년|월|일))/u;

const conjunction = (word: string) => {
  const ending = /(?:이랑|랑|과|와)$/u.exec(word)?.[0];
  return ending && word.length - ending.length >= 2
    ? word.slice(0, -ending.length)
    : undefined;
};

const finished = (words: readonly string[], stem: string) => [
  ...words.slice(0, -1),
  `${stem}다`,
];

/** Exposes only clear coordination. A dependent or scoped clause stays whole.
 * Even when this finds boundaries, accepting a split is a separate decision. */
export function statementFacts(said: string): readonly Fact[] {
  const full = wordsOf(said);
  const words = withoutOpening(full);
  if (
    peopleIn(said).size ||
    conditional.test(said) ||
    dependentInitial.test(words[0] ?? '') ||
    words.length < 3
  )
    return [];
  const comma = said.split(/(?<!\d),|,(?!\d)/u).map(part => part.trim());
  if (
    comma.length > 1 &&
    comma.every(part => isStatement(part) && wordsOf(part).length > 1)
  )
    return comma.map((text, index) => {
      const source = wordsOf(text);
      const own = withoutOpening(source);
      const stem = index < comma.length - 1 && clauseEnd.exec(own.at(-1)!);
      const standalone = stem ? finished(own, stem[1]!) : own;
      return {
        from: source.join(' '),
        words: standalone,
        text: standalone.join(' ') + '.',
      };
    });
  const facts: Fact[] = [];
  let start = 0;
  for (let at = 1; at < words.length - 2; at++) {
    const stem = clauseEnd.exec(words[at]!)?.[1];
    // In "먹고 있어요" the auxiliary belongs to the current predicate.
    if (!stem || at <= start || auxiliary.test(words[at + 1]!)) continue;
    const clause = words.slice(start, at + 1);
    const text = finished(clause, stem);
    facts.push({
      from: clause.join(' '),
      words: text,
      text: text.join(' ') + '.',
    });
    start = at + 1;
  }
  if (facts.length) {
    const tail = words.slice(start);
    facts.push({
      from: tail.join(' '),
      words: tail,
      text: tail.join(' ') + '.',
    });
    return facts;
  }
  // A coordinated subject can share one affirmative existential predicate.
  const end = words.at(-1)!;
  if (!sharedEnd.test(end)) return [];
  for (let at = 0; at < words.length - 2; at++) {
    const name = conjunction(words[at]!);
    if (!name) continue;
    const from = words.slice(start, at + 1);
    const next = [...from.slice(0, -1), name, end];
    facts.push({
      from: from.join(' '),
      words: next,
      text: next.join(' ') + '.',
    });
    start = at + 1;
  }
  if (!facts.length) return [];
  const tail = words.slice(start);
  facts.push({ from: tail.join(' '), words: tail, text: tail.join(' ') + '.' });
  return facts;
}

/** The stored sentence may have several facts even when none can safely be
 * separated. A partial edit of such a sentence must keep the original. */
export const mayBundleFacts = (text: string) =>
  sentencesOf(text).filter(part => wordsOf(part).length > 0).length > 1 ||
  conditional.test(text) ||
  wordsOf(text).some(
    (word, at, words) =>
      at < words.length - 1 &&
      ((at > 0 &&
        at < words.length - 2 &&
        clauseEnd.test(word) &&
        !auxiliary.test(words[at + 1]!)) ||
        (at < words.length - 2 && conjunction(word))),
  );

// An additive particle after a completed independent fact may be left out of
// the model's phrasing. Keep the source word in the stored sentence, because
// the same final syllable can also be part of a name.
function verifiedText(part: Fact, text: string, later: boolean) {
  const written = withoutOpening(wordsOf(text));
  if (sameWords(part.words, written)) return text;
  if (!later || !sharedEnd.test(part.words.at(-1) ?? '')) return undefined;
  const additive = part.words.findIndex((source, index) => {
    const expected = wordCase(written[index] ?? '').base;
    return expected.length >= 2 && source === expected + '도';
  });
  if (
    additive >= 0 &&
    sameWords(
      part.words.map((word, index) =>
        index === additive ? wordCase(written[additive]!).base : word,
      ),
      written,
    )
  )
    return part.text;
  return undefined;
}

/** Accept only an ordered, complete partition of the person's own statement.
 * One dropped, moved, or added word makes the whole sentence authoritative. */
export function verifiedStatementFacts(
  message: string,
  changes: readonly ProposedConversationChange[],
  asked: boolean,
): ReadonlyMap<ProposedConversationChange, string> {
  const verified = new Map<ProposedConversationChange, string>();
  for (const sentence of sentencesOf(message)) {
    const said = withoutSaveRequest(sentence);
    if (!mayKeep(said, asked)) continue;
    const parts = statementFacts(said);
    if (parts.length < 2) continue;
    const proposals = changes.filter(change => {
      const from = change.from?.trim();
      return (
        change.action === 'save' &&
        from &&
        said.includes(from) &&
        message.indexOf(from) === message.lastIndexOf(from) &&
        sentencesAround(message, from).every(
          origin => withoutSaveRequest(origin) === said,
        )
      );
    });
    if (proposals.length !== parts.length) continue;
    const words = withoutOpening(wordsOf(said)).join(' ');
    const verifiedParts = proposals.map((change, index) => {
      const text = change.text?.trim() ?? '';
      const quote = withoutOpening(wordsOf(change.from ?? '')).join(' ');
      const part = parts[index]!;
      if (
        !mayKeep(text, asked) ||
        !(part.from.includes(quote) || words === quote)
      )
        return undefined;
      return verifiedText(part, text, index > 0);
    });
    if (verifiedParts.every(text => text !== undefined))
      proposals.forEach((change, index) =>
        verified.set(change, verifiedParts[index]!),
      );
  }
  return verified;
}
