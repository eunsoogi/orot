// Compares the words of sentences. It knows the endings that carry no meaning
// (particles, politeness), never what a word means: whatever it cannot take
// apart counts as a different word.

const syllable = (letter = '') => {
  const code = letter.charCodeAt(0) - 0xac00;
  return code >= 0 && code < 11_172
    ? {
        vowel: Math.floor((code % 588) / 28),
        end: code % 28,
        with: (vowel: number, end: number) =>
          String.fromCharCode(
            0xac00 + Math.floor(code / 588) * 588 + vowel * 28 + end,
          ),
      }
    : undefined;
};
/** Whether this can stand before an ending that wants a final consonant
 * ("closed") or a vowel ("open"). A number or a Latin word can be read as both. */
const closed = (word: string) => syllable(word.at(-1))?.end !== 0;
const open = (word: string) => {
  const last = syllable(word.at(-1));
  return !last || last.end === 0;
};
const rieul = (word: string) => syllable(word.at(-1))?.end === 8;
const any = () => true;

type Ending = readonly [ending: string, fits: (word: string) => boolean];
const particles: readonly Ending[] = [
  ...['이라고', '이라는', '이라', '이랑', '이나'].map((e): Ending => [
    e,
    closed,
  ]),
  ...['라고', '라는', '랑', '와', '나'].map((e): Ending => [e, open]),
  ...'에서 에게 한테 께서 부터 까지 마다 처럼 보다 하고 에 의 도 만 들 께'
    .split(' ')
    .map((e): Ending => [e, any]),
  ['으로', word => closed(word) && !rieul(word)],
  ['로', word => open(word) || rieul(word)],
  ['은', closed],
  ['는', word => open(word) || /[에서도지터만]$/u.test(word)],
  ['이', closed],
  ['가', open],
  ['을', closed],
  ['를', open],
  ['과', closed],
];
const cut = (word: string, [ending, fits]: Ending) => {
  const base = word.slice(0, -ending.length);
  return base && word.endsWith(ending) && fits(base) ? base : undefined;
};

/** The case of a word, when only its particle shows it. */
const cases: Readonly<Record<string, 'subject' | 'topic' | 'object'>> = {
  이: 'subject',
  가: 'subject',
  은: 'topic',
  는: 'topic',
  을: 'object',
  를: 'object',
};
export function wordCase(word: string) {
  const ending = particles.find(
    entry => entry[0] in cases && cut(word, entry) !== undefined,
  );
  return ending
    ? { base: cut(word, ending)!, case: cases[ending[0]] }
    : { base: word, case: undefined };
}

const caseEndings = {
  subject: ['이', '가'],
  topic: ['은', '는'],
  object: ['을', '를'],
} as const;
export type WordCase = keyof typeof caseEndings;
/** This word with the particle of another one. */
export const inCase = (word: string, name: WordCase | undefined) =>
  name
    ? word + caseEndings[name][syllable(word.at(-1))?.end === 0 ? 1 : 0]
    : word;

const units =
  'mg|mcg|µg|㎍|㎎|kg|g|ml|dl|l|cm|mm|km|m|iu|%|번|회|시간|시|분|일|월|년|정|알|개|잔|병|살|세|주|주일|개월|끼|봉|포';
const unitGap = new RegExp(`(\\d)\\s+(?=(?:${units})(?![a-z]))`, 'giu');

/** The words of a text, without punctuation. Signs inside a number stay. */
export const wordsOf = (text: string): readonly string[] =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(unitGap, '$1')
    .replace(/(?<!\d),|,(?!\d)|[()[\]{}"“”'‘’「」『』·:;](?!\d)/gu, ' ')
    .split(/\s+/u)
    .map(word =>
      word.replace(/^[^\p{L}\p{N}+\-−±~<>≤≥]+|[^\p{L}\p{N}%℃°+]+$/gu, ''),
    )
    .filter(Boolean);
/** Word groups split on list separators (keeping thousands commas in numbers). */
export const wordGroupsOf = (text: string): readonly (readonly string[])[] =>
  text
    .normalize('NFC')
    .split(/(?<!\d)[,，、;]|[,，、;](?!\d)/u)
    .map(wordsOf)
    .filter(group => group.length > 0);
export const compact = (text: string) =>
  text.normalize('NFC').replace(/\s+/gu, '').toLowerCase();

/** A verb or "is" at the end of a sentence without its politeness: "있어요",
 * "있습니다" and "있다" are one. Its tense and any doubt stay in it. */
export function plainEnding(word: string): string {
  const is = /^(아니)(?:예요|에요|야|다)$|^아닙니다$/u.test(word)
    ? '아니'
    : (['이에요', '이야'] as const)
        .map(ending => cut(word, [ending, closed]))
        .concat((['예요', '야'] as const).map(e => cut(word, [e, open])))
        .concat((['입니다', '이다'] as const).map(e => cut(word, [e, any])))
        .find(Boolean);
  if (is) return `${is}+이`;
  const plain = word.replace(/(?:네|거든)?요$/u, '') || word;
  const does = /^(.*)(?:해|합니다|한다|하다|함|하)$/u.exec(plain);
  if (does) return `${does[1]}하`;
  for (const ending of ['습니다', '는다', '다', '음', '어', '아']) {
    const stem = cut(plain, [ending, closed]);
    if (stem && syllable(stem.at(-1))) return stem;
  }
  const polite = /^(.+)니다$/u.exec(plain)?.[1];
  const last = syllable((polite ?? plain).at(-1));
  const start = (polite ?? plain).slice(0, -1);
  if (polite && last?.end === 17) return start + last.with(last.vowel, 0);
  // "마셔", "와", "줘", "돼" are "마시", "오", "주", "되" with their ending.
  const whole = { 6: 20, 9: 8, 14: 13, 10: 11 }[last?.vowel ?? -1];
  return last?.end === 0 && whole !== undefined
    ? start + last.with(whole, 0)
    : plain;
}

const does =
  /^(.+?)(?:하|해|해요|합니다|한다|하다|함|하는|한|하던|할|하고|했어?|했어요|했습니다|했던|한다는|한다고)$/u;
const verbEnding =
  /^(.+?)(?:었|았)?(?:어|아|어요|아요|은|는|을|던|고|다|음|습니다|는다|는다는|는다고|다는|다고)$/u;

/** Everything that this word can be without its endings. */
function bases(word: string): ReadonlySet<string> {
  const found = new Set([word]);
  for (const entry of particles) {
    const base = cut(word, entry);
    if (!base) continue;
    found.add(base);
    // "에는", "까지도", "들이" are two particles.
    for (const inner of particles) {
      const again = cut(base, inner);
      if (again && [...inner[0]].length + [...entry[0]].length > 2)
        found.add(again);
    }
  }
  const ending = plainEnding(word);
  found.add(ending.replace(/\+이$/u, ''));
  const noun = does.exec(word)?.[1];
  if (noun) found.add(noun);
  const stem = verbEnding.exec(word)?.[1];
  if (stem && closed(stem) && syllable(stem.at(-1))) found.add(stem);
  return found;
}
/** Whether both are the same whole word. "대장염" and "대장암" never are. */
export function sameWord(one: string, other: string): boolean {
  if (one === other) return true;
  const known = bases(one);
  return [...bases(other)].some(base => known.has(base));
}

/** The positions of the `wanted` words that `said` holds. People and speech
 * recognition space compounds as they like, so neighbours count as one word. */
export function wordsSaid(
  said: readonly string[],
  wanted: readonly string[],
): ReadonlySet<number> {
  const runs = (words: readonly string[]) =>
    words.flatMap((_, at) =>
      [1, 2, 3]
        .filter(size => at + size <= words.length)
        .map(size => ({ at, size, word: words.slice(at, at + size).join('') })),
    );
  const spoken = runs(said);
  const found = new Set<number>();
  for (const { at, size, word } of runs(wanted))
    if (
      spoken.some(
        run => (size === 1 || run.size === 1) && sameWord(run.word, word),
      )
    )
      for (let index = at; index < at + size; index++) found.add(index);
  return found;
}
