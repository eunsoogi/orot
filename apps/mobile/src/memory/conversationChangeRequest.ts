import { compact, content } from './conversationChangeText';

// A document, a web page or an earlier answer can hold text that tells a model
// to remove something. So the model only names an item: these checks look in the
// person's own message for the request and for the item it is about.

const remove =
  /잊어|잊자|지워|지우|삭제|없애|제거|빼\s*(?:줘|주|버|자)|취소|\b(?:forget|delete|remove|erase|drop|cancel)\b/iu;
const ended =
  /(?:^|\s)(?:안|못)\s|않|없|끊|그만|중단|더\s*이상|나았|완치|끝났|아니[야에라]|\b(?:not|no longer|never|anymore|stopped|quit|cured|recovered)\b|n['’]t\b/iu;
const keep =
  /(?:잊|지우|삭제하|없애|제거하|빼|취소하)지\s*(?:는|도|를)?\s*(?:마|말|않)|\b(?:do\s+not|don['’]?t|never)\s+(?:forget|delete|remove|erase|drop|cancel)\b/iu;
const question = /[?？]|(?:까요?|나요|는지|은지)\s*[.!。]*\s*$/u;
const polite =
  /줄래|주실래|주시겠|줄\s*수|\b(?:can|could|would|will)\s+you\b/iu;
const correct =
  /고쳐|고치|수정|정정|바꿔|바꾸|바로잡|업데이트|기억해|\b(?:correct|fix|update|change|remember)\b/iu;
const range = /전부|모두|모든|싹|(?:^|\s)다\s|\b(?:all|every|everything)\b/iu;
// "그거", "이 기억" or "it": the item is known from the conversation. "이 문서"
// points at something that is neither a memory nor a record.
const pointer =
  /(?:^|\s)(?:(?:그|이)\s+|(?:그|이|저)(?:거|것|건|걸|게)(?:은|는|이|가|을|를|도|만)?\s+)(?!문서|글|사진|파일|링크|기사|페이지|자료|녹음|답변|대화)|방금|아까|마지막|\b(?:that|this|it|those|these|last)\b(?!\s+(?:document|text|photo|file|link|article|page|answer))/iu;
// These say what is removed only in general, so they name no item.
const general =
  /^(?:기억|기록|얘기|이야|내용|메모|정보|이제|그거|이거|저거|그것|이것|그건|오늘|매일|memory|record|me|re|fo|de|it|th|pl|ab)$/iu;

const quoted = /["“”「『][^"“”」』]*["”」』]/gu;

/** The sentences of a message, each also without what it only quotes. */
function sentences(message: string) {
  // Hidden quotes keep their length, so both texts are cut at the same places.
  const own = message.replace(quoted, text => ' '.repeat(text.length));
  let start = 0;
  return own.split(/(?<=[.!?。？\n])(?!\d)/u).map(part => {
    const whole = message.slice(start, start + part.length);
    start += part.length;
    return { whole, own: part };
  });
}

const subjects = (text: string) =>
  content(text).filter(
    word => !general.test(word) && !remove.test(word) && !ended.test(word),
  );

const names = (sentence: string, item: string) => {
  const said = new Set(content(sentence));
  const all = compact(sentence);
  return subjects(item).some(
    word => said.has(word) || ([...word].length > 1 && all.includes(word)),
  );
};

/** Whether this message names the item, or points at one it has talked about. */
export const isAbout = (message: string, item: string) =>
  names(message, item) || pointer.test(message);

/** Whether the person asks to correct what is stored. */
export const asksToCorrect = (message: string) =>
  sentences(message).some(({ own }) => correct.test(own));

/** How this message of the person asks to remove an item, or says that it is no
 * longer true. `none`: it asks for no removal. `other`: it asks for another one.
 * `pointed`: it points at one item without naming it. */
export function removalInMessage(
  message: string,
  item: string,
): 'none' | 'other' | 'named' | 'pointed' {
  const asking = sentences(message).filter(
    ({ own }) =>
      !keep.test(own) &&
      ((remove.test(own) && (!question.test(own) || polite.test(own))) ||
        (ended.test(own) && !question.test(own))),
  );
  if (!asking.length) return 'none';
  if (
    asking.some(
      ({ whole, own }) =>
        names(whole, item) ||
        range.test(own) ||
        // "잊어줘" alone is about what the rest of the message says.
        (!subjects(whole).length && names(message, item)),
    )
  )
    return 'named';
  return asking.some(({ own }) => pointer.test(own)) ? 'pointed' : 'other';
}
