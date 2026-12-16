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
    if (result?.saved.createdAt === preview.savedAt) return { result, live };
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
    if (!next?.live() || next.result.revision !== parent.revision) {
      retired = true;
      return;
    }
    return next;
  };
  return {
    preview,
    identity: () => ({ ...parent }),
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
