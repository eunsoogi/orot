import { createGeneratedReportReader } from '../readers';
import { carryCatalogRowOwner } from '../catalogRowOwner';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { conversationParentMutationTriggers } from '../../storage/conversationParentMutationTriggers';
import { listGeneratedReports } from '../catalog';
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
  'hide undo',
  'artifact delete',
  'missing guard',
  'restored schema',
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
    } else if (change === 'hide undo') {
      const hidden = await f.storage.hideSession('selected', 0);
      if (!hidden) throw new Error('Missing hide receipt.');
      await f.storage.undoHiddenSession('selected', hidden);
      expect(await capture()).toMatchObject({
        session: 'selected',
        version: 2,
      });
    } else if (change === 'artifact delete') {
      await f.db.execute(
        "DELETE FROM conversation_artifacts WHERE id='target'",
      );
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

test('a catalog selection cannot replace the saved answer between Back and its next read', async () => {
  const { f } = await fixture();
  try {
    const reader = createGeneratedReportReader(
      f.db,
      undefined,
      db => db === f.db,
    );
    const listed = (await reader.list()).find(row => row.id === 'target');
    if (!listed) throw new Error('Missing catalog entry');
    const read = () =>
      reader.read(
        carryCatalogRowOwner(listed, { ...listed }),
        new AbortController().signal,
        jest.fn(),
        undefined,
        true,
      );
    expect(await read()).not.toBeNull();
    await f.db.execute(
      "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Synthetic replacement') WHERE id='target'",
    );
    expect(await read()).toBeNull();
  } finally {
    f.close();
  }
});
