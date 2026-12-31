import { sameWords, withoutOpening } from './statementMeaning';
import {
  isGeneral,
  isKindName,
  isVerb,
  namedBy,
  otherNames,
  phrasesOf,
} from './statementNames';
import { sameWord, wordCase, wordsOf } from './statementWords';

type Words = readonly string[];
const sentence = (text: string): Words => withoutOpening(wordsOf(text));

/** Whether a statement names what the earlier text is about. */
export const namesPart = (said: string, previous: string) =>
  namedBy(said, { text: previous }, false) instanceof Set;

const particles = {
  subject: ['이', '가'],
  topic: ['은', '는'],
  object: ['을', '를'],
} as const;
type Case = keyof typeof particles;
/** This word with the particle of another one. */
function inCase(word: string, name: Case | undefined) {
  if (!name) return word;
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const open = code >= 0 && code < 11_172 && code % 28 === 0;
  return word + particles[name][open ? 1 : 0];
}
const withCase = (words: Words, name: Case | undefined): Words => [
  ...words.slice(0, -1),
  inCase(wordCase(words.at(-1)!).base, name),
];
const replaced = (words: Words, at: number, size: number, next: Words) => [
  ...words.slice(0, at),
  ...next,
  ...words.slice(at + size),
];

const pointers: Readonly<Record<string, Case | undefined>> = {
  그건: 'topic',
  이건: 'topic',
  그걸: 'object',
  이걸: 'object',
  그게: 'subject',
  이게: 'subject',
  그거: undefined,
  이거: undefined,
};

/** Whether the written sentence is what the person said, with "그 약" replaced
 * by the one thing that the earlier text is about. */
export function resolvedText(written: string, said: string, previous: string) {
  const words = sentence(said);
  const earlier = sentence(previous);
  const [only, another] = phrasesOf(earlier);
  if (!only || another || otherNames(words, { text: previous }).length)
    return false;
  const thing = earlier.slice(only.at, only.at + only.size);
  return words.some((word, at) => {
    const next = words[at + 1];
    const kind = /^(?:그|이)$/u.test(word) && next && isKindName(next);
    if (!kind && !(word in pointers) && !(wordCase(word).base in pointers))
      return false;
    const name = kind
      ? wordCase(next).case
      : (pointers[word] ?? wordCase(word).case);
    return sameWords(
      sentence(written),
      replaced(words, at, kind ? 2 : 1, withCase(thing, name)),
    );
  });
}

const fixes = /^(?:고쳐|고치|바꿔|바꾸|바로잡|수정|정정|변경|업데이트)/u;
/** What stands before "로 고쳐 줘" and "다고 고쳐 줘". */
function contentOf(words: Words): Words | undefined {
  let end = words.map(word => fixes.test(word)).lastIndexOf(true) - 1;
  while (end > 0 && /^(?:좀|다시|제발)$/u.test(words[end]!)) end -= 1;
  const last = end >= 0 ? words[end]! : '';
  const base =
    /^(.+다)고$/u.exec(last)?.[1] ??
    /^(.+?)(?:이라고|라고|으로|로)$/u.exec(last)?.[1];
  return base ? [...words.slice(0, end), base] : undefined;
}

/** Whether the written sentence is the earlier one with exactly the correction
 * that the person asks for: a sentence that they give, one name or amount in
 * place of another, or something new about the same thing. */
export function correctedText(
  written: string,
  asked: string,
  previous: string,
): boolean {
  const all = contentOf(sentence(asked));
  if (!all) return false;
  const wanted = sentence(written);
  const earlier = sentence(previous);
  const phrases = phrasesOf(earlier);
  return all.some((_, start) => {
    const before = all.slice(0, start);
    const next = all.slice(start);
    const edge = before.at(-1);
    // Whatever stands before has to be a reference, so no "not", person or date
    // of the new words is left out.
    if (
      edge &&
      !isGeneral(edge) &&
      !['topic', 'object'].includes(wordCase(edge).case ?? '')
    )
      return false;
    if (otherNames(before, { text: previous }).length) return false;
    const named = (words: Words) =>
      words.every(word => before.some(said => sameWord(said, word)));
    const meant = (at: number, size: number) =>
      phrases.length === 1 || named(earlier.slice(at, at + size));
    if (isVerb(next.at(-1)!) || /[어아해다]$/u.test(next.at(-1)!))
      return (
        sameWords(wanted, next) ||
        phrases.some(
          ({ at, size }) =>
            meant(at, size) &&
            wanted.some(
              (__, place) =>
                sameWords(
                  wanted.slice(place, place + size),
                  earlier.slice(at, at + size),
                ) && sameWords(replaced(wanted, place, size, []), next),
            ),
        )
      );
    const swaps = (at: number, size: number) =>
      sameWords(
        wanted,
        replaced(
          earlier,
          at,
          size,
          withCase(next, wordCase(earlier[at + size - 1]!).case),
        ),
      );
    const unit = (word: string) =>
      /^[\d.,]+(\D+)$/u.exec(wordCase(word).base)?.[1];
    return (
      phrases.some(({ at, size }) => meant(at, size) && swaps(at, size)) ||
      earlier.some(
        (word, at) =>
          (named([word]) ||
            (next.length === 1 &&
              unit(word) !== undefined &&
              unit(word) === unit(next[0]!))) &&
          swaps(at, 1),
      )
    );
  });
}
