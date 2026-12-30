import {
  isEligibleConversationMemorySource,
  isHistoryPointer,
} from '../manualHistory/conversationHistoryIntent';
import type { ProposedChangeFields } from '../conversationTools/changeDeclaration';
import type { FixedKind } from './conversationChangeRequest';
import { declinesStatementRetention } from './userStatementMemory';
import { statementWords } from './noteSubject';

/** One change that a model asks for. The app decides whether it is carried out. */
export type ProposedConversationChange = {
  readonly item: 'memory' | 'record';
  readonly action: 'save' | 'change' | 'forget';
  /** The short sentence to keep. Empty for a removal. */
  readonly text?: string;
  /** The person's own words that the sentence comes from. */
  readonly from?: string;
  /** What a change or a removal is about. */
  readonly target?: ConversationChangeTarget;
  /** The model says that it is one of these, which no conversation can change. */
  readonly fixed?: FixedKind;
};

export type ConversationChangeTarget = {
  readonly words: string;
  /** Set when the model named an item that a lookup of this answer returned. */
  readonly evidence?: {
    readonly ids: readonly string[];
    readonly content: string;
    readonly fixed?: FixedKind;
  };
};

/** One proposal of a model. `evidence` is the item that the answer looked up. */
export const proposedConversationChange = (
  { action, item, target, from, text }: ProposedChangeFields,
  evidence?: ConversationChangeTarget['evidence'],
): ProposedConversationChange => ({
  action,
  item: item === 'memory' ? item : 'record',
  ...(item !== 'memory' && item !== 'record' && { fixed: item }),
  ...(action !== 'forget' && { from, text }),
  ...(action !== 'save' && {
    target: { words: evidence ? '' : target, ...(evidence && { evidence }) },
  }),
});

const maxLength = 900;
const particles =
  /(?:이에요|예요|입니다|이다|에서|에게|으로|부터|까지|은|는|이|가|을|를|에|의|도|로|과|와|만|요)$/u;
// Words that carry no fact of their own, so a rewritten sentence may add them.
const fillers =
  /^(?:저|나|제|내|본인|사용자|있[^\s]*|해|하[^\s]*|합니다|한다|했[^\s]*|이고|복용[^\s]*|먹[^\s]*|선호[^\s]*|원[^\s]*|i|am|my|have|the|a|an|is|and|take|user)$/iu;
// A sentence must keep each of these when the person used it.
const kept: readonly RegExp[] = [
  /(?:^|\s)(?:안|못)\s|않|없|아니|아닌|말고|끊|중단|그만|못\s*(?:먹|하|해)|\b(?:not|no|never|stopped|quit)\b|n['’]t\b/iu,
  /같[아은다]|아마|혹시|모르|몰라|의심|추정|듯|\b(?:maybe|might|probably|think|suspect)\b/iu,
  /어제/u,
  /오늘/u,
  /내일/u,
  /지난|작년|재작년|\blast\b/iu,
  /올해|이번/u,
  /다음|내년|\bnext\b/iu,
  /예전|전에|어렸을|과거|\b(?:used to|ago)\b/iu,
];
// The person asks or guesses; neither says something about them.
const guess =
  /혹시|[?？]|(?:인가|일까|을까|는지|건지|까요|던가|(?<![\s어만떠끝타겨열화땀혼겁억])나요)(?:요)?\s*[.!。]*$/u;
// Numbers that identify a person or an account.
const identifier =
  /\d{6}\s*-?\s*[1-8]\d{6}|(?:\d[ -]?){13,19}|주민\s*등록|여권\s*번호|면허\s*번호|계좌|카드\s*번호|\b(?:ssn|passport number|account number)\b/iu;

// "Do not remember this", said about any part of the message.
const refusal =
  /(?:기억|저장|기록|메모)\s*하지\s*(?:는|도)?\s*(?:말|마)|\b(?:do\s+not|don['’]?t)\s+(?:save|store|keep)\s+(?:this|that|it)\b|\bplease\s+(?:do\s+not|don['’]?t)\s+remember\b/iu;

/** Whether the person asks not to keep what this message says. */
export const refusesToKeep = (message: string) =>
  refusal.test(message) || declinesStatementRetention(message);

const words = (text: string) =>
  text
    .normalize('NFC')
    .split(/[^\p{L}\p{N}%.]+/u)
    .map(word => word.replace(/^\.+|\.+$/gu, ''))
    .filter(Boolean);
const numbers = (text: string): readonly string[] =>
  text.match(/\d+(?:[.:/-]\d+)*/gu) ?? [];
const stem = (word: string) => {
  const bare = word.length > 1 ? word.replace(particles, '') || word : word;
  return [...bare].slice(0, 2).join('').toLowerCase();
};
/** The words that carry a fact, each cut to its first two letters. */
export const content = (text: string) =>
  words(text)
    .filter(word => !fillers.test(word) && !fillers.test(stem(word)))
    .filter(word => !/^\d/u.test(word))
    .map(stem);
export const compact = (text: string) =>
  text.normalize('NFC').replace(/\s+/gu, '').toLowerCase();

/** The complete sentences of a message that hold these words. */
export function sentencesAround(message: string, from: string): string {
  const start = message.indexOf(from);
  if (start < 0) return '';
  const end = start + from.length;
  let offset = 0;
  return message
    .split(/(?<=[.!?。？\n])(?!\d)/u)
    .filter(part => {
      const begins = offset;
      offset += part.length;
      return begins < end && offset > start;
    })
    .join('')
    .trim();
}

/** Whether these words of the person may be kept at all. */
export function mayKeep(sentence: string): boolean {
  return (
    sentence.length >= 2 &&
    sentence.length <= maxLength &&
    !isHistoryPointer(sentence) &&
    !guess.test(sentence) &&
    !identifier.test(sentence) &&
    !refusesToKeep(sentence) &&
    isEligibleConversationMemorySource(sentence)
  );
}

/** Drops the request itself, so "… 기억해 줘" is not part of what is kept. */
export function withoutSaveRequest(sentence: string): string {
  return sentence
    .replace(
      /[\s,]*(?:(?:이\s*내용|이거|이걸|꼭|좀)(?:을|를)?\s*)*(?:(?:기억|저장|기록)해\s*(?:줘|주세요|둬|놔)?)\s*[.!。]*$/u,
      '',
    )
    .replace(
      /^(?:(?:기억|저장|기록)해\s*(?:줘|주세요)?|(?:please\s+)?remember(?:\s+that)?)\s*[:：]?\s*/iu,
      '',
    )
    .trim();
}

/** Whether a rewritten sentence says what the person said and nothing more.
 * This compares words. It does not understand the language, so a sentence that
 * cannot be compared is not used and the person's own words are kept instead. */
export function keepsMeaning(
  text: string,
  from: string,
  known: string,
): boolean {
  const source = compact(known);
  return (
    numbers(text).every(value => numbers(known).includes(value)) &&
    numbers(from).every(value => numbers(text).includes(value)) &&
    content(text).every(value => source.includes(value)) &&
    kept.every(word =>
      word.test(from) ? word.test(text) : !word.test(text) || word.test(known),
    )
  );
}

/** The text to keep for one change, or undefined when nothing may be kept.
 * `previous` is the text of the item that is changed. */
export function textToKeep(
  change: ProposedConversationChange,
  message: string,
  previous = '',
): string | undefined {
  const from = change.from?.trim() ?? '';
  const sentence = sentencesAround(message, from);
  if (!sentence || refusesToKeep(message) || !mayKeep(sentence))
    return undefined;
  const written = change.text?.trim() ?? '';
  if (
    written &&
    mayKeep(written) &&
    keepsMeaning(written, from, `${message}\n${previous}`)
  )
    return written;
  const own = withoutSaveRequest(sentence);
  if (!mayKeep(own)) return undefined;
  // "그 약은 안 먹어" alone would lose which medicine the memory was about.
  if (
    previous &&
    !content(own).some(value => compact(previous).includes(value))
  )
    return undefined;
  return own;
}

/** Two sentences with the same key say the same thing. */
export function factKey(text: string): string {
  const facts = [...new Set(content(text))].sort();
  return facts.length
    ? JSON.stringify([
        facts,
        [...new Set(numbers(text))].sort(),
        kept.map(word => word.test(text)),
      ])
    : statementWords(text);
}

/** The one item that a change is about, or 'several' when more than one fits:
 * the app never picks between them. */
export function matchTarget<
  Item extends { id: string; text: string; alsoCalled?: readonly string[] },
>(
  items: readonly Item[],
  target: ConversationChangeTarget | undefined,
): Item | 'several' | undefined {
  if (!target) return undefined;
  const only = (found: readonly Item[]) =>
    found.length > 1 ? 'several' : found[0];
  if (target.evidence) {
    const { ids, content: seen } = target.evidence;
    return (
      only(items.filter(item => ids.includes(item.id))) ??
      only(items.filter(item => compact(seen).includes(compact(item.text))))
    );
  }
  const wanted = compact(target.words);
  if ([...wanted].length < 2) return undefined;
  const exact = items.filter(item => compact(item.text) === wanted);
  if (exact.length) return only(exact);
  const stems = content(target.words);
  const dates = (target.words.match(/\d+\s*[월일]/gu) ?? []).map(
    date => new RegExp(`(?<!\\d)${compact(date)}`, 'u'),
  );
  return only(
    items.filter(item => {
      const text = compact([item.text, ...(item.alsoCalled ?? [])].join(' '));
      return (
        text.includes(wanted) ||
        (stems.length > 0 &&
          stems.every(value => text.includes(value)) &&
          dates.every(date => date.test(text)))
      );
    }),
  );
}
