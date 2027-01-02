import { recordMarkedDeleted, type SqlExecutor } from '@orot/storage';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

/** The visit of an answer was cancelled or deleted, so nothing is stored for
 * it and a retry cannot store it either. */
export class RemovedVisitError extends RetainedSourceInvalidError {
  constructor() {
    super('The visit was removed.', 'deleted');
  }
}

/** Read in the transaction that stores questions for this visit. Only a visit
 * that the person removed refuses them; an edited visit keeps them. */
export async function assertVisitKept(tx: SqlExecutor, appointmentId: string) {
  const kept = await tx.execute(
    `SELECT 1 FROM appointments
     WHERE id = ? AND json_extract(payload_json, '$.status') IS NOT 'cancelled'
       AND NOT (${recordMarkedDeleted('appointments.id', "'appointment'")})`,
    [appointmentId],
  );
  if (!kept.rows.length) throw new RemovedVisitError();
}
