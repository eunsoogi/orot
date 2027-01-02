import type { ProposedChangeFields } from '../conversationTools/changeDeclaration';
import {
  asksForSomethingStored,
  asksToFix,
  rejectsStoredFact,
  type FixedKind,
} from './conversationChangeRequest';
import { correctedText, namesPart, resolvedText } from './correctedStatement';
import {
  mayKeep,
  refusesToKeep,
  saysTheSame,
  sentencesAround,
  sentencesOf,
  withoutSaveRequest,
} from './statementMeaning';
import {
  isAboutSomebodyElse,
  leadingSubject,
  speaksOfOneself,
  startsWithPerson,
} from './statementPeople';
import { compact, wordsOf, wordsSaid } from './statementWords';
import { namingWords } from './statementNames';
import { hasStatementReference } from './statementReference';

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

/** The text to keep for one change, or undefined when nothing may be kept.
 * `previous` is the text of the item that is changed.
 *
 * The sentence of a model is used only when it is the person's own sentence
 * apart from openings, case particles and politeness. The app looks at the whole
 * sentence and not at the part that the model points to, so a lost "not", dose,
 * date or person is always seen. Otherwise the person's own words are kept. */
export function textToKeep(
  change: ProposedConversationChange,
  message: string,
  previous = '',
  /** The person asks to keep it, so it may also be about a friend. */
  asked = false,
  verifiedFact?: string,
): string | undefined {
  if (refusesToKeep(message)) return undefined;
  const from = change.from?.trim() ?? '';
  const written = change.text?.trim() ?? '';
  const usable = Boolean(written) && mayKeep(written);
  let own: string | undefined;
  for (const sentence of sentencesAround(message, from)) {
    const rejected = previous && sentencesOf(sentence).find(rejectsStoredFact);
    if (rejected) {
      const after = message
        .slice(
          message.indexOf(sentence) +
            sentence.indexOf(rejected) +
            rejected.length,
        )
        .trim();
      const replacement = withoutSaveRequest(sentencesOf(after)[0] ?? '');
      if (
        mayKeep(replacement, asked) &&
        !asksForSomethingStored(replacement) &&
        (asked || !isAboutSomebodyElse(sentencesOf(replacement)))
      )
        return usable && saysTheSame(written, replacement)
          ? written
          : replacement;
      continue;
    }
    // "… 고쳐 줘" is a request. What it asks for is not a statement.
    if (asksToFix(sentence)) {
      if (
        usable &&
        previous &&
        mayKeep(sentence.replace(/[?？]\s*$/u, '')) &&
        correctedText(written, sentence, previous)
      )
        return written;
      continue;
    }
    const said = withoutSaveRequest(sentence);
    if (
      !mayKeep(said, asked) ||
      asksForSomethingStored(said) ||
      rejectsStoredFact(said) ||
      (!asked && isAboutSomebodyElse(sentencesOf(said)))
    )
      continue;
    if (hasStatementReference(said)) {
      // "그 약은 안 먹어" alone would lose which medicine the memory was about.
      const resolved = previous ? resolvedText(said, previous) : undefined;
      if (resolved && mayKeep(resolved, asked)) return resolved;
      continue;
    }
    if (previous && !namesPart(said, previous)) continue;
    if (!previous && verifiedFact) return verifiedFact;
    const parts = sentencesOf(said)
      .map(part => part.trim())
      .filter(Boolean);
    const last = parts.at(-1)!;
    const subject =
      parts.length === 2 &&
      !speaksOfOneself(last) &&
      !startsWithPerson(last) &&
      leadingSubject(parts[0]!);
    if (
      usable &&
      (saysTheSame(written, said) ||
        (subject && saysTheSame(written, `${subject} ${last}`)))
    )
      return written;
    own ??= said;
  }
  return own;
}

const dateWords = (text: string) =>
  text
    .replace(
      /(\d{4})-(\d{2})-(\d{2})/gu,
      (_, year, month, day) => `${year}년 ${Number(month)}월 ${Number(day)}일`,
    )
    .replace(/(\d{1,2}):\d{2}/gu, (_, hour) => `${Number(hour)}시`);

/** Whether a text holds this one as complete lines or sentences. */
function quotes(text: string, sentence: string) {
  const at = text.indexOf(sentence);
  if (at < 0) return false;
  const before = text.slice(0, at).replace(/[ \t]+$/u, '');
  const after = text.slice(at + sentence.length);
  return (
    (!before || /[\n.!?。"]$/u.test(before)) &&
    (!after || /[.!?。]$/u.test(sentence) || /^[\n.!?。"]/u.test(after))
  );
}

/** The items that a change can be about. Names are compared as whole words. */
export function matchTargets<
  Item extends {
    id: string;
    text: string;
    alsoCalled?: readonly string[];
    sources?: readonly string[];
  },
>(
  items: readonly Item[],
  target: ConversationChangeTarget | undefined,
): readonly Item[] {
  if (!target) return [];
  if (target.evidence) {
    const { ids, content } = target.evidence;
    const found = items.filter(item =>
      [item.id, ...(item.sources ?? [])].some(id => ids.includes(id)),
    );
    return found.length
      ? found
      : items.filter(item => item.text && quotes(content, item.text));
  }
  const exact = items.filter(
    item => compact(item.text) === compact(target.words),
  );
  if (target.words && exact.length) return exact;
  const wanted = namingWords(dateWords(target.words));
  if (!wanted.length) return [];
  return items.filter(item => {
    const words = wordsOf([item.text, ...(item.alsoCalled ?? [])].join(' '));
    return wordsSaid(words, wanted).size === wanted.length;
  });
}

/** Whether a change says nothing about which item it means. */
export const namesNoTarget = (target: ConversationChangeTarget | undefined) =>
  !target?.evidence && !namingWords(target?.words ?? '').length;

/** The one item that a change is about, or 'several' when more than one fits:
 * the app never picks between them. */
export function matchTarget<
  Item extends Parameters<typeof matchTargets>[0][number],
>(
  items: readonly Item[],
  target: ConversationChangeTarget | undefined,
): Item | 'several' | undefined {
  const found = matchTargets(items, target);
  return found.length > 1 ? 'several' : found[0];
}
