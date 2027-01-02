import { toLocalAppointmentDateTime } from '../appointments/dateTime';
import { sameRequestedName } from '../memory/calledByAnotherName';
import { saysDate, saysTime, splitTime } from '../memory/saidTime';
import {
  asksToFix,
  hasRemovalRequest,
  isAbout,
  removalInMessage,
  requestClauses,
  requestsIn,
} from '../memory/conversationChangeRequest';
import {
  matchTargets,
  type ConversationChangeTarget,
} from '../memory/conversationChangeText';
import { isKindName, namesIn } from '../memory/statementNames';
import { sameWord, wordCase, wordsOf } from '../memory/statementWords';
import type { ConversationChangeItem } from './conversationChangeItems';

const year = (text: string) =>
  /(?:작년|지난해|재작년|올해|금년|내년|다음\s*해)/u
    .exec(text)?.[0]
    .replace('지난해', '작년')
    .replace('금년', '올해')
    .replace(/다음\s*해/u, '내년');
const hasDay =
  /(?:오늘|내일|모레|글피|어제|그저께|그제|요일|\d\s*(?:월|일)|\btoday\b|\btomorrow\b|\byesterday\b)/iu;
const hasTime =
  /(?:\d\s*(?:시(?!간)|:|(?:am|pm)\b)|[가-힣]+\s+시(?:\s|$)|정오|자정)/iu;

/** A named medication remains a medication when Korean spacing varies. */
function fitsNamedMedication(request: string, stored: string) {
  const words = wordsOf(request);
  const names = new Set(namesIn(words));
  const own = wordsOf(stored);
  return words.every((word, index) => {
    const name = words[index - 1];
    if (
      wordCase(word).base !== '약' ||
      !name ||
      !names.has(name) ||
      isKindName(name) ||
      wordCase(name).case
    )
      return true;
    return own.some(
      (known, at) =>
        sameWord(known, `${name}약`) ||
        (sameWord(known, name) && wordCase(own[at + 1] ?? '').base === '약'),
    );
  });
}

function fitsRequest(request: string, item: ConversationChangeItem) {
  const kind =
    /(?:^|\s)(기억|기록)(?:을|를|은|는|만|도)?(?=\s|[,，;.]|$)/u.exec(
      request,
    )?.[1];
  if (kind && item.item !== (kind === '기억' ? 'memory' : 'record'))
    return false;
  if (!fitsNamedMedication(request, item.text)) return false;
  const actualYear = year(item.text);
  const expectedYear = year(request);
  if (actualYear && expectedYear && actualYear !== expectedYear) return false;
  if (!item.at) return true;
  const { date, time } = toLocalAppointmentDateTime(item.at);
  const today = toLocalAppointmentDateTime(new Date().toISOString()).date;
  const stated = splitTime(request);
  return (
    (stated.date
      ? date === stated.date
      : !hasDay.test(request) || saysDate(request, date, date, today)) &&
    (hasTime.test(request) ? saysTime(request, time, time) : true)
  );
}

/** A name or evidence ID cannot override the category, day or time the person said. */
export function scopedChangeItems(
  question: string,
  items: readonly ConversationChangeItem[],
) {
  const requests = requestsIn(question);
  return items.filter(
    item =>
      !requests.length || requests.some(request => fitsRequest(request, item)),
  );
}

export function requestedAction(question: string) {
  const correcting = asksToFix(question);
  const removing = hasRemovalRequest(question);
  return correcting === removing ? undefined : correcting ? 'change' : 'forget';
}

/** A proposal that uniquely names another item cannot redirect to this one. */
export function conflictsWithProposal(
  all: readonly ConversationChangeItem[],
  proposed: ConversationChangeItem,
  target: ConversationChangeTarget | undefined,
) {
  const [named, another] = matchTargets(all, target);
  if (named && !another && named.id !== proposed.id) return true;
  if (!target?.words || target.evidence) return false;
  const [exact, other] = all.filter(item =>
    sameRequestedName(target.words, item),
  );
  return Boolean(exact && !other && exact.id !== proposed.id);
}

/** Resolve name, kind, time and exclusions against the same explicit clause. */
export function requestedChangeScope(
  question: string,
  action: 'change' | 'forget',
  item: ConversationChangeItem,
  items: ConversationChangeItem[],
) {
  const clauses = requestClauses(question);
  if (clauses.length < 2) return { question, items };
  const matching = clauses.flatMap(({ text, target }) => {
    if (requestedAction(text) !== action || !fitsRequest(target, item))
      return [];
    const peers = items.filter(candidate => fitsRequest(target, candidate));
    const named =
      action === 'forget'
        ? removalInMessage(text, item, peers)
        : isAbout(text, item, peers);
    return named && named !== 'other' && named !== 'none'
      ? [{ question: text, items: peers }]
      : [];
  });
  // An item can be deleted only once; conflicting replacement clauses need
  // a later, unambiguous request of their own.
  return action === 'forget' || matching.length === 1 ? matching[0] : undefined;
}
