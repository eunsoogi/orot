import { createAppointment } from '@orot/domain';
import {
  createRecordRepository,
  insertMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import { appointment as fixture } from '../../nextVisitQuestions/testSupport/fixtures';
import { toLocalAppointmentDateTime } from '../../appointments/dateTime';

/** A local time this many days from now, as the app and as a model write it. */
export function localTime(days: number, hour: number, minute = 0) {
  const at = new Date();
  at.setDate(at.getDate() + days);
  at.setHours(hour, minute, 0, 0);
  const { date, time } = toLocalAppointmentDateTime(at.toISOString());
  return { at: at.toISOString(), written: `${date} ${time}` };
}

export async function addAppointment(
  database: SqlDatabase,
  clinicLabel: string,
  at: string,
  id = `visit-${clinicLabel}`,
) {
  const appointment = createAppointment({
    ...fixture,
    id,
    effectiveAt: at,
    clinicLabel,
  });
  await createRecordRepository(database).transaction(writer =>
    writer.put('appointment', appointment),
  );
  return id;
}

/** A meal with these dishes. Each one has its own nutrition. */
export async function addMeal(
  database: SqlDatabase,
  dishes: readonly string[],
  at: string,
  digit = 'a',
) {
  const id = `meal-${digit}`;
  const photos = [photo(id, 0, hash(digit), { capturedAt: at })];
  await insertMeal(
    database,
    {
      ...mealWith(id, photos),
      occurredAt: at,
      utcOffsetMinutes: -new Date(at).getTimezoneOffset(),
      menuItems: dishes.map(name => ({ ...food(), name })),
    },
    photos,
  );
  return id;
}
