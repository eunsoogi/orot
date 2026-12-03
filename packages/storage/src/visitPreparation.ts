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
  await sql.execute(`CREATE TABLE IF NOT EXISTS visit_preparation_owners (
    appointment_id TEXT PRIMARY KEY NOT NULL,
    generation TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
  )`);
  // A deleted appointment removes its preparation and invalidates every open draft.
  await sql.execute(`CREATE TRIGGER IF NOT EXISTS visit_preparation_retire_appointment
    AFTER DELETE ON appointments BEGIN
      DELETE FROM visit_preparations WHERE appointment_id = OLD.id;
      DELETE FROM visit_preparation_owners WHERE appointment_id = OLD.id;
    END`);
}

async function readPayload(sql: SqlExecutor, id: string) {
  const { rows } = await sql.execute(
    'SELECT payload_json FROM visit_preparations WHERE appointment_id = ?',
    [id],
  );
  const value = rows[0]?.payload_json;
  return typeof value === 'string' ? value : null;
}

interface PreparationToken {
  readonly records: RecordRepository;
  readonly appointmentId: string;
  readonly generation: string;
  readonly payload: string | null;
}

async function readGeneration(sql: SqlExecutor, id: string) {
  const { rows } = await sql.execute(
    'SELECT generation FROM visit_preparation_owners WHERE appointment_id = ?',
    [id],
  );
  return rows[0]?.generation;
}

export async function readVisitPreparation(records: RecordRepository, appointmentId: string) {
  return records.transaction(async (writer, sql) => {
    if (!sql) throw new Error('Visit preparation storage unavailable.');
    const appointment = await writer.get('appointment', appointmentId);
    if (!appointment || appointment.status === 'cancelled')
      return { token: null, preparation: null, recent: [], references: [] };
    await sql.execute(
      'INSERT OR IGNORE INTO visit_preparation_owners (appointment_id) VALUES (?)',
      [appointmentId],
    );
    const generation = await readGeneration(sql, appointmentId);
    if (typeof generation !== 'string') throw new Error('Visit preparation unavailable.');
    const payload = await readPayload(sql, appointmentId);
    const token: PreparationToken = { records, appointmentId, generation, payload };
    const preparation = payload === null ? null : PreparationSchema.parse(JSON.parse(payload));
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
  expectedToken: PreparationToken | null,
  value: VisitPreparation,
  current: () => Promise<boolean>,
) {
  if (
    !expectedToken ||
    expectedToken.records !== records ||
    expectedToken.appointmentId !== appointmentId
  )
    throw new Error('Visit preparation changed.');
  return records.transaction(async (writer, sql) => {
    if (!sql || !(await current())) throw new Error('Visit preparation unavailable.');
    const appointment = await writer.get('appointment', appointmentId);
    if (
      !appointment ||
      appointment.status === 'cancelled' ||
      appointment.effectiveAt !== expectedDate ||
      (await readGeneration(sql, appointmentId)) !== expectedToken.generation ||
      (await readPayload(sql, appointmentId)) !== expectedToken.payload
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
    return { ...expectedToken, payload };
  });
}
