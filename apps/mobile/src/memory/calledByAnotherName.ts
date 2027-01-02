import { peopleIn, speaksOfOneself } from './statementPeople';
import {
  isKindName,
  namesIn,
  phrasesOf,
  type NamedItem,
} from './statementNames';
import {
  inCase,
  plainEnding,
  sameWord,
  wordCase,
  wordGroupsOf,
  wordsOf,
} from './statementWords';

const bare = (word: string) => wordCase(word).base;
const joined = (words: readonly string[]) => words.map(bare).join('');
const holds = (one: string, other: string) => {
  const [short, long] = one.length < other.length ? [one, other] : [other, one];
  return [...short].length >= 2 && long.includes(short);
};

/** The names of a request, each with the words that stand together for it. */
function namesOfRequest(sentence: string) {
  const found: string[][] = [];
  for (const words of wordGroupsOf(sentence)) {
    const naming = new Set(namesIn(words).filter(word => !isKindName(word)));
    let open = false;
    for (const word of words) {
      if (open && bare(word) === '약') {
        found.at(-1)!.push(word);
        open = false;
        continue;
      }
      if (!naming.has(word)) {
        open = false;
        continue;
      }
      if (open) found.at(-1)!.push(word);
      else found.push([word]);
      open = wordCase(word).case === undefined;
    }
  }
  return found;
}

/** The names that an item has: "땅콩 알레르기" of "땅콩 알레르기가 있어요". */
function namesOfItem({ text, names }: NamedItem, whole = false) {
  if (names) return names.map(wordsOf);
  const words = wordsOf(text).map(word => {
    if (!whole) return word;
    const nominal = plainEnding(word);
    // A bare name followed by a nominal predicate is one complete name.
    return nominal.endsWith('+이') ? nominal.slice(0, -2) : word;
  });
  const naming = new Set(namesIn(words));
  return phrasesOf(words)
    .map(({ at, size }) =>
      words.slice(at, at + size).filter(word => naming.has(word)),
    )
    .filter(phrase => phrase.some(word => !isKindName(word)));
}

function respectsDetails(sentence: string, item: NamedItem) {
  const people = peopleIn(sentence);
  const theirs = peopleIn(item.text);
  const own = wordsOf([item.text, ...(item.alsoCalled ?? [])].join(' '));
  return (
    [...people].every(person => theirs.has(person)) &&
    !(theirs.size && !people.size && speaksOfOneself(sentence)) &&
    wordsOf(sentence)
      .filter(word =>
        /^[\d.,]+(?:[a-zµ㎎㎍]|[년월일시분](?:\p{L}{0,2})?$)/u.test(word),
      )
      .every(dose => own.some(word => sameWord(word, dose)))
  );
}

/** A complete name wins over the same words inside a longer name. */
export function sameRequestedName(sentence: string, item: NamedItem) {
  const asked = namesOfRequest(sentence);
  const names = namesOfItem(item, true);
  return (
    asked.length > 0 &&
    respectsDetails(sentence, item) &&
    asked.every(phrase => names.some(name => joined(name) === joined(phrase)))
  );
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
  const found = items.flatMap(item => {
    if (!respectsDetails(sentence, item)) return [];
    const own = [...namesOfItem(item, true), ...namesOfItem(item)];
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
