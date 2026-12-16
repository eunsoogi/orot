import { listSavedPatternAttachments } from '../../storage/savedPatternAttachment';
import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern as pattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { generatedMaterialSelection } from '../generatedMaterialSelection';
import * as protection from '../conversationRecordingPickerPage';

const same = {
  ...pattern,
  status: 'no-meaningful-difference' as const,
  presentation: 'no-meaningful-difference' as const,
  outcomeDifference: 0,
  upper: pattern.lower,
};

test('the protected generated picker attaches only exact completed saved comparisons', async () => {
  const f = await setup(':memory:');
  const protectedData = jest
    .spyOn(protection, 'currentRecordingProtection')
    .mockResolvedValue(true);
  try {
    for (const [id, healthPattern] of [
      ['pattern', pattern],
      ['same', same],
    ] as const) {
      await f.save(id, {
        healthPattern,
        sources: [f.personal],
        citations: [f.personal.reference],
      });
    }
    await f.save('ordinary');
    const database = guardedNativeDatabase(f.db);
    let owns = true;
    const catalog = await generatedMaterialSelection(database, () => owns);
    expect(catalog?.rows).toEqual([
      { kind: 'health_pattern', savedAt: date },
      { kind: 'health_pattern', savedAt: date },
    ]);
    if (!catalog) throw Error('Missing eligible saved patterns');
    expect(await catalog.pick({ ...catalog.rows[0]! })).toBeUndefined();
    for (const [index, id, status] of [
      [0, 'pattern', 'ready'],
      [1, 'same', 'no-meaningful-difference'],
    ] as const) {
      const selected = await catalog.pick(catalog.rows[index]!);
      expect(selected?.identity()).toMatchObject({
        sourceId: id,
        type: 'conversation_turn',
        view: 'selected_health_pattern',
      });
      expect(await selected?.recheck()).toBe(true);
      const body = await selected?.read();
      expect(JSON.parse(body!.content)).toMatchObject({
        kind: 'health_pattern',
        status,
        statement: expect.any(String),
      });
      expect(body?.content).not.toMatch(
        /sourceRecordIds|references|evidenceId/,
      );
      const held = await selected?.holdRevision();
      expect(held?.current()).toBe(true);
      catalog.remove();
      expect(held?.current()).toBe(false);
      expect(await selected?.read()).toBeUndefined();
    }
    const selected = await catalog.pick(catalog.rows[0]!);
    protectedData.mockResolvedValue(false);
    expect(await selected?.read()).toBeUndefined();
    expect(
      await generatedMaterialSelection(database, () => owns),
    ).toBeUndefined();
    protectedData.mockResolvedValue(true);
    owns = false;
    expect(await catalog.pick(catalog.rows[0]!)).toBeUndefined();
    owns = true;
    const reopened = await generatedMaterialSelection(database, () => owns);
    expect(reopened?.rows).toHaveLength(2);
    const pending = reopened && (await reopened.pick(reopened.rows[0]!));
    await f.db.execute("DELETE FROM conversation_artifacts WHERE id='pattern'");
    expect(await pending?.recheck()).toBe(false);
    const remaining = await generatedMaterialSelection(database, () => owns);
    expect(remaining?.rows).toHaveLength(1);
  } finally {
    protectedData.mockRestore();
    f.close();
  }
});

test('pattern discovery pages exact metadata across tied dates and withdrawals', async () => {
  const f = await setup(':memory:');
  try {
    const ids = Array.from(
      { length: 132 },
      (_, index) => `pattern-${String(index).padStart(3, '0')}`,
    );
    for (const id of [...ids].reverse())
      await f.save(id, {
        healthPattern: pattern,
        sources: [f.personal],
        citations: [f.personal.reference],
        ...(id === ids[63] ? { sessionId: 'foreign' } : {}),
      });
    await f.db.execute(
      "UPDATE conversation_artifact_sessions SET hidden=1 WHERE id='foreign'",
    );
    const deleted = ids[65]!;
    await f.db.execute('DELETE FROM conversation_artifacts WHERE id=?', [
      deleted,
    ]);
    await f.db.execute(
      'INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, ?, ?), (?, ?, ?)',
      [
        ids[66]!,
        'generated_conversation',
        ids[63]!,
        ids[67]!,
        'generated_research',
        'research-missing',
      ],
    );
    const excluded = new Set([ids[63], deleted, ids[66], ids[67]]);
    const expected = ids.filter(id => !excluded.has(id));
    await f.db.transaction(async tx => {
      const execute = jest.fn(tx.execute.bind(tx));
      const list = await listSavedPatternAttachments({ execute }, () => true);
      expect(list).toEqual(expected.map(id => ({ id, savedAt: date })));
      expect(execute.mock.calls).toHaveLength(12);
      expect(
        execute.mock.calls.filter(([sql]) =>
          sql.includes('ORDER BY a.created_at'),
        ),
      ).toHaveLength(3);
      const retired = jest.fn(tx.execute.bind(tx));
      expect(
        await listSavedPatternAttachments(
          { execute: retired },
          () => retired.mock.calls.length < 5,
        ),
      ).toEqual([]);
      expect(retired.mock.calls).toHaveLength(5);
    });
  } finally {
    f.close();
  }
});
