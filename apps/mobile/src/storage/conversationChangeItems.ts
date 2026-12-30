import {
  AppointmentSchema,
  ManualHistoryEntrySchema,
  MealEntrySchema,
} from '@orot/domain';
import {
  SymptomEntrySchema,
  isLocalConversationMemoryId,
  type SqlExecutor,
} from '@orot/storage';

export type ConversationChangeItemKind =
  'manual_history' | 'symptom_entry' | 'appointment' | 'meal';

/** Something that a conversation can change or remove. */
export type ConversationChangeItem = {
  readonly id: string;
  readonly item: 'memory' | 'record';
  readonly kind: ConversationChangeItemKind;
  /** The words of the item as the person reads them. */
  readonly text: string;
};

export type ConversationChangeItemSource = {
  readonly sessionId: string;
  readonly requestId: string;
};
/** What an undo needs. It is stored for a limited time and never shown whole. */
export type ConversationChangeCopy = {
  readonly text: string;
  readonly rows: readonly {
    readonly payload: unknown;
    readonly source?: ConversationChangeItemSource;
  }[];
};

const kindTables = {
  symptom_entry: 'symptom_entries',
  appointment: 'appointments',
} as const;

const payload = (row: Record<string, unknown> | undefined) =>
  JSON.parse(String(row?.payload_json)) as unknown;

async function tables(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  return new Set(rows.map(row => row.name));
}

const localDay = (at: string) => {
  const day = new Date(at);
  return `${day.getFullYear()}년 ${day.getMonth() + 1}월 ${day.getDate()}일`;
};

/** Every current memory and record that a conversation may change. Recordings,
 * imported documents and data of the Health app are not here: their originals
 * are files or belong to another app, so an undo could not bring them back. */
export async function listConversationChangeItems(
  tx: SqlExecutor,
  item: 'memory' | 'record',
): Promise<ConversationChangeItem[]> {
  const { rows } = await tx.execute(
    `SELECT payload_json FROM manual_history_entries e WHERE NOT EXISTS (
       SELECT 1 FROM manual_history_entries n WHERE n.supersedes_id = e.id)`,
  );
  const notes = rows.flatMap((row): ConversationChangeItem[] => {
    const entry = ManualHistoryEntrySchema.parse(payload(row));
    const memory = isLocalConversationMemoryId(entry.id);
    if (memory !== (item === 'memory')) return [];
    return [
      { id: entry.id, item, kind: 'manual_history', text: entry.details },
    ];
  });
  if (item === 'memory') return notes;
  const present = await tables(tx);
  const read = async (table: string, where = '') =>
    present.has(table)
      ? (
          await tx.execute(`SELECT payload_json FROM ${table} ${where}`)
        ).rows.map(payload)
      : [];
  const removed = present.has('legacy_symptom_deleted')
    ? 'WHERE id NOT IN (SELECT id FROM legacy_symptom_deleted)'
    : '';
  const symptoms = (await read('symptom_entries', removed)).map(value => {
    const { id, description } = SymptomEntrySchema.parse(value);
    return { id, item, kind: 'symptom_entry' as const, text: description };
  });
  const appointments = (await read('appointments')).flatMap(value => {
    const { id, status, clinicLabel, effectiveAt } =
      AppointmentSchema.parse(value);
    return status === 'scheduled' || status === 'rescheduled'
      ? [
          {
            id,
            item,
            kind: 'appointment' as const,
            text: `${localDay(effectiveAt)} ${clinicLabel ?? ''} 진료 예약`,
          },
        ]
      : [];
  });
  const meals = (await read('meal_entries', 'WHERE deleted_at IS NULL')).map(
    value => {
      const { id, menuItems, occurredAt } = MealEntrySchema.parse(value);
      const names = menuItems.map(({ name }) => name).join(', ');
      return {
        id,
        item,
        kind: 'meal' as const,
        text: `${localDay(occurredAt)} ${names} 식사`,
      };
    },
  );
  return [...notes, ...symptoms, ...appointments, ...meals];
}

export async function readPayload(
  tx: SqlExecutor,
  target: ConversationChangeItem,
) {
  const table = kindTables[target.kind as keyof typeof kindTables];
  const { rows } = await tx.execute(
    `SELECT payload_json FROM ${table} WHERE id = ?`,
    [target.id],
  );
  if (!rows[0]) throw new Error('The item is no longer stored.');
  return payload(rows[0]);
}

export async function writePayload<
  Row extends {
    readonly id: string;
    readonly effectiveAt?: string;
    readonly recordedAt?: string;
    readonly ingestedAt: string;
  },
>(tx: SqlExecutor, kind: keyof typeof kindTables, value: Row) {
  const { rowsAffected } = await tx.execute(
    `UPDATE ${kindTables[kind]} SET effective_at = ?, recorded_at = ?, ingested_at = ?, payload_json = ? WHERE id = ?`,
    [
      value.effectiveAt ?? null,
      value.recordedAt ?? null,
      value.ingestedAt,
      JSON.stringify(value),
      value.id,
    ],
  );
  if (!rowsAffected) throw new Error('The item is no longer stored.');
}
