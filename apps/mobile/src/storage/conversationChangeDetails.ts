import {
  applyManualMealTime,
  updateAppointment,
  type Appointment,
  type MealEntry,
} from '@orot/domain';
import {
  toAppointmentTimestampForEdit,
  toLocalAppointmentDateTime,
} from '../appointments/dateTime';
import {
  addMenuName,
  pickedMealTime,
  pickerValueFor,
  removeMenuItem,
  renameMenuItem,
} from '../diet/mealEdits';
import { compact, wordsOf, wordsSaid } from '../memory/statementWords';
import { saysDate, saysTime, splitTime } from '../memory/saidTime';

/** What a model proposes for an appointment or a meal, and the message of the
 * person that asks for it. */
export type AskedDetails = { readonly text: string; readonly said: string };

const unsaid = () => new Error('The person did not say this.');

/** Each word is one that the item had or one that the person said, as a whole
 * word, and at least one is new. */
function requireSaid(words: string, said: string, previous: string) {
  const own = wordsOf(words);
  const now = wordsSaid(wordsOf(said), own);
  const before = wordsSaid(wordsOf(previous), own);
  if (!now.size || !own.every((_, at) => now.has(at) || before.has(at)))
    throw unsaid();
  return words;
}

/** The new local day and time, or undefined when the time stays. */
function newTime(
  { date, time }: { readonly date?: string; readonly time?: string },
  said: string,
  previous: { readonly date: string; readonly time: string },
  now: string,
) {
  const next = { date: date ?? previous.date, time: time ?? previous.time };
  if (next.date === previous.date && next.time === previous.time)
    return undefined;
  if (
    (next.date !== previous.date &&
      !saysDate(
        said,
        next.date,
        previous.date,
        toLocalAppointmentDateTime(now).date,
      )) ||
    (next.time !== previous.time && !saysTime(said, next.time, previous.time))
  )
    throw unsaid();
  return next;
}

const instant = (
  previous: string,
  { date, time }: { readonly date: string; readonly time: string },
) => {
  const at = toAppointmentTimestampForEdit(previous, date, time);
  if (!at) throw new Error('This is not a valid time.');
  return at;
};

/** The same fields that the person can edit on the Visits screen. Undefined when
 * nothing would change. */
export function correctedAppointment(
  appointment: Appointment,
  { text, said }: AskedDetails,
  now: string,
): Appointment | undefined {
  const { words, ...at } = splitTime(text);
  const [, before = words, note] =
    /^(.*?)\s*(?:메모|note)\s*[:：]\s*(.+)$/iu.exec(words) ?? [];
  const label = before.replace(/\s*(?:진료\s*)?(?:예약|일정)$/u, '').trim();
  const { effectiveAt, endsAt, clinicLabel = '' } = appointment;
  const time = newTime(at, said, toLocalAppointmentDateTime(effectiveAt), now);
  const start = time && instant(effectiveAt, time);
  const changes = {
    ...(start && {
      effectiveAt: start,
      // The visit keeps its length.
      ...(endsAt && {
        endsAt: new Date(
          Date.parse(endsAt) + Date.parse(start) - Date.parse(effectiveAt),
        ).toISOString(),
      }),
    }),
    ...(label &&
      compact(label) !== compact(clinicLabel) && {
        clinicLabel: requireSaid(label, said, clinicLabel),
      }),
    ...(note &&
      note !== appointment.note && {
        note: requireSaid(note, said, appointment.note ?? ''),
      }),
  };
  return Object.keys(changes).length
    ? updateAppointment(appointment, changes, now)
    : undefined;
}

function edited(meal: MealEntry | string) {
  if (typeof meal === 'string') throw new Error('This menu cannot be kept.');
  return meal;
}

const adds = /추가|더\s|까지|(?:^|\s)\S+도\s|\b(?:also|add|too)\b/iu;
const replaces =
  /대신|말고|빼|로\s*(?:바꾸|바꿔|고치|고쳐|수정|변경)|\b(?:instead|replace|to)\b/iu;

/** The same fields that the person can edit on the meal: its dishes and its
 * time. A dish that stays keeps its nutrition. */
export function correctedMeal(
  meal: MealEntry,
  { text, said }: AskedDetails,
  now: string,
): MealEntry | undefined {
  const { words, ...at } = splitTime(text);
  let next = meal;
  const shown = pickerValueFor(meal).toISOString();
  const time = newTime(at, said, toLocalAppointmentDateTime(shown), now);
  if (time)
    next = applyManualMealTime(
      next,
      pickedMealTime(new Date(instant(shown, time)), meal),
      now,
    );
  const names = words
    .replace(/\s*식사$/u, '')
    .split(/\s*[,、·]\s*/u)
    .filter(Boolean);
  const same = (name: string, other: string) =>
    compact(name) === compact(other);
  const old = meal.menuItems.map(({ name }) => name);
  const added = names
    .filter(name => !old.some(other => same(name, other)))
    .map(name => requireSaid(name, said, ''));
  const says = (name: string) =>
    wordsSaid(wordsOf(said), wordsOf(name)).size === wordsOf(name).length;
  // A model may list only what changes. A dish that nobody spoke of stays when
  // the person named another one or only added to the meal.
  const partly = adds.test(said) || old.some(says);
  const onlyAdds =
    adds.test(said) && !replaces.test(said) && added.length === names.length;
  const dropped =
    names.length && !onlyAdds
      ? old.filter(
          name =>
            !names.some(other => same(name, other)) && (!partly || says(name)),
        )
      : [];
  for (const name of dropped) {
    const index = next.menuItems.findIndex(item => item.name === name);
    const replacement = added.shift();
    next = replacement
      ? edited(renameMenuItem(next, index, replacement, now))
      : removeMenuItem(next, index, now);
  }
  for (const name of added) next = edited(addMenuName(next, name, now));
  return next === meal ? undefined : next;
}
