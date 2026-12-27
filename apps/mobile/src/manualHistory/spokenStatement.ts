import { declinesStatementRetention } from '../memory/userStatementMemory';
import {
  currentStatementReminder,
  isEligibleConversationMemorySource,
} from './conversationHistoryIntent';

const maximumLine = 4000;

// "…, 이거 꼭 기억해 줄래?" A bare "기록해" can be the user's own habit, so the
// request needs its "for me" ending.
const requestTail =
  /(?:^|[\s,、]+)(?:(?:이거|이걸|이것|그거|그걸|그것|(?:이|그|방금\s*말한|지금\s*말한)\s*(?:거|것|걸|내용|말))(?:을|를|은|는|도|좀)?\s*)?(?:(?:꼭|좀|잘)\s*)*(?:기억|저장|기록)해\s*(?:줘요?|주세요|줄래요?|주겠어요?|주시겠어요|줄\s*수\s*있어요?|둬요?|두세요)[.!?。？！]*$/u;
const englishTail =
  /(?:^|[\s,]+)(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:remember|save)\s+(?:this|that|it)(?:\s+(?:for\s+me|please))*[.!?]*$/iu;
const englishLead =
  /^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?remember\s+that\s+/iu;

/** Speech has no typed punctuation to copy, and a model hears the audio rather
 * than reads the transcript. Compare the words and nothing else. */
const words = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');

/** One spoken sentence without its request to remember. A cut that would leave
 * an object without its verb is not a separate statement. */
function withoutRequest(sentence: string) {
  const lead = englishLead.exec(sentence)?.[0].length ?? 0;
  const body = sentence.slice(lead);
  const kept = body.replace(requestTail, '').replace(englishTail, '');
  return { lead, text: /[을를]$/u.test(kept) ? body : kept };
}

/**
 * The part of one app-finalized transcript line that a proposed statement
 * names, copied from the transcript itself. The proposal must be complete
 * sentences the user said, word for word: only spacing, letter case and
 * punctuation may differ, so model-written text never becomes the saved text.
 * The request to remember is not part of the statement.
 */
export function spokenStatement(
  line: string,
  proposed: unknown,
): string | undefined {
  if (typeof proposed !== 'string' || line.length > maximumLine) return;
  const wanted = words(proposed);
  const reminder = currentStatementReminder(line);
  if (
    !wanted ||
    declinesStatementRetention(line) ||
    (reminder && !reminder.statement)
  )
    return;
  // Consecutive sentences form one passage; a request between them ends it.
  const passages: { start: number; end: number }[][] = [[]];
  for (const match of line.matchAll(
    /\S[\s\S]*?(?:[.!?。？！]+(?=\s|$)|\s*$)/gu,
  )) {
    const { lead, text } = withoutRequest(match[0].trimEnd());
    const start = match.index + lead;
    if (words(text)) passages.at(-1)!.push({ start, end: start + text.length });
    if (lead + text.length < match[0].trimEnd().length) passages.push([]);
  }
  const all = passages.flat();
  // The text around a statement can negate, quote or doubt it.
  if (
    !isEligibleConversationMemorySource(
      all.map(({ start, end }) => line.slice(start, end)).join(' '),
    )
  )
    return;
  const repeatsLine = words(line) === wanted;
  for (const sentences of passages)
    for (let first = 0; first < sentences.length; first++)
      for (let last = sentences.length - 1; last >= first; last--) {
        const text = line.slice(sentences[first]!.start, sentences[last]!.end);
        if (
          words(text) === wanted ||
          (repeatsLine && last - first + 1 === all.length)
        )
          return text;
      }
}
