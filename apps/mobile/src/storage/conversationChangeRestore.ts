import {
  AppointmentSchema,
  ManualHistoryEntrySchema,
  MealEntrySchema,
} from '@orot/domain';
import {
  SymptomEntrySchema,
  insertManualHistoryEntry,
  undoMealDeletion,
  updateMeal,
  type SqlTransaction,
} from '@orot/storage';
import {
  writePayload,
  type ConversationChangeCopy,
  type ConversationChangeItemKind,
} from './conversationChangeItems';
import {
  forgetSearchText,
  linkSource,
  newId,
  prefixOf,
  takeNote,
} from './conversationChangeWrites';
import { enqueueManualHistoryMemory } from './userStatementMemoryJobs';

/** Takes one change back. Removed entries return under a new ID, because the
 * removal of the earlier one stays recorded for everything that cited it. */
export async function restoreConversationItem(
  tx: SqlTransaction,
  change: {
    readonly action: 'save' | 'change' | 'forget';
    readonly kind: ConversationChangeItemKind;
    readonly id: string;
    readonly copy?: ConversationChangeCopy;
  },
): Promise<string | undefined> {
  const { action, kind, id, copy } = change;
  if (action !== 'forget' && kind === 'manual_history') await takeNote(tx, id);
  if (action === 'save') return undefined;
  if (!copy) throw new Error('The earlier content is no longer kept.');
  if (kind === 'meal') {
    if (action === 'change')
      await updateMeal(tx, MealEntrySchema.parse(copy.rows[0]?.payload));
    else await undoMealDeletion(tx, id);
    return id;
  }
  if (kind === 'manual_history') {
    let earlier: string | undefined;
    for (const { payload: value, source } of copy.rows) {
      const entry = ManualHistoryEntrySchema.parse(value);
      const restored = prefixOf(entry.id) + newId();
      await insertManualHistoryEntry(
        tx,
        ManualHistoryEntrySchema.parse({
          ...entry,
          id: restored,
          supersedesId: earlier,
        }),
      );
      if (source) await linkSource(tx, restored, source);
      earlier = restored;
    }
    if (!earlier) throw new Error('The earlier content is no longer kept.');
    await enqueueManualHistoryMemory(tx, earlier);
    return earlier;
  }
  const previous = copy.rows[0]?.payload;
  if (kind === 'appointment') {
    await writePayload(tx, kind, AppointmentSchema.parse(previous));
    return id;
  }
  const symptom = SymptomEntrySchema.parse(previous);
  if (action === 'change') {
    await writePayload(tx, kind, symptom);
    await forgetSearchText(tx, [], [symptom]);
    return id;
  }
  const restored = { ...symptom, id: `symptom-${newId()}` };
  await tx.execute(
    'INSERT INTO symptom_entries (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
    [
      restored.id,
      restored.effectiveAt ?? null,
      restored.recordedAt ?? null,
      restored.ingestedAt,
      JSON.stringify(restored),
    ],
  );
  return restored.id;
}
