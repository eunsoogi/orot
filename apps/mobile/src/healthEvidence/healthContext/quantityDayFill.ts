import type { SqlDatabase } from '@orot/storage';
import {
  hasMemoryOnlyTempStore,
  initializeMemoryOnlyTempStore,
  mayHaveMemoryOnlyTempStore,
} from '../../storage/memoryOnlyTempStore';
import { readAvailableHealthContextWindow } from './availableWindow';
import { ensureHealthContextGeneration } from './generation';
import { provePreinstalledHealthGeneration } from './preinstalledHealthGeneration';
import {
  missingHealthQuantityDays,
  storeHealthQuantityDays,
} from './quantityDayTotals';
import { healthContextDays } from './window';

/** This bounds the write transaction, never the period or number of samples. */
export const HEALTH_QUANTITY_FILL_BATCH_DAYS = 14;

export interface HealthQuantityDayFillOptions {
  readonly timeZone?: string;
  readonly now?: string;
  readonly active?: () => boolean;
  readonly yieldBetweenBatches?: () => Promise<void>;
}

/** Release the shared database between batches. The calendar is computed
 * outside the transaction. A queued reader can run after the current batch
 * and can safely mix completed dates with raw dates at any point. */
export async function fillHealthQuantityDayTotals(
  database: SqlDatabase,
  options: HealthQuantityDayFillOptions = {},
) {
  const active = options.active ?? (() => true);
  const pause =
    options.yieldBetweenBatches ??
    (() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  const result = { storedDays: 0, batches: 0 };
  if (!active()) return result;
  // Reaffirming a PRAGMA on every foreground would retire unrelated display
  // reads even when all dates are current. Reuse the owner's TEMP witness.
  const canonical = mayHaveMemoryOnlyTempStore(database);
  if (canonical) {
    if (!(await hasMemoryOnlyTempStore(database)) && active())
      await initializeMemoryOnlyTempStore(database);
  } else await database.execute('PRAGMA temp_store = MEMORY');
  if (!active()) return result;
  if (!(await provePreinstalledHealthGeneration(database))) {
    if (!active()) return result;
    await database.transaction(ensureHealthContextGeneration);
  }
  if (!active()) return result;
  const window = await readAvailableHealthContextWindow(
    database,
    undefined,
    options.now,
    options.timeZone,
  );
  if (!window || !active()) return result;
  const days = healthContextDays(window).filter(day => !day.partial);
  const pending = await missingHealthQuantityDays(
    database,
    days,
    window.timeZone,
  );
  // Fill recent dates first, preserving ascending order inside each batch.
  for (
    let end = pending.length;
    end > 0;
    end -= HEALTH_QUANTITY_FILL_BATCH_DAYS
  ) {
    if (!active()) break;
    const batch = pending.slice(
      Math.max(0, end - HEALTH_QUANTITY_FILL_BATCH_DAYS),
      end,
    );
    await database.transaction(async tx => {
      if (!active()) return;
      // Another foreground or import can replace the connection between
      // batches. Never sort private samples on an unproven replacement.
      if (canonical && !(await hasMemoryOnlyTempStore(tx)))
        throw new Error('Health quantity TEMP policy changed.');
      if (!active()) return;
      result.storedDays += await storeHealthQuantityDays(
        tx,
        batch,
        window.timeZone,
      );
      result.batches++;
    });
    if (end > HEALTH_QUANTITY_FILL_BATCH_DAYS) await pause();
  }
  return result;
}
