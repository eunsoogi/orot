import { calledByAnotherName, sameRequestedName } from './calledByAnotherName';
import { namedBy, namesSomething, type NamedItem } from './statementNames';

const remove =
  /잊어|잊자|지워|지우|삭제|없애|제거|빼\s*(?:줘|주|버|자)|취소|\b(?:forget|delete|remove|erase|drop|cancel)\b/iu;
const ended =
  /(?:^|\s)(?:안|못)\s|않|없|끊|그만|중단|더\s*이상|나았|완치|끝났|아니[야에라]|\b(?:not|no longer|never|anymore|stopped|quit|cured|recovered)\b|n['’]t\b/iu;
const keep =
  /(?:잊|지우|삭제하|없애|제거하|빼|취소하)지\s*(?:는|도|를)?\s*(?:마|말|않)|\b(?:do\s+not|don['’]?t|never)\s+(?:forget|delete|remove|erase|drop|cancel)\b/iu;
const question = /[?？]|(?:까요?|나요|는지|은지)\s*[.!。]*\s*$/u;
const polite =
  /줄래|주실래|주시겠|줄\s*수|\b(?:can|could|would|will)\s+you\b/iu;
export const rejectsStoredFact = (sentence: string) =>
  /(?:기억|기록|내용|정보)(?:이|가|은|는)?\s*(?:틀렸|잘못|맞지\s*않)/u.test(
    sentence,
  );
const correct =
  /고쳐|고치|수정|정정|바꿔|바꾸|바로잡|업데이트|기억해|\b(?:correct|fix|update|change|remember)\b/iu;
// A request to change something that is stored, unlike a new fact.
const fix =
  /(?:고쳐|바꿔|바로잡아|옮겨|미뤄|당겨|늦춰)\s*(?:줘|주|줄|줬|달라|놔|둬|[.!]|$)|(?:수정|정정|변경|업데이트|연기)\s*(?:좀\s*)?해\s*(?:줘|주|줄|달라|[.!]|$)|(?:^|please\s+|you\s+)(?:correct|fix|update|change|move|reschedule)\b/iu;
const range = /전부|모두|모든|싹|(?:^|\s)다\s|\b(?:all|every|everything)\b/iu;
// "그거", "이 기억" or "it": the item is known from the conversation. "이 문서"
// points at something that is neither a memory nor a record.
// A reply can acknowledge the item's name without naming another item.
const ack = /^\s*(?:(?:응|어|예|네|그래|그럼|맞아)[,，\s]+)+/u;
const withoutAcknowledgement = (text: string) => text.replace(ack, '');
const pointer =
  /(?:^|\s)(?:(?:그|이)\s+|(?:그|이|저)(?:거|것|건|걸|게)(?:은|는|이|가|을|를|도|만|로)?\s+)(?!문서|글|사진|파일|링크|기사|페이지|자료|녹음|답변|대화)|방금|아까|마지막|\b(?:that|this|it|those|these|last)\b(?!\s+(?:document|text|photo|file|link|article|page|answer))/iu;
/** "그거 지워 줘" can only mean what the conversation has shown. */
export const pointsBack = (message: string) =>
  pointer.test(message) ||
  (message !== withoutAcknowledgement(message) &&
    remove.test(withoutAcknowledgement(message)) &&
    !namesSomething(withoutAcknowledgement(message)));
const quoted = /["“”「『][^"“”」』]*["”」』]/gu;

/** The sentences of a message, each also without what it only quotes. */
function sentences(message: string) {
  // Hidden quotes keep length so both texts split identically.
  const own = message.replace(quoted, text => ' '.repeat(text.length));
  let start = 0;
  return own.split(/(?<=[.!?。？\n])(?!\d)/u).map(part => {
    const whole = message.slice(start, start + part.length);
    start += part.length;
    return { whole, own: part };
  });
}

function reference(own: string, whole: string) {
  let said = withoutAcknowledgement(whole);
  if (asksToRemove(own)) return removalReference(said).wanted;
  const { wanted, excluded } = removalReference(said);
  if (excluded && /(?:기억|기록|예약|식사)[을를]\s+\S/u.test(wanted))
    said = wanted;
  const contrast = correctionReference(said);
  if (contrast !== said || !fix.test(own.trim())) return contrast;
  const words = said.trim().split(/\s+/u);
  const end = words.findIndex(word => /[을를은는]$|에는?$/u.test(word));
  const picked =
    end < 0
      ? words.filter(word => !/(?:로|라고|다고)$/u.test(word))
      : words.slice(0, end + 1);
  return picked.join(' ');
}

/** An explicit contrast names the old fact before the replacement. */
export const correctionReference = (said: string) =>
  said.split(/\s+(?:아니라|말고)(?=[\s,，、]|$)[\s,，、]*/u, 1)[0] ?? said;

export function removalReference(said: string) {
  const re = /\s+(?:말고|빼고|제외하고|남기고|(?:그대로|남겨)\s*두고|놔두고)/u;
  const marker = new RegExp(
    `${re.source}(?=[\\s,，、]|$)[\\s,，、]*`,
    'u',
  ).exec(said);
  if (!marker) return { wanted: said };
  return {
    excluded: said.slice(0, marker.index),
    wanted: said.slice(marker.index + marker[0].length),
  };
}

/** Whether a sentence names this item: `unique` when it fits no other as well,
 * `shared` when only the conversation can tell which one is meant, `other` when
 * it names something else. */
function names<Item extends NamedItem>(
  sentence: string,
  item: Item,
  items: readonly Item[],
  asks: boolean,
): 'unique' | 'shared' | 'other' | undefined {
  const exact =
    asks && items.filter(other => sameRequestedName(sentence, other));
  if (exact && exact.length)
    return !exact.includes(item)
      ? 'other'
      : exact.length === 1
        ? 'unique'
        : 'shared';
  const mine = namedBy(sentence, item, asks);
  if (!mine || mine === 'other') return mine;
  return items.some(other => {
    if (other === item) return false;
    const theirs = namedBy(sentence, other, asks);
    return theirs instanceof Set && [...mine].every(at => theirs.has(at));
  })
    ? 'shared'
    : 'unique';
}

/** How a request settles which item it means. `pointed`: it names nothing, so
 * only the conversation can tell, and it means one item. */
export type NamedHow = 'named' | 'shared' | 'pointed';

/** How this message is about the item, if it is at all. `other`: it asks to
 * change something else. */
export function isAbout<Item extends NamedItem>(
  message: string,
  item: Item,
  items: readonly Item[],
): NamedHow | 'other' | undefined {
  const parts = sentences(message);
  const found = parts.map(({ own, whole }) =>
    names(reference(own, whole), item, items, asksToEdit(own)),
  );
  if (found.includes('unique')) return 'named';
  if (found.includes('shared')) return 'shared';
  if (
    parts.some(({ own }, at) => fix.test(own.trim()) && found[at] === 'other')
  )
    return 'other';
  return pointsBack(message) ? 'pointed' : undefined;
}

/** Whether the person asks to correct what is stored. */
export const asksToCorrect = (message: string) =>
  sentences(message).some(({ own }) => correct.test(own));

/** Whether the person asks to change what is stored, and not to add to it. */
export const asksToFix = (message: string) =>
  sentences(message).some(({ own }) => fix.test(own.trim()));

const asksToRemove = (own: string) =>
  !keep.test(own) &&
  remove.test(own) &&
  (!question.test(own) || polite.test(own));

export const asksForSomethingStored = (sentence: string) =>
  asksToFix(sentence) ||
  /(?:지워|삭제해|없애|잊어)\s*(?:줘|주|버려|[.!。]*$)/u.test(sentence);

/** Whether the person asks for a change or a removal of something stored. */
export const asksToEdit = (message: string) =>
  asksToFix(message) || sentences(message).some(({ own }) => asksToRemove(own));

/** A past-tense account of a removal can settle a fact, but is not a request. */
export const explicitlyAsksToEdit = (message: string) =>
  asksToFix(message) || hasRemovalRequest(message);

export const hasRemovalRequest = (message: string) =>
  sentences(message).some(
    ({ own }) =>
      asksToRemove(own) &&
      !/(?:했|됐|되었|졌|앴)(?:어(?:요)?|다|습니다)[.!。]*\s*$/u.test(own),
  );

export const requestClauses = (message: string) =>
  sentences(message).flatMap(({ own, whole }) =>
    asksToFix(own) || asksToRemove(own)
      ? [{ text: whole, target: reference(own, whole) }]
      : [],
  );
export const requestsIn = (message: string) =>
  requestClauses(message).map(({ target }) => target);

export type FixedKind = 'recording' | 'document' | 'health';
const fixedKinds: Readonly<Record<FixedKind, string>> = {
  recording: '녹음(?:\\s*파일)?|recordings?',
  document: '문서(?:\\s*파일)?|documents?',
  health:
    '(?:애플|apple)\\s*(?:건강|health)(?:\\s*(?:데이터|기록|data))?|건강\\s*앱(?:의|에\\s*있는)?(?:\\s*(?:데이터|기록))?',
};

/** The kind that this request itself is about, such as "그 녹음 지워 줘". A
 * message about what a recording says is not about the recording. */
export function kindInRequest(message: string): FixedKind | undefined {
  const own = sentences(message).filter(({ own: words }) => asksToEdit(words));
  return (Object.keys(fixedKinds) as FixedKind[]).find(kind =>
    own.some(({ own: words }) =>
      new RegExp(
        `(?:${fixedKinds[kind]})(?:들)?(?:을|를|은|는|도|좀|\\s)*(?:다|전부|모두|\\s)*(?:지우|지워|삭제|없애|제거|고쳐|수정|바꿔|변경)|\\b(?:delete|remove|erase|edit|change)\\s+(?:the|this|that|my)?\\s*(?:${fixedKinds[kind]})`,
        'iu',
      ).test(words),
    ),
  );
}

/** The message only asks something, also about a stored item. */
export const onlyAsks = (message: string) =>
  question.test(message) && !polite.test(message) && !asksToFix(message);

/** How this message of the person asks to remove an item, or says that it is no
 * longer true. `none`: it asks for no removal. `other`: it asks for another one. */
export function removalInMessage<Item extends NamedItem>(
  message: string,
  item: Item | undefined,
  items: readonly Item[],
): 'none' | 'other' | NamedHow {
  message = withoutAcknowledgement(message);
  const asking = sentences(message)
    .filter(
      ({ own }) =>
        asksToRemove(own) ||
        (!keep.test(own) && ended.test(own) && !question.test(own)),
    )
    .map(({ own, whole }) => ({
      own,
      ...(asksToRemove(own) ? removalReference(whole) : { wanted: whole }),
    }));
  if (!asking.length) return 'none';
  const eligible = asking.filter(
    ({ excluded }) =>
      !excluded ||
      !item ||
      !(
        namedBy(excluded, item, true) instanceof Set ||
        calledByAnotherName(excluded, [item])
      ),
  );
  const all = ({ wanted }: { wanted: string }) =>
    range.test(wanted) && !namesSomething(wanted);
  if (eligible.some(all)) return 'named';
  const found = !item
    ? []
    : eligible.map(({ own, wanted, excluded }) =>
        excluded || namesSomething(wanted) || namedBy(wanted, item, true)
          ? names(wanted, item, items, asksToRemove(own))
          : names(message, item, items, true),
      );
  if (found.includes('unique')) return 'named';
  if (found.includes('shared')) return 'shared';
  const unspecified = (wanted: string) =>
    !namesSomething(wanted) &&
    (pointer.test(wanted) || !namesSomething(message));
  return eligible.some(({ wanted }) => unspecified(wanted))
    ? 'pointed'
    : 'other';
}
