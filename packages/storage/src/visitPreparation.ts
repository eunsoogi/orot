import { RecordIdSchema, TimestampSchema } from '@orot/domain';
import { z } from 'zod';
import { listRecentSourcePage } from './recentSourcePage';
import type { RecordRepository } from './repository';
import type { SqlExecutor } from './sql';

const PreparationSchema = z.strictObject({
  appointmentDate: TimestampSchema,
  questions: z.array(
    z.strictObject({
      id: RecordIdSchema,
      revision: z.string().min(1),
      text: z.string().trim().min(1).max(4000),
      included: z.boolean(),
    }),
  ),
  sourceIds: z.array(RecordIdSchema),
  note: z.string().max(8000),
});
export type VisitPreparation = z.infer<typeof PreparationSchema>;

export async function createVisitPreparationTable(sql: SqlExecutor) {
  // Keep the appointment identity even when its schedule changes. All-local erase clears this table.
  await sql.execute(`CREATE TABLE IF NOT EXISTS visit_preparations (
    appointment_id TEXT PRIMARY KEY NOT NULL,
    payload_json TEXT NOT NULL
  )`);
}

async function readPayload(sql: SqlExecutor, id: string) {
  const { rows } = await sql.execute(
    'SELECT payload_json FROM visit_preparations WHERE appointment_id = ?',
    [id],
  );
  const value = rows[0]?.payload_json;
  return typeof value === 'string' ? value : null;
}

export async function readVisitPreparation(records: RecordRepository, appointmentId: string) {
  return records.transaction(async (writer, sql) => {
    if (!sql) throw new Error('Visit preparation storage unavailable.');
    const token = await readPayload(sql, appointmentId);
    const preparation = token === null ? null : PreparationSchema.parse(JSON.parse(token));
    const recent = await listRecentSourcePage(sql);
    const references = await Promise.all(
      (preparation?.sourceIds ?? []).map(async (id) => {
        // Resolve IDs live; a removed source must never display a cached title.
        const row = await writer.get('source_record', id);
        return { id, title: row?.title, available: row !== null };
      }),
    );
    return { token, preparation, recent, references };
  });
}

export async function saveVisitPreparation(
  records: RecordRepository,
  appointmentId: string,
  expectedDate: string,
  expectedToken: string | null,
  value: VisitPreparation,
  current: () => Promise<boolean>,
) {
  return records.transaction(async (writer, sql) => {
    if (!sql || !(await current())) throw new Error('Visit preparation unavailable.');
    const appointment = await writer.get('appointment', appointmentId);
    if (
      !appointment ||
      appointment.status === 'cancelled' ||
      appointment.effectiveAt !== expectedDate ||
      (await readPayload(sql, appointmentId)) !== expectedToken
    ) {
      throw new Error('Visit preparation changed.');
    }
    const payload = JSON.stringify(PreparationSchema.parse(value));
    if (!(await current())) throw new Error('Visit preparation unavailable.');
    await sql.execute(
      'INSERT INTO visit_preparations (appointment_id, payload_json) VALUES (?, ?) ' +
        'ON CONFLICT(appointment_id) DO UPDATE SET payload_json = excluded.payload_json',
      [appointmentId, payload],
    );
    if (!(await current())) throw new Error('Visit preparation unavailable.');
    return payload;
  });
}
