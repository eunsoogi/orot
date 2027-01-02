import { explicitlyAsksToEdit } from './conversationChangeRequest';
import {
  mayKeep,
  sentencesOf,
  withoutOpening,
  withoutSaveRequest,
} from './statementMeaning';
import { isKindName, namesIn, namesSomething } from './statementNames';
import {
  inCase,
  plainEnding,
  wordCase,
  wordsOf,
  type WordCase,
} from './statementWords';

const pointers: Readonly<Record<string, WordCase | undefined>> = {
  그건: 'topic',
  이건: 'topic',
  그걸: 'object',
  이걸: 'object',
  그게: 'subject',
  이게: 'subject',
  그거: undefined,
  이거: undefined,
  그것: undefined,
  이것: undefined,
};

const references = (words: readonly string[]) =>
  words.flatMap((word, at) => {
    const next = words[at + 1];
    const particle = wordCase(word);
    if (/^(?:그|이)$/u.test(word) && next && isKindName(next))
      return [{ at, size: 2, name: wordCase(next).case }];
    return Object.hasOwn(pointers, particle.base)
      ? [{ at, size: 1, name: pointers[particle.base] ?? particle.case }]
      : [];
  });

export const hasStatementReference = (text: string) =>
  references(wordsOf(text)).length > 0;

/** A single statement that cannot stand alone until its reference is filled. */
export function pointingStatement(message: string) {
  const text = withoutSaveRequest(message);
  return !explicitlyAsksToEdit(message) &&
    sentencesOf(text).filter(part => part.trim()).length === 1 &&
    mayKeep(text, true) &&
    hasStatementReference(text)
    ? text
    : undefined;
}

/** The person's words with the one reference replaced by a name tied to it. */
export function fillStatementReference(said: string, thing: readonly string[]) {
  const words = withoutOpening(wordsOf(said));
  const [only, another] = references(words);
  const last = thing.at(-1);
  if (!only || another || !last) return undefined;
  return (
    [
      ...words.slice(0, only.at),
      ...thing.slice(0, -1),
      inCase(last, only.name),
      ...words.slice(only.at + only.size),
    ].join(' ') + (/[.!。]$/u.exec(said)?.[0] ?? '')
  );
}

/** A short noun reply can name what the preceding question asked about. */
export function clarificationName(message: string) {
  const body = message
    .trim()
    .replace(/[.!。]$/u, '')
    .trim();
  if (!/^[\p{L}\p{N}]+(?:[\s-]+[\p{L}\p{N}]+){0,3}$/u.test(body))
    return undefined;
  const nominal = /(?:이에요|예요|입니다|이요)$/u.test(body);
  const text = body.replace(/(?:이에요|예요|입니다|이요)$/u, '');
  const words = wordsOf(text);
  if (!nominal && /[어요아해다]$/u.test(text)) return undefined;
  return namesSomething(text) &&
    namesIn(words).length === words.length &&
    !hasStatementReference(text)
    ? text
    : undefined;
}

const statementPredicate = (text: string) => {
  const words = wordsOf(text);
  const last = plainEnding(words.at(-1) ?? '');
  const taking = /^(?:먹|복용하)$/u;
  if (
    taking.test(last) ||
    (last === '있' && taking.test((words.at(-2) ?? '').replace(/고$/u, '')))
  )
    return 'taking';
  return last;
};

export function sameStatementPredicate(next: string, earlier: string) {
  const before = statementPredicate(earlier);
  const after = statementPredicate(next);
  return (
    before === after || (before === 'taking' && /^(?:끊었|끊)$/u.test(after))
  );
}
