import { calledByAnotherName, sameRequestedName } from './calledByAnotherName';
import { namedBy, type NamedItem } from './statementNames';

export const keepClause =
  /(?:잊|지우|삭제하|없애|제거하|빼|취소하)지\s*(?:는|도|를)?\s*(?:마|말|않)|\b(?:do\s+not|don['’]?t|never)\s+(?:forget|delete|remove|erase|drop|cancel)\b/iu;
const keepPhrase =
  /(?:잊|지우|삭제하|없애|제거하|빼|취소하)지\s*(?:는|도|를)?\s*(?:마(?:세요|요|라)?|말(?:고|아(?:요|줘|주세요)?)?|않\S*)/gu;
const exclusionMarker =
  /(?:\s+(?:(?:잊|지우|삭제하|없애|제거하|빼|취소하)지\s*(?:는|도|를)?\s*)?말고|\s+(?:빼고|제외하고|남기고|(?:그대로|남겨)\s*두고|놔두고))/u;
export function removalReference(said: string) {
  const marker = new RegExp(
    `${exclusionMarker.source}(?=[\\s,，、]|$)[\\s,，、]*`,
    'u',
  ).exec(said);
  return marker
    ? {
        excluded: said.slice(0, marker.index),
        wanted: said.slice(marker.index + marker[0].length),
      }
    : { wanted: said };
}

const mentionsMedWord = (text: string) =>
  /(?:^|\s)(?!(?:예|요|계|절|제|협|서|공|기)약(?:[은는이가을를의도만과와랑]|$|\s))(?:[가-힣]+약|약)(?:[은는이가을를의도만과와랑]|$|\s)/u.test(
    text,
  );

/** Match an excluded item using exact medication/disease names before fallback. */
export function excludesItem<Item extends NamedItem>(
  excluded: string,
  item: Item,
  items: readonly Item[],
) {
  const cleaned = excluded.replace(keepPhrase, '').trim();
  if (!cleaned) return false;
  const exactAll = items.filter(other => sameRequestedName(cleaned, other));
  if (exactAll.length > 0) return exactAll.includes(item);
  const segments = cleaned
    .split(
      /(?:[,，、]\s*|\s+(?:및|하고)\s+|(?<=[가-힣])(?<!내|외|치|안|피부|소아|신경|정신|비뇨기|산부인|이비인후|의학)(?:과|와|이랑|랑)\s+)/u,
    )
    .map(part => part.trim())
    .filter(Boolean);
  const itemIsMed = mentionsMedWord(item.text);
  return segments.some(part => {
    const exact = items.filter(other => sameRequestedName(part, other));
    if (exact.length > 0) return exact.includes(item);
    if (mentionsMedWord(part) !== itemIsMed) return false;
    return (
      namedBy(part, item, true) instanceof Set ||
      Boolean(calledByAnotherName(part, [item]))
    );
  });
}

const koreanCommaVerb =
  /(?:(?:잊어|잊자|지워|지우|삭제해|없애|제거해|취소해)\s*(?:줘|줘요|주세요|줄래|줄래요|주실래요|버려|놔|둬|주고)?|빼\s*(?:줘|줘요|주세요|줄래|줄래요|주실래요|버려|주고)|(?:고쳐|바꿔|바로잡아|옮겨|미뤄|당겨|늦춰|수정해|정정해|변경해|업데이트해|연기해)\s*(?:줘|줘요|주세요|줄래|줄래요|주실래요|달라|놔|둬|주고)?)[,，;]\s+/gu;
// Bare "빼고", "말고", "제외하고", "남기고", "두고", "놔두고", "~지 말고" mark
// exclusions, never a separate earlier request clause.
const koreanKeepComma =
  /(?:잊|지우|삭제하|없애|제거하|빼|취소하)지\s*(?:는|도|를)?\s*(?:마(?:세요|요|라)?|말아(?:요|줘|주세요)?)[,，;]\s+/gu;
const koreanAndVerb =
  /(?:(?:잊어|지워|삭제해|없애|제거해|빼|취소해|고쳐|바꿔|바로잡아|옮겨|미뤄|당겨|늦춰|수정해|정정해|변경해|업데이트해|연기해)\s*주고|(?:잊고|지우고|삭제하고|없애고|제거하고|취소하고|고치고|바꾸고|바로잡고|옮기고|미루고|당기고|늦추고|수정하고|정정하고|변경하고|업데이트하고|연기하고))[,，;]?\s+/gu;
const englishRequestVerb =
  /\b(?:forget|delete|remove|erase|drop|cancel|correct|fix|update|change|move|reschedule)\b/iu;
const englishJoin =
  /(?:[,;]\s+|\s+and\s+)(?=(?:please\s+)?(?:forget|delete|remove|erase|drop|cancel|correct|fix|update|change|move|reschedule)\b)/giu;

/** Split comma- and connective-joined request clauses on identical offsets so
 * quoted spans stay unsplit and exclusion markers remain with their clause. */
export function splitRequestClauses(
  own: string,
  whole: string,
  hasRequest: (clause: string) => boolean,
): { own: string; whole: string }[] {
  const cuts = new Set<number>();
  for (const pattern of [koreanCommaVerb, koreanKeepComma, koreanAndVerb]) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(own); match; match = pattern.exec(own)) {
      const cut = match.index + match[0].length;
      if (own.slice(0, cut).trim() && own.slice(cut).trim()) cuts.add(cut);
    }
  }
  englishJoin.lastIndex = 0;
  for (
    let match = englishJoin.exec(own);
    match;
    match = englishJoin.exec(own)
  ) {
    const cut = match.index + match[0].length;
    if (
      englishRequestVerb.test(own.slice(0, match.index)) &&
      own.slice(cut).trim()
    )
      cuts.add(cut);
  }
  if (!cuts.size) return [{ own, whole }];
  const points = [...cuts].sort((a, b) => a - b);
  const kept: number[] = [];
  let start = 0;
  for (const cut of points) {
    const left = own.slice(start, cut);
    const right = own.slice(cut);
    if (
      left.trim() &&
      right.trim() &&
      (hasRequest(right) || (!keepClause.test(left) && keepClause.test(right)))
    ) {
      kept.push(cut);
      start = cut;
    }
  }
  if (!kept.length) return [{ own, whole }];
  const result: { own: string; whole: string }[] = [];
  let from = 0;
  for (const cut of kept) {
    result.push({ own: own.slice(from, cut), whole: whole.slice(from, cut) });
    from = cut;
  }
  result.push({ own: own.slice(from), whole: whole.slice(from) });
  return result;
}
