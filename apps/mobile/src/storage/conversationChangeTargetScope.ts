import { toLocalAppointmentDateTime } from '../appointments/dateTime';
import { saysDate, saysTime, splitTime } from '../memory/saidTime';
import {
  asksToFix,
  hasRemovalRequest,
  requestsIn,
} from '../memory/conversationChangeRequest';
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

function fitsRequest(request: string, item: ConversationChangeItem) {
  const kind = /(?:^|\s)(기억|기록)(?:을|를|은|는|만|도)?(?=\s|$)/u.exec(
    request,
  )?.[1];
  if (kind && item.item !== (kind === '기억' ? 'memory' : 'record'))
    return false;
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
