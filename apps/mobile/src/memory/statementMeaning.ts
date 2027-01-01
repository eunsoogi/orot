import { withoutKeepRequest } from '../manualHistory/asksToRemember';
import {
  isEligibleConversationMemorySource,
  isHistoryPointer,
  isStatement,
  statementToRemember,
} from '../manualHistory/conversationHistoryIntent';
import { declinesStatementRetention } from './userStatementMemory';
import {
  leadingSubject,
  peopleIn,
  speaksOfOneself,
  startsWithPerson,
} from './statementPeople';
import { plainEnding, wordCase, wordsOf } from './statementWords';

const maxLength = 900;
// The person asks or guesses; neither says something about them.
const guess =
  /혹시|[?？]|(?:인가|일까|을까|는지|건지|까요|던가)(?:요)?\s*[.!。]*$/u;
// Without punctuation, a fused form ending in 나요 may be a question or
// the verb 나다. A direct instruction to keep it resolves the bare ending.
const ambiguousQuestion = /(?:^|\s)\S+나요\s*$/u;
// Numbers that identify a person or an account.
const identifier =
  /\d{6}\s*-?\s*[1-8]\d{6}|(?:\d[ -]?){13,19}|주민\s*(?:등록|번호|뒷)|여권\s*번호|면허\s*번호|(?<![a-z\d])[a-z]{1,2}\d{7,8}(?!\d)|(?<![a-z\d])[a-z]\d{3}[a-z]\d{4}(?!\d)|(?<!\d)\d{2}-\d{2}-\d{6}-\d{2}(?!\d)|면허\D{0,8}\d{6}|계좌|카드\s*번호|\b(?:ssn|passport number|account number)\b/iu;
// "Do not remember this", said about any part of the message.
const refusal =
  /(?:기억|저장|기록|메모)\s*하지\s*(?:는|도)?\s*(?:말|마)|비밀로\s*(?:해|하)|\b(?:do\s+not|don['’]?t)\s+(?:save|store|keep)\s+(?:this|that|it)\b|\bplease\s+(?:do\s+not|don['’]?t)\s+remember\b/iu;

/** Whether the person asks not to keep what this message says. */
export const refusesToKeep = (message: string) =>
  refusal.test(message) || declinesStatementRetention(message);

/** Whether these words of the person may be kept at all. */
export const mayKeep = (sentence: string, asked = false) =>
  sentence.length >= 2 &&
  sentence.length <= maxLength &&
  !isHistoryPointer(sentence) &&
  !guess.test(sentence) &&
  (asked || !ambiguousQuestion.test(sentence)) &&
  !identifier.test(sentence) &&
  !refusesToKeep(sentence) &&
  isEligibleConversationMemorySource(sentence);

/** Drops the request itself, so "… 기억해 줘" is not part of what is kept. */
export const withoutSaveRequest = (sentence: string) =>
  withoutKeepRequest(sentence)
    .replace(
      /^(?:(?:기억|저장|기록)해\s*(?:줘|주세요)?|(?:please\s+)?remember(?:\s+that)?)\s*[:：]?\s*/iu,
      '',
    )
    .trim();

/** What a request to remember says itself, when it says something. */
export function statedInRequest(message: string): string | undefined {
  const own = statementToRemember(message);
  if (own) return own;
  const said = withoutSaveRequest(message);
  return said !== message.trim() && mayKeep(said, true) && isStatement(said)
    ? said
    : undefined;
}

/** The sentences of a message, with their spaces and marks. */
export const sentencesOf = (message: string) =>
  message.split(/(?<=[.!?。？\n])(?!\d)/u);

/** The complete sentences around each place that says these words. A sentence
 * that leaves out who it is about, after one about another person, is only
 * complete together with that one. */
export function sentencesAround(message: string, from: string): string[] {
  const parts = sentencesOf(message);
  const found = new Set<string>();
  for (
    let start = from ? message.indexOf(from) : -1;
    start >= 0;
    start = message.indexOf(from, start + 1)
  ) {
    let offset = 0;
    const held = parts.flatMap((part, index) => {
      const begins = offset;
      offset += part.length;
      return begins < start + from.length && offset > start ? [index] : [];
    });
    let first = held[0] ?? 0;
    const alone = (index: number) =>
      speaksOfOneself(parts[index]!) || startsWithPerson(parts[index]!);
    if (!alone(first)) {
      let before = first - 1;
      while (before >= 0 && !alone(before) && !leadingSubject(parts[before]!))
        before -= 1;
      if (before >= 0 && !speaksOfOneself(parts[before]!)) first = before;
      else if (before < 0 && first > 0) {
        const prior = parts[first - 1]!.trim();
        // A speaker can omit the particle from a name the app has never seen.
        // Keep that context rather than guessing the second sentence is about them.
        if (wordsOf(prior).length > 1 && isStatement(prior) && mayKeep(prior))
          first -= 1;
      }
    }
    found.add(
      parts
        .slice(first, (held.at(-1) ?? 0) + 1)
        .join('')
        .trim(),
    );
  }
  return [...found].filter(Boolean);
}

// They open a sentence and say nothing: "저는", "근데", "I".
const opening =
  /^(?:저|저는|나|나는|난|제가|내가|제|내|저의|나의|사실|근데|그런데|그리고|참|아|음|예|솔직히|말했듯이|안녕하세요|i|well|so)$/u;
export function withoutOpening(words: readonly string[]) {
  let start = 0;
  while (start < words.length - 1 && opening.test(words[start]!)) start += 1;
  return words.slice(start);
}

/** The same word in the same place. Only a case particle may differ or be left
 * out, and never one that turns who does something into who it is done to. */
function sameInPlace(one: string, other: string): boolean {
  if (one === other) return true;
  const [a, b] = [wordCase(one), wordCase(other)];
  // "고양이" can be a bare word or one with a particle.
  if (a.base !== b.base) return false;
  if (a.case === b.case) return true;
  const both = [a.case, b.case];
  return peopleIn(a.base).size
    ? both.every(name => name === 'subject' || name === 'topic')
    : both.some(name => name === undefined || name === 'topic');
}

export const sameWords = (one: readonly string[], other: readonly string[]) =>
  one.length === other.length &&
  one.length > 0 &&
  one.every(
    (word, index) =>
      sameInPlace(word, other[index]!) ||
      (index === one.length - 1 &&
        plainEnding(word) === plainEnding(other[index]!)),
  );

/** Whether two sentences say the same: every word in its place, apart from
 * openings, case particles and politeness. A lost, added, moved or replaced
 * word is a difference, so nothing has to be known about what it means. */
export const saysTheSame = (one: string, other: string) =>
  sameWords(withoutOpening(wordsOf(one)), withoutOpening(wordsOf(other)));

const has = /^(\S*[가이])\s+있(?:고|으며)$/u;
const simpleEnd =
  /^(?:있|먹|맞|앓|받|복용하|마시)$|^(?:있|먹|맞|앓|받|복용하|마시)고$/u;
const simpleWord =
  /마다$|[을를이가]$|^(?:매일|매주|매달|아침|점심|저녁|하루|한|두|세|네)$|^\d/u;
const describes = /[는은던한할된인]$/u;

/** "A가 있고 B를 먹어요" states two facts. Only this plain form is taken apart:
 * each half has its own words for what, when and how much, and nothing in one
 * half can say whether the other is true. Any other sentence is kept whole. */
export function separateFacts(
  sentence: string,
): readonly { readonly from: string; readonly text: string }[] {
  if (peopleIn(sentence).size) return [];
  const match = /^(.*?있(?:고|으며))[\s,]+(\S.*)$/u.exec(sentence);
  if (!match) return [];
  const [, first = '', second = ''] = match;
  const what = withoutOpening(wordsOf(first)).join(' ');
  if (!has.test(what)) return [];
  const words = wordsOf(second);
  const end = plainEnding(words.at(-1)!);
  const middle = words.slice(0, -1);
  if (
    !middle.length ||
    !simpleEnd.test(end) ||
    !middle.every(
      (word, index) =>
        simpleWord.test(word) ||
        (/^\d/u.test(middle[index + 1] ?? '') && !describes.test(word)),
    )
  )
    return [];
  return [
    { from: first, text: `${what.replace(/있\S+$/u, '있어요')}.` },
    { from: second, text: second },
  ];
}
