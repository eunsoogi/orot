import { saysTheSame } from '../memory/statementMeaning';
import { AppointmentSchema, cancelAppointment } from '@orot/domain';
import {
  SymptomEntrySchema,
  isAutoLocalConversationMemoryId,
  deleteMealRows,
  readMeal,
  updateMeal,
  type SqlTransaction,
} from '@orot/storage';
import {
  correctedAppointment,
  correctedMeal,
  type AskedDetails,
} from './conversationChangeDetails';
import {
  readPayload,
  writePayload,
  type ConversationChangeItem,
  type ConversationChangeItemKind,
  type ConversationChangeItemSource as Source,
} from './conversationChangeItems';
import {
  forgetSearchText,
  insertConversationItem,
  takeNote,
} from './conversationChangeWrites';
import { removeKeptMaterial } from './keptMaterialItems';
import { noteTexts, takeStatementCopies } from './statementCopies';
import { removeStoredConversationMemory } from './removeStoredConversationMemory';
import { conversationMealPhotoCleanupTable } from './conversationMealPhotoCleanup';

/** Takes the earlier copies of this fact with it, so none of them stays in the
 * list or in the AI search. */
async function copiesOf(
  tx: SqlTransaction,
  target: ConversationChangeItem,
  sources: readonly (Source | undefined)[],
  at: string,
) {
  const statements = await takeStatementCopies(
    tx,
    target.text,
    sources.flatMap(source => source?.requestId ?? []),
    at,
  );
  if (target.retainedFacts?.length) {
    const source = sources.at(-1);
    if (!source) throw new Error('The earlier facts have no source.');
    const existing = await noteTexts(tx);
    for (const text of target.retainedFacts) {
      if (existing.some(own => saysTheSame(own, text))) continue;
      await insertConversationItem(tx, {
        item: target.item,
        text,
        source,
        at,
        automatic: isAutoLocalConversationMemoryId(target.id),
      });
      existing.push(text);
    }
  }
  if (target.kind === 'statement' && !statements)
    throw new Error('The item is no longer stored.');
}

/** Changes one appointment or meal. Undefined when it says this already. */
async function changeDetails(
  tx: SqlTransaction,
  target: ConversationChangeItem & { readonly kind: 'appointment' | 'meal' },
  asked: AskedDetails,
  at: string,
) {
  if (target.kind === 'meal') {
    const { meal } = (await readMeal(tx, target.id)) ?? {};
    if (!meal) throw new Error('The item is no longer stored.');
    const next = correctedMeal(meal, asked, at);
    if (next) await updateMeal(tx, next);
    return Boolean(next);
  }
  const previous = AppointmentSchema.parse(await readPayload(tx, target));
  const next = correctedAppointment(previous, asked, at);
  if (next) await writePayload(tx, 'appointment', next);
  return Boolean(next);
}

/** Changes the text of one item, using its current kind and dates. */
export async function changeConversationItem(
  tx: SqlTransaction,
  target: ConversationChangeItem,
  { text, said }: AskedDetails,
  source: Source,
  at: string,
): Promise<
  | {
      id: string;
      kind: ConversationChangeItemKind;
    }
  | undefined
> {
  if (target.kind === 'manual_history') {
    const { sources, entry } = await takeNote(tx, target.id);
    await copiesOf(tx, target, sources, at);
    const id = await insertConversationItem(tx, {
      item: target.item,
      text,
      source,
      at,
      automatic: isAutoLocalConversationMemoryId(entry.id),
      previous: entry,
    });
    return {
      id,
      kind: 'manual_history',
    };
  }
  if (target.kind === 'statement') {
    // Nothing can edit this earlier copy. Its fact goes on in a note.
    await copiesOf(tx, target, [], at);
    const id = await insertConversationItem(tx, {
      item: 'memory',
      text,
      source,
      at,
      automatic: true,
    });
    return {
      id,
      kind: 'manual_history',
    };
  }
  const { id, kind } = target;
  if (kind === 'bookmark' || kind === 'review')
    throw new Error('This item has no text to change.');
  if (kind !== 'symptom_entry') {
    if (await changeDetails(tx, { ...target, kind }, { text, said }, at))
      return { id, kind };
    return undefined;
  }
  const previous = await readPayload(tx, target);
  await writePayload(tx, 'symptom_entry', {
    ...SymptomEntrySchema.parse(previous),
    description: text,
  });
  await forgetSearchText(tx, [], [previous]);
  return {
    id,
    kind,
  };
}

/** Removes one item, for the person's request or because it is no longer true. */
export async function removeConversationItem(
  tx: SqlTransaction,
  target: ConversationChangeItem,
  at: string,
): Promise<void> {
  if (target.kind === 'manual_history') {
    const { sources } = await takeNote(tx, target.id);
    return copiesOf(tx, target, sources, at);
  }
  if (target.kind === 'statement') return copiesOf(tx, target, [], at);
  if (target.kind === 'bookmark') return removeKeptMaterial(tx, target.kept!);
  if (target.kind === 'review')
    return removeStoredConversationMemory(tx, target.id);
  if (target.kind === 'meal') {
    const photos = await deleteMealRows(tx, [target.id]);
    if (photos.length)
      await tx.execute(
        `INSERT OR IGNORE INTO ${conversationMealPhotoCleanupTable} (photo_id)
         SELECT value FROM json_each(?)`,
        [JSON.stringify(photos)],
      );
    return;
  }
  const previous = await readPayload(tx, target);
  if (target.kind === 'appointment')
    await writePayload(
      tx,
      'appointment',
      cancelAppointment(AppointmentSchema.parse(previous), at),
    );
  else {
    // The same mark that the Records screen leaves, so nothing derived returns.
    await tx.execute(
      'INSERT OR IGNORE INTO legacy_symptom_deleted (id) VALUES (?)',
      [target.id],
    );
    await tx.execute('DELETE FROM symptom_entries WHERE id = ?', [target.id]);
    await forgetSearchText(tx, [], [previous]);
  }
}
