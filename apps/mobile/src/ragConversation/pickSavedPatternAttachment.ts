import type { SqlDatabase } from '@orot/storage';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import {
  readSavedPatternAttachment,
  selectedPatternView,
} from '../storage/savedPatternAttachment';
import { selectedPatternText } from './selectedPatternText';
import type { SelectedMaterialIdentity } from './conversationObserver';

export async function pickSavedPatternAttachment(input: {
  database: SqlDatabase;
  id: string;
  preview: Readonly<{ kind: 'health_pattern'; savedAt: string }>;
  current: () => boolean;
  available: () => Promise<boolean>;
}) {
  const { database, id, preview, current, available } = input;
  // Null: the original is gone. Undefined: a lock, a failed read or a write that
  // overtook it leaves that open for a later check.
  const fresh = async () => {
    if (!current() || !(await available()) || !current()) return;
    const read = captureIndependentReadRevision(database);
    if (!read) return;
    const live = () => current() && read.current();
    let value: Awaited<ReturnType<typeof readSavedPatternAttachment>> = null;
    await database.transaction(async tx => {
      value = await readSavedPatternAttachment(tx, id, live);
    });
    if (!(await available()) || !live()) return;
    const result = value as Awaited<
      ReturnType<typeof readSavedPatternAttachment>
    >;
    return result?.saved.createdAt === preview.savedAt
      ? { result, live }
      : null;
  };
  const selected = await fresh();
  if (!selected?.live() || !selectedPatternText(selected.result.pattern))
    return;
  const parent: SelectedMaterialIdentity = {
    sourceId: id,
    revision: selected.result.revision,
    type: 'conversation_turn',
    view: selectedPatternView,
  };
  let retired = false;
  const recheck = async () => {
    if (retired) return;
    const next = await fresh().catch(() => undefined);
    if (next === undefined || next?.live() === false) return;
    if (next?.result.revision === parent.revision) return next;
    retired = true;
  };
  return {
    preview,
    identity: () => ({ ...parent }),
    /** True once a check found the original changed or gone. */
    retired: () => retired,
    async recheck() {
      return Boolean(await recheck());
    },
    async holdRevision() {
      const next = await recheck();
      if (next) return { current: next.live, dispose: () => {} };
    },
    async read() {
      const next = await recheck();
      if (!next) return;
      const content = selectedPatternText(next.result.pattern);
      if (content && next.live()) return { ...parent, content };
    },
  };
}
