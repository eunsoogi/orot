import type { SourceRecord } from '@orot/domain';
import type {
  RecordRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';

type Listener = (sourceId: string) => void;
const listeners = new Set<Listener>();

/** Invalidate only after the title transaction actually commits a change. */
export function notifyRecordingTitleCommitted(sourceId: string) {
  for (const listener of listeners) {
    try {
      listener(sourceId);
    } catch {
      // An observer cannot turn a committed save into a reported rollback.
    }
  }
}

export function subscribeRecordingTitleCommitted(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Record a changed title only after the same guarded transaction commits. */
export async function commitRecordingTitle(
  repo: RecordRepository,
  id: string,
  title: string,
  confirm: () => Promise<boolean>,
  readExactSource: (
    writer: RecordWriter,
    sql: SqlExecutor | undefined,
  ) => Promise<SourceRecord | undefined>,
): Promise<boolean> {
  if (!(await confirm())) return false;
  const outcome = await repo.transaction(async (writer, sql) => {
    const source = await readExactSource(writer, sql);
    if (!source || !(await confirm())) return 'stale';
    await writer.put('source_record', { ...source, title });
    if (!(await confirm()))
      throw new Error('The recording title owner was retired.');
    return source.title === title ? 'unchanged' : 'changed';
  });
  if (outcome === 'changed') notifyRecordingTitleCommitted(id);
  return outcome !== 'stale';
}
