import { peopleIn, speaksOfOneself } from './statementPeople';
import {
  isKindName,
  namesIn,
  phrasesOf,
  type NamedItem,
} from './statementNames';
import { inCase, sameWord, wordCase, wordsOf } from './statementWords';

const bare = (word: string) => wordCase(word).base;
const joined = (words: readonly string[]) => words.map(bare).join('');
const holds = (one: string, other: string) => {
  const [short, long] = one.length < other.length ? [one, other] : [other, one];
  return [...short].length >= 2 && long.includes(short);
};

/** The names of a request, each with the words that stand together for it. */
function namesOfRequest(sentence: string) {
  const words = wordsOf(sentence);
  const naming = new Set(namesIn(words).filter(word => !isKindName(word)));
  const found: string[][] = [];
  let open = false;
  for (const word of words) {
    if (!naming.has(word)) {
      open = false;
      continue;
    }
    if (open) found.at(-1)!.push(word);
    else found.push([word]);
    open = wordCase(word).case === undefined;
  }
  return found;
}

/** The names that an item has: "땅콩 알레르기" of "땅콩 알레르기가 있어요". */
function namesOfItem({ text }: NamedItem) {
  const words = wordsOf(text);
  const naming = new Set(namesIn(words).filter(word => !isKindName(word)));
  return phrasesOf(words)
    .map(({ at, size }) =>
      words.slice(at, at + size).filter(word => naming.has(word)),
    )
    .filter(phrase => phrase.length);
}

/** The one item that a request means by another name, when no item has the name
 * that it uses: one of the two names holds the other whole, as "당뇨병" holds
 * "당뇨" and "대장염" does not hold "대장암". Several such items settle nothing.
 * `inItsWords` puts the name of the item in the place of the other one, so every
 * check of the request reads it as if the person had said that name. */
export function calledByAnotherName<Item extends NamedItem>(
  sentence: string,
  items: readonly Item[],
):
  | { readonly item: Item; readonly inItsWords: (text: string) => string }
  | undefined {
  const asked = namesOfRequest(sentence);
  if (!asked.length) return undefined;
  const people = peopleIn(sentence);
  const doses = wordsOf(sentence).filter(word =>
    /^[\d.,]+[a-zµ㎎㎍]/u.test(word),
  );
  const found = items.flatMap(item => {
    const theirs = peopleIn(item.text);
    if (
      [...people].some(person => !theirs.has(person)) ||
      (theirs.size > 0 && !people.size && speaksOfOneself(sentence)) ||
      doses.some(dose => !wordsOf(item.text).some(word => sameWord(word, dose)))
    )
      return [];
    const own = namesOfItem(item);
    const pairs = asked.map(said => ({
      said,
      name: own.find(name => holds(joined(name), joined(said))),
    }));
    return pairs.every(({ name }) => name) ? [{ item, pairs }] : [];
  });
  const [only, another] = found;
  if (!only || another) return undefined;
  return {
    item: only.item,
    inItsWords: text =>
      only.pairs.reduce((result, { said, name }) => {
        const last = wordCase(said.at(-1)!);
        const place = new RegExp(
          said
            .map(word => word.replace(/[^\p{L}\p{N}]/gu, '\\$&'))
            .join('[^\\p{L}\\p{N}]*'),
          'iu',
        );
        const next = [
          ...name!.slice(0, -1),
          inCase(bare(name!.at(-1)!), last.case),
        ];
        return result.replace(place, () => next.join(' '));
      }, text),
  };
}
