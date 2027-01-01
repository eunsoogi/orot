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
import { listOtherMemories } from './conversationMemoryItems';
import type { KeptMaterial, KeptMaterialCopy } from './keptMaterialItems';
import type { StatementCopies } from './statementCopies';
import type { StoredMemoryCopy } from './storedMemoryUndo';

export type ConversationChangeItemKind =
  | 'manual_history'
  | 'symptom_entry'
  | 'appointment'
  | 'meal'
  /** A kept answer or report. */
  | 'bookmark'
  /** A message that an earlier version of the app kept as a memory. */
  | 'statement'
  /** The questions that the person reviewed for an appointment. */
  | 'review';

/** Something that a conversation can change or remove. */
export type ConversationChangeItem = {
  readonly id: string;
  readonly item: 'memory' | 'record';
  readonly kind: ConversationChangeItemKind;
  /** The words of the item as the person reads them. */
  readonly text: string;
  /** What a removal shows, when `text` is only its name. */
  readonly title?: string;
  /** Other words for it, such as "내일" for the day of an appointment. */
  readonly alsoCalled?: readonly string[];
  /** Other identities under which an answer can have read it. */
  readonly sources?: readonly string[];
  readonly kept?: KeptMaterial;
  /** AI cannot use it any more, so it does not stand for the same fact. */
  readonly closed?: boolean;
  /** Independent facts kept when one part of this earlier note is changed. */
  readonly retainedFacts?: readonly string[];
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
  readonly statements?: StatementCopies;
  readonly kept?: KeptMaterialCopy;
  readonly review?: StoredMemoryCopy;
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
const nearDays = ['어제', '오늘', '내일', '모레'];
/** How a person calls this time today. */
export function calledDay(at: string) {
  const midnight = (value: Date) => new Date(value).setHours(0, 0, 0, 0);
  const day = new Date(at);
  const days = Math.round(
    (midnight(day) - midnight(new Date())) / (24 * 60 * 60 * 1000),
  );
  const hour = day.getHours();
  return [
    ...nearDays.slice(Math.max(days + 1, 0), days + 2),
    `${'일월화수목금토'[day.getDay()]}요일`,
    `${hour}시`,
    `${hour % 12 || 12}시`,
  ];
}
const slots = {
  breakfast: '아침',
  lunch: '점심',
  snack: '간식',
  dinner: '저녁',
  lateNight: '야식',
} as const;

/** Every current memory and record that a conversation may change. Recordings,
 * imported documents and data of the Health app are not here: see
 * `conversationChangeFixed`. */
export async function listConversationChangeItems(
  tx: SqlExecutor,
  item: 'memory' | 'record',
  /** The request, which decides whether kept answers and reports can be meant. */
  message = '',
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
  if (item === 'memory')
    return [...notes, ...(await listOtherMemories(tx, notes, message))];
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
  const symptoms = (await read('symptom_entries', removed)).flatMap(value => {
    const { id, description, provenance } = SymptomEntrySchema.parse(value);
    // Apple Health owns this one and would bring it back.
    return provenance.source?.system === 'healthkit'
      ? []
      : [{ id, item, kind: 'symptom_entry' as const, text: description }];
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
            names: clinicLabel ? [clinicLabel] : [],
            alsoCalled: ['일정', ...calledDay(effectiveAt)],
          },
        ]
      : [];
  });
  const meals = (await read('meal_entries', 'WHERE deleted_at IS NULL')).map(
    value => {
      const { id, menuItems, occurredAt, slot } = MealEntrySchema.parse(value);
      const names = menuItems.map(({ name }) => name).join(', ');
      return {
        id,
        item,
        kind: 'meal' as const,
        text: `${localDay(occurredAt)} ${names} 식사`,
        names: menuItems.map(({ name }) => name),
        alsoCalled: [slots[slot], ...calledDay(occurredAt)],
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
