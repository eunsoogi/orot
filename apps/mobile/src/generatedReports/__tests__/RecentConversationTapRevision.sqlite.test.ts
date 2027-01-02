import { createGeneratedReportReader } from '../readers';
import * as body from '../readSelectedGeneratedReport';
import {
  carryCatalogRowOwner,
  isCatalogDeletionSelection,
  bindCatalogDeletionSelection,
  recentRemovalSelection,
} from '../catalogRowOwner';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { conversationParentMutationTriggers } from '../../storage/conversationParentMutationTriggers';
import { listGeneratedReports } from '../catalog';
import { ensureConversationWorkflowResumeSchema } from '../../storage/conversationWorkflowResumeSchema';
import {
  readRecentConversationTapRevisions,
  verifyRecentConversationTapRevision,
} from '../recentConversationTapRevision';

async function fixture() {
  const f = await setup();
  await f.save('target', {
    answer: 'Synthetic saved Possibility',
    entryIntent: 'possibilities',
  });
  await f.save('other', { entryIntent: 'possibilities' });
  const row = (await listGeneratedReports(f.db)).find(r => r.id === 'target');
  if (!row) throw new Error('Missing owned Conversation Possibility.');
  let live = true;
  const current = () => live;
  // The protected feed lends the actual owned transaction for both stages.
  const capture = async () => {
    let value;
    await f.db.transaction(async tx => {
      value = (
        await readRecentConversationTapRevisions(tx, [row], current)
      ).get(row.id);
    });
    return value;
  };
  const stamp = await capture();
  if (!stamp) throw new Error('Missing canonical sticky parent proof.');
  const verify = async () => {
    let allowed = false;
    await f.db.transaction(async tx => {
      allowed = await verifyRecentConversationTapRevision(
        tx,
        row,
        stamp,
        current,
      );
    });
    return allowed;
  };
  return {
    f,
    row,
    verify,
    stamp,
    capture,
    retire: () => {
      live = false;
    },
  };
}

test('canonical legacy Possibility survives an unrelated write without reading source prose', async () => {
  const { f, verify, retire, stamp } = await fixture();
  try {
    expect(stamp).toMatchObject({ session: 'selected', version: 0 });
    await f.save('third', { entryIntent: 'possibilities' });
    expect(await verify()).toBe(true);
    retire();
    expect(await verify()).toBe(false);
  } finally {
    f.close();
  }
});

test.each([
  'body ABA',
  'legacy lease advance',
  'artifact delete',
  'missing guard',
  'restored schema',
  'valid later workflow schema',
] as const)('retained Conversation proof refuses %s', async change => {
  const { f, verify, capture } = await fixture();
  try {
    expect(await verify()).toBe(true);
    if (change === 'body ABA') {
      const before = (
        await f.db.execute(
          "SELECT result_json FROM conversation_artifacts WHERE id='target'",
        )
      ).rows[0]?.result_json;
      if (typeof before !== 'string') throw new Error('Missing original');
      await f.db.execute(
        "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Synthetic replacement') WHERE id='target'",
      );
      await f.db.execute(
        "UPDATE conversation_artifacts SET result_json=? WHERE id='target'",
        [before],
      );
      expect(
        (
          await f.db.execute(
            "SELECT id FROM conversation_invalid_parents WHERE id='target'",
          )
        ).rows,
      ).toEqual([{ id: 'target' }]);
    } else if (change === 'legacy lease advance') {
      // A database written by an older release can already have a later active lease.
      await f.db.execute(
        'UPDATE conversation_artifact_sessions SET version = 2 WHERE id = ?',
        ['selected'],
      );
      expect(await capture()).toMatchObject({
        session: 'selected',
        version: 2,
      });
    } else if (change === 'artifact delete') {
      await f.db.execute(
        "DELETE FROM conversation_artifacts WHERE id='target'",
      );
    } else if (change === 'valid later workflow schema') {
      await ensureConversationWorkflowResumeSchema(f.db);
      expect(await capture()).toBeDefined();
    } else {
      await f.db.execute('DROP TRIGGER conversation_parent_update');
      if (change === 'restored schema') {
        const update = conversationParentMutationTriggers.find(sql =>
          sql.includes('conversation_parent_update'),
        );
        if (!update) throw new Error('Missing canonical update guard');
        await f.db.execute(update);
        expect(await capture()).toBeDefined();
      } else {
        expect(await capture()).toBeUndefined();
      }
    }
    expect(await verify()).toBe(false);
  } finally {
    f.close();
  }
});

test.each(['before body', 'after body', 'owner lost', 'unchanged'] as const)(
  'a retained catalog selection checks its original answer and owner: %s',
  async phase => {
    const { f } = await fixture();
    let live = true;
    const original = body.readSelected;
    const project = jest.spyOn(body, 'readSelected');
    try {
      const reader = createGeneratedReportReader(
        f.db,
        undefined,
        db => live && db === f.db,
      );
      const listed = (await reader.list()).find(row => row.id === 'target');
      if (!listed) throw new Error('Missing catalog entry');
      const select = () => carryCatalogRowOwner(listed, { ...listed });
      const read = (row: ReturnType<typeof select>) =>
        reader.read(
          row,
          new AbortController().signal,
          jest.fn(),
          undefined,
          true,
        );
      const first = await read(select());
      expect(first?.paragraphs).toEqual(['Synthetic saved Possibility']);
      const selected = select();
      expect(isCatalogDeletionSelection(selected)).toBe(false);
      expect(recentRemovalSelection(selected)).toBeUndefined();
      expect(selected.removalVersion).toBe(listed.removalVersion);
      bindCatalogDeletionSelection(selected);
      expect(isCatalogDeletionSelection(selected)).toBe(true);
      const rewrite = () =>
        f.db.execute(
          "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Synthetic replacement') WHERE id='target'",
        );
      project.mockClear();
      if (phase === 'before body') await rewrite();
      project.mockImplementationOnce(async (...args) => {
        const result = await original(...args);
        expect(result?.paragraphs).toEqual(first?.paragraphs);
        if (phase === 'after body') await rewrite();
        if (phase === 'owner lost') live = false;
        return result;
      });
      expect(await read(selected)).toEqual(
        phase === 'unchanged' ? first : null,
      );
      expect(project).toHaveBeenCalledTimes(phase === 'before body' ? 0 : 1);
    } finally {
      project.mockRestore();
      f.close();
    }
  },
);
