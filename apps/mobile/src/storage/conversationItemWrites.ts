import { saysTheSame } from '../memory/statementMeaning';
import { AppointmentSchema, cancelAppointment } from '@orot/domain';
import {
  SymptomEntrySchema,
  isAutoLocalConversationMemoryId,
  markMealDeleted,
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
  type ConversationChangeCopy,
  type ConversationChangeItem,
  type ConversationChangeItemKind,
  type ConversationChangeItemSource as Source,
} from './conversationChangeItems';
import {
  forgetSearchText,
  insertConversationItem,
  takeNote,
} from './conversationChangeWrites';
import { takeKeptMaterial } from './keptMaterialItems';
import { noteTexts, takeStatementCopies } from './statementCopies';
import { takeStoredMemory } from './storedMemoryUndo';

/** Takes the earlier copies of this fact with it, so none of them stays in the
 * list or in the AI search. */
async function copiesOf(
  tx: SqlTransaction,
  target: ConversationChangeItem,
  versions: ConversationChangeCopy['rows'],
  at: string,
): Promise<Pick<ConversationChangeCopy, 'statements'>> {
  let statements = await takeStatementCopies(
    tx,
    target.text,
    versions.flatMap(({ source }) => source?.requestId ?? []),
    at,
  );
  if (target.retainedFacts?.length) {
    const source = versions.at(-1)?.source;
    if (!source) throw new Error('The earlier facts have no source.');
    const added = [...(statements?.added ?? [])];
    const existing = await noteTexts(tx);
    for (const text of target.retainedFacts) {
      if (existing.some(own => saysTheSame(own, text))) continue;
      added.push(
        await insertConversationItem(tx, {
          item: target.item,
          text,
          source,
          at,
          automatic: isAutoLocalConversationMemoryId(target.id),
        }),
      );
      existing.push(text);
    }
    statements = { removed: statements?.removed ?? [], added };
  }
  if (target.kind === 'statement' && !statements)
    throw new Error('The item is no longer stored.');
  return { ...(statements && { statements }) };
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
    return next && meal;
  }
  const previous = AppointmentSchema.parse(await readPayload(tx, target));
  const next = correctedAppointment(previous, asked, at);
  if (next) await writePayload(tx, 'appointment', next);
  return next && previous;
}

/** Changes the text of one item. The earlier text is only in the copy. */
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
      copy: ConversationChangeCopy;
    }
  | undefined
> {
  if (target.kind === 'manual_history') {
    const { versions, entry } = await takeNote(tx, target.id);
    const statements = await copiesOf(tx, target, versions, at);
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
      copy: { text: target.text, rows: versions, ...statements },
    };
  }
  if (target.kind === 'statement') {
    // Nothing can edit this earlier copy. Its fact goes on in a note.
    const statements = await copiesOf(tx, target, [], at);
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
      copy: { text: target.text, rows: [], ...statements },
    };
  }
  const { id, kind } = target;
  if (kind === 'bookmark' || kind === 'review')
    throw new Error('This item has no text to change.');
  if (kind !== 'symptom_entry') {
    const earlier = await changeDetails(
      tx,
      { ...target, kind },
      { text, said },
      at,
    );
    return (
      earlier && {
        id,
        kind,
        copy: { text: target.text, rows: [{ payload: earlier }] },
      }
    );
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
    copy: { text: target.text, rows: [{ payload: previous }] },
  };
}

/** Removes one item, for the person's request or because it is no longer true. */
export async function removeConversationItem(
  tx: SqlTransaction,
  target: ConversationChangeItem,
  at: string,
): Promise<ConversationChangeCopy> {
  if (target.kind === 'manual_history') {
    const { versions } = await takeNote(tx, target.id);
    const statements = await copiesOf(tx, target, versions, at);
    return { text: target.text, rows: versions, ...statements };
  }
  if (target.kind === 'statement')
    return {
      text: target.text,
      rows: [],
      ...(await copiesOf(tx, target, [], at)),
    };
  if (target.kind === 'bookmark') {
    const kept = await takeKeptMaterial(tx, target.kept!);
    return { text: target.title!, rows: [], kept };
  }
  if (target.kind === 'review')
    return {
      text: target.title ?? target.text,
      rows: [],
      review: await takeStoredMemory(tx, target.id),
    };
  if (target.kind === 'meal') {
    // The rows and photo files stay until the copy is gone; no list reads them.
    await markMealDeleted(tx, target.id, at);
    return { text: target.text, rows: [] };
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
  return { text: target.text, rows: [{ payload: previous }] };
}
