import type { SqlExecutor } from '@orot/storage';
import { steeringReceiptTimes } from './conversationSteeringReceiptTimes';

export interface StoredSteeringInstruction {
  readonly id: string;
  readonly text: string;
  readonly sequence: number;
  /** True only after the live provider acknowledges this instruction. */
  readonly serverAccepted?: boolean;
  /** View receipt only: set by the in-memory composer owner, never read from SQLite. */
  readonly submittedHere?: true;
  /** Local user submission time, never a transmission receipt. */
  readonly submittedAt?: string;
  /** Local observation times of real provider receipts, not provider clock or user comprehension. */
  readonly sentAt?: string;
  readonly readAt?: string;
  readonly status:
    'queued' | 'prepared' | 'applied' | 'not_applied' | 'delivery_pending';
}
/** What the person typed for one run, in order. `keys` are its request and run ID. */
export async function readSteering(
  sql: SqlExecutor,
  keys: string[],
): Promise<StoredSteeringInstruction[]> {
  const { rows } = await sql.execute(
    `SELECT q.id, q.text, q.sequence, q.status, l.status AS live_status, t.submitted_at, t.sent_at, t.read_at
     FROM conversation_steering q LEFT JOIN conversation_live_steering l
     ON l.request_id=q.request_id AND l.run_id=q.run_id AND l.id=q.id
     LEFT JOIN conversation_steering_receipt_times t
     ON t.request_id=q.request_id AND t.run_id=q.run_id AND t.id=q.id
     WHERE q.request_id = ? AND q.run_id = ? ORDER BY q.sequence`,
    keys,
  );
  return rows.map(row => ({
    id: String(row.id),
    text: String(row.text),
    sequence: Number(row.sequence),
    status: row.status as StoredSteeringInstruction['status'],
    ...steeringReceiptTimes(row),
    ...(row.live_status === 'accepted' || row.live_status === 'pending'
      ? { serverAccepted: true }
      : {}),
  }));
}
