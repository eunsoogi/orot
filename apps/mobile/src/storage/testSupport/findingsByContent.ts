import type { StoredContent } from './savedMemoryFile';

const { createHash } = require('node:crypto') as {
  createHash(name: string): {
    update(text: string): { digest(encoding: 'hex'): string };
  };
};
interface Bytes {
  toString(encoding: 'latin1'): string;
}
const { Buffer } = require('node:buffer') as {
  Buffer: {
    from(digits: string, encoding: 'hex'): Bytes;
    from(bytes: ArrayBufferLike, offset: number, length: number): Bytes;
  };
};
declare const process: { env: Record<string, string | undefined> };

/** The only values that differ between two runs of the same flow. Nothing else
 * is left out of the comparison: a value in one of these columns that is not of
 * this form is compared as it is, and so is every other column.
 *
 * Checkpoint IDs and times come from the clock, and a task ID is derived from
 * the checkpoint ID. The checks only ask which of them are equal and which is
 * the latest. So each value is replaced by its position among the values of its
 * kind, everywhere in the file, which keeps both answers. Only the times of the
 * checkpoints get one name together: two of them can fall in one millisecond,
 * nothing reads them, and the ID beside each time keeps the order. */
const varying = {
  'checkpoint ID': [
    ['langgraph_checkpoints', 'checkpoint_id'],
    ['langgraph_checkpoints', 'parent_checkpoint_id'],
    ['langgraph_checkpoint_writes', 'checkpoint_id'],
    ['conversation_workflow_resumes', 'checkpoint_id'],
  ],
  'task ID': [['langgraph_checkpoint_writes', 'task_id']],
  'time of an instruction': [
    ['conversation_steering_receipt_times', 'submitted_at'],
  ],
  // This time is inside the saved checkpoint.
  'time of a checkpoint': [['langgraph_checkpoints', 'checkpoint']],
} as const;

export const varyingForm =
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
const checkpointTime = /"ts":"([^"]+)"/;

/** Values as text, in which bytes stay apart from the text that they spell. */
export const asText = (value: unknown) =>
  JSON.stringify(value, (_key, part) =>
    ArrayBuffer.isView(part)
      ? {
          bytes: Buffer.from(
            part.buffer,
            part.byteOffset,
            part.byteLength,
          ).toString('latin1'),
        }
      : part,
  );
/** Some tables keep a checkpoint as the hexadecimal digits of its bytes. */
export const withoutDigits = (text: string) =>
  text.replace(
    /(?:[0-9A-F]{2}){20,}/g,
    digits => `digits:${Buffer.from(digits, 'hex').toString('latin1')}`,
  );
const readable = (rows: unknown) => withoutDigits(asText(rows));

export const digest = (text: string) =>
  createHash('sha256').update(text).digest('hex');

/** The whole content of a database file, equal for two files that differ only
 * in the values above. */
export function comparableContent({
  rows,
  schema,
}: Pick<StoredContent, 'rows' | 'schema'>) {
  if (schema === undefined) throw new Error('The schema was not read.');
  const names = new Map<string, string>();
  for (const [kind, columns] of Object.entries(varying)) {
    const values = columns.flatMap(([table, column]) =>
      (rows[table] ?? []).map(row => {
        const value = (row as Record<string, unknown>)[column];
        return column === 'checkpoint'
          ? checkpointTime.exec(readable(value).replace(/\\"/g, '"'))?.[1]
          : value;
      }),
    );
    const distinct = [...new Set(values)].filter(
      (value): value is string => typeof value === 'string',
    );
    // The order of task IDs is random. Their rows are in the order of saving.
    if (kind !== 'task ID') distinct.sort();
    distinct.forEach((value, index) =>
      names.set(
        value,
        kind === 'time of a checkpoint' ? kind : `${kind} ${index}`,
      ),
    );
  }
  const text = readable(rows).replace(
    varyingForm,
    value => names.get(value) ?? value,
  );
  return `${schema}\n${text}`;
}

/** Remembers what a check of a database file found, for the next file with equal
 * content. A check starts from a copy of the file and opens it anew, so its
 * finding depends on nothing but the content.
 *
 * With OROT_CHECK_EQUAL_FILES=1 every check runs, and one that finds something
 * else in an equal file fails the test. */
export function findingsByContent() {
  const found = new Map<string, string[]>();
  const keys = new WeakMap<StoredContent, string>();
  const keyOf = (content: StoredContent) => {
    const key = keys.get(content) ?? digest(comparableContent(content));
    keys.set(content, key);
    return key;
  };
  return async (
    check: string,
    content: StoredContent,
    look: () => Promise<string[]>,
  ) => {
    const key = `${check} ${keyOf(content)}`;
    const earlier = found.get(key);
    if (earlier && process.env.OROT_CHECK_EQUAL_FILES !== '1') return earlier;
    const finding = await look();
    if (earlier && JSON.stringify(earlier) !== JSON.stringify(finding))
      throw new Error(`Equal files differ after "${check}".`);
    found.set(key, finding);
    return finding;
  };
}
