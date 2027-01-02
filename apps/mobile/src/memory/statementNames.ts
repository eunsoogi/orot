import { peopleIn, speaksOfOneself } from './statementPeople';
import {
  sameWord,
  wordCase,
  wordGroupsOf,
  wordsOf,
  wordsSaid,
} from './statementWords';

// Words that never tell which item is meant.
const filler =
  /^(?:저|저는|나|나는|난|전|제|제가|내|내가|본인|사용자|i|i['’]m|am|my|me|have|the|a|an|is|and|take|user|please|about|of|from|to|for|that|this|it|(?:있|먹|앓|맞|받)(?:었|았)?(?:어|아|어요|아요|습니다|다|음|는|은|던|을|고|는데|잖아|잖아요|네요|거든요|지만|는다|는다는|는다고)|(?:복용|선호|원)?(?:하|해|해요|합니다|한다|하다|함|하는|한|하던|할|하고|했|했어|했어요|했습니다|했던|한다는|한다고|하는데))$/u;
const general =
  /^(?:기억|기록|얘기|이야기|내용|메모|정보|데이터|거|것|건|걸|게|그|이|그거|이거|저거|그것|이것|저것|그건|이건|그걸|이걸|그게|이게|방금|아까|마지막|이제|지금|좀|다|전부|모두|모든|싹|나머지|꼭|그냥|제발|다시|안|못|더|더이상|이상|수|줘|주고|그리고|줘요|주세요|줄래|줄래요|주실래요|필요|때문에|대한|관한|관련|아니|아니라|말고|대신|말한|말했던|저장한|저장된|보관한|보관된|남긴|남겨|대로|거니까|돼|돼요|틀렸|틀렸어|틀렸어요|틀린|잘못|잘못된|조금|많이|자주|가끔|거의|아주|너무|정말|계속|잘못됐어|맞지|memory|record|last|those|these|can|could|you|no|not|longer|anymore)$/u;
// "그 약", "병원 예약": a kind of thing, and no name of one.
const kindName =
  /^(?:약|병|질환|증상|음식|병원|진료|예약|일정|식사|시간|용량|습관|취향|사실|이름|날짜|제목|부분|appointment|meal|medicine)$/u;
const time =
  /마다$|요일$|^(?:매일|매주|매달|매년|아침|점심|저녁|밤|새벽|오전|오후|오늘|내일|어제|모레|그저께|작년|올해|내년|재작년|지난|지난주|이번|다음|주|주말|평일|하루|요즘|최근|봄|여름|가을|겨울|today|tomorrow|yesterday)$/u;
const request =
  /^(?:잊어|잊자|잊고|지워|지우|삭제|없애|제거|빼|취소|고쳐|고치|수정|정정|바꿔|바꾸|바로잡|업데이트|변경|옮겨|옮기|미뤄|미루|당겨|당기|늦춰|늦추|연기|추가)|끊|그만|중단|않|없|나았|완치|끝났|^(?:forget|delete|remove|erase|drop|cancel|stopped|quit|correct|fix|update|change)$/u;
const verb =
  /(?:[어아해여와워려져셔예에나가네이]요|니다|었어|았어|했어|는다|한다|다는|다고|라는|라고|는데|지만|니까|아서|어서|해서|면서|으면|려고|었던|았던|했던|하는|하던|이다)$/u;

const either = (word: string, words: RegExp) =>
  words.test(word) || words.test(wordCase(word).base);
const isTime = (word: string) =>
  either(word, time) || time.test(word.replace(/(?:에는|에|부터|까지)$/u, ''));
// "2형 당뇨" and "3기" are parts of a name, not amounts of something.
const isAmount = (word: string) =>
  (/^[+\-−±~<>≤≥]?\d/u.test(word) && !/^\d+(?:형|기|급|도|단계)/u.test(word)) ||
  /^(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|번|잔|알|정|개|병)$/u.test(word);
export const isGeneral = (word: string) =>
  either(word, filler) ||
  either(word, general) ||
  /^(?:그|이|저)(?:거|것|건|걸|게)(?:은|는|이|가|을|를|도|만|로)?$/u.test(
    word,
  ) ||
  /^(?:기억|기록|얘기|이야기|내용|메모|정보)\S{0,2}$/u.test(word);
export const isKindName = (word: string) => either(word, kindName);
export const isVerb = (word: string) => verb.test(word);

/** The words of a text that can tell which item is meant. */
export const namingWords = (text: string) =>
  wordsOf(text).filter(word => !isGeneral(word));

/** The words that name a thing in a sentence. A word that the app does not know
 * counts as a name, so it can only stop a change and never allow one. */
export const namesIn = (words: readonly string[]) =>
  words.filter(
    (word, index) =>
      !isGeneral(word) &&
      !isTime(word) &&
      !isAmount(word) &&
      !request.test(word) &&
      !isVerb(word) &&
      !(
        index > 0 &&
        index === words.length - 1 &&
        /[어아해다요]$/u.test(word)
      ) &&
      !peopleIn(word).size,
  );

/** What a check compares with a message: the words of the item, and other words
 * that a person uses for it, such as "내일" for its day. */
export type NamedItem = {
  readonly text: string;
  readonly alsoCalled?: readonly string[];
  /** Names already separated by the store, such as the dishes of a meal. */
  readonly names?: readonly string[];
};

/** The words that name an item. "운동해요" names it when nothing else does. */
function namesOf({ text }: NamedItem) {
  const words = wordsOf(text);
  const found = namesIn(words);
  return found.length ? found : namingWords(text).filter(word => !isTime(word));
}
const dates = /^\d+(?:년|월|일)$/u;

/** The words of a sentence that name something this item does not have. */
export const otherNames = (words: readonly string[], item: NamedItem) => {
  const asked = namesIn(words).filter(word => !isKindName(word));
  const known = wordsSaid(
    [...wordsOf(item.text), ...wordsOf((item.alsoCalled ?? []).join(' '))],
    asked,
  );
  return asked.filter((_, index) => !known.has(index));
};

/** Whether a word that the item does not have stands right beside its name in
 * the same list segment: "임신성 당뇨" and "당뇨 전단계" are other things than
 * "당뇨", while "당뇨, 천식" lists two separate items. */
function hasLongerName(
  groups: readonly (readonly string[])[],
  own: readonly string[],
  others: readonly string[],
) {
  const bare = (word: string) =>
    !wordCase(word).case &&
    !/(?:에서|까지|부터|처럼|[도에의로와과랑만])$/u.test(word);
  const named = (word: string | undefined) =>
    word !== undefined && own.some(known => sameWord(known, word));
  return groups.some(words =>
    words.some((word, at) => {
      const before = words[at - 1];
      return (
        others.includes(word) &&
        ((bare(word) && named(words[at + 1])) ||
          (named(before) && bare(before!)))
      );
    }),
  );
}

/** Whether a sentence names this item, and by which of its words. `other`: it
 * names something else, such as another illness or the same one of a relative. */
export function namedBy(
  sentence: string,
  item: NamedItem,
  /** The person asks for something and does not state a fact. */
  asks: boolean,
): ReadonlySet<number> | 'other' | undefined {
  const words = wordsOf(sentence);
  const own = namesOf(item);
  const called = wordsOf((item.alsoCalled ?? []).join(' '));
  const said = namingWords(sentence);
  const found = wordsSaid(
    [...own, ...wordsOf(item.text).filter(word => dates.test(word)), ...called],
    said,
  );
  const spoken = wordsSaid(words, own);
  const left = own.some(
    (word, index) => !spoken.has(index) && !isKindName(word),
  );
  const people = peopleIn(sentence);
  const theirs = peopleIn(item.text);
  const sameDose = (word: string) =>
    wordsOf(item.text).some(known => sameWord(known, word));
  const others = otherNames(words, item);
  if (
    [...people].some(person => !theirs.has(person)) ||
    (theirs.size > 0 && !people.size && (speaksOfOneself(sentence) || !asks)) ||
    (asks &&
      said.some(word => /^[\d.,]+[a-zµ㎎㎍]/u.test(word) && !sameDose(word))) ||
    (others.length > 0 &&
      (!found.size ||
        left ||
        hasLongerName(wordGroupsOf(sentence), own, others)))
  )
    return found.size || others.length ? 'other' : undefined;
  return found.size ? found : undefined;
}

/** Whether a text names anything at all. "그 약 기억 지워 줘" does not. */
export const namesSomething = (text: string) =>
  namesIn(wordsOf(text)).some(word => !isKindName(word)) ||
  peopleIn(text).size > 0;

/** The things that a stored sentence is about, each with all its words:
 * "땅콩 알레르기가 있어요" has one of two words. */
export function phrasesOf(words: readonly string[]): readonly {
  readonly at: number;
  readonly size: number;
}[] {
  const found: { at: number; size: number }[] = [];
  let at = -1;
  const finish = (end: number) => {
    if (at >= 0) found.push({ at, size: end - at });
    at = -1;
  };
  words.forEach((word, index) => {
    const part =
      !isTime(word) &&
      !isAmount(word) &&
      !isVerb(word) &&
      !isGeneral(word) &&
      !/^(?:잘|번)$/u.test(word);
    if (!part) {
      finish(index);
      return;
    }
    if (at < 0) at = index;
    const next = words[index + 1];
    if (wordCase(word).case || (next && isAmount(next))) finish(index + 1);
  });
  finish(words.length);
  return found;
}
