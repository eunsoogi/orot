import { createAgentMemory } from '@orot/agent-memory';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, PanResponder, Platform } from 'react-native';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { savedAgentMemoryDeletion } from '../savedAgentMemoryDeletion';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

test.each([
  'confirm',
  'cancel',
  'changed',
  'locked',
  'unavailable',
  'legacy',
  'rotor',
] as const)('Agent Memory swipe action: %s', async decision => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const rotor = decision === 'rotor';
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const db = createHealthEvidenceTestDatabase();
  const storage = new SqlCipherAgentMemoryStorage(db.database);
  let engine: Awaited<ReturnType<typeof createAgentMemory>> | undefined;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await runMigrations(db.database);
    engine = await createAgentMemory({
      storage,
      embedder: {
        embed: async (texts: string[]) =>
          texts.map(() => new Float32Array([1, 0])),
      },
    });
    const records = createRecordRepository(db.database);
    const instant = '2035-01-02T00:00:00.000Z';
    const source = {
      id: 'exact-original',
      sourceKind: 'user_note' as const,
      effectiveAt: instant,
      recordedAt: instant,
      ingestedAt: instant,
      provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' as const },
    };
    await records.put('source_record', source);
    const id = await engine.remember({
      memoryKey: 'synthetic-reviewed-memory',
      text: 'Synthetic reviewed memory to delete',
      kind: 'reviewed_interaction',
      provenance: {
        sourceIds: [source.id],
        sourceReferences: [{ id: source.id, kind: 'source_record' }],
        reviewState: 'human_reviewed',
      },
    });
    const collision = { ...source, id };
    await records.put('source_record', collision);
    const neighbor = await engine.remember({
      memoryKey: 'synthetic-original-linked-memory',
      text: 'This distinct memory still refers to the source',
      kind: 'reviewed_interaction',
      provenance: {
        sourceIds: [id],
        sourceReferences: [{ id, kind: 'source_record' }],
        reviewState: 'human_reviewed',
      },
    });
    const ambiguous = await engine.remember({
      memoryKey: 'synthetic-legacy-source',
      text: 'Legacy memory without typed lineage',
      kind: 'reviewed_interaction',
      provenance: { sourceIds: [id], reviewState: 'human_reviewed' },
    });
    const before = await storage.listRecords();
    expect((await engine.recall('before')).map(row => row.id)).toContain(id);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
    const listeners = new Set<
      Parameters<
        NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
      >[0]
    >();
    jest.mocked(conversationExecutionNative).mockReturnValue({
      currentPhase: () => 'active',
      bridgeAvailable: true,
      end() {},
      begin: async () => false,
      isActive: async () => false,
      protectedDataAvailable: async () => true,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    });
    const load = () => readSavedLocalMemoryDatabase(db.database, () => true);
    expect((await load()).map(row => row.id)).toEqual(
      expect.arrayContaining([id, neighbor]),
    );
    const legacy = (await load()).find(row => row.id === ambiguous);
    expect(legacy && savedAgentMemoryDeletion(legacy)).toBeDefined();
    const route = { isCurrent: () => true, subscribe: () => () => {} };
    const pan = jest.spyOn(PanResponder, 'create');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const target =
      decision === 'unavailable' || decision === 'legacy' ? ambiguous : id;
    const visible = async () =>
      (await load())
        .filter(row => rotor || row.id === target)
        .map(row =>
          decision === 'unavailable' || (rotor && row.id === neighbor)
            ? { ...row }
            : row,
        );

    view = await render(
      <SavedMemoryBrowser
        load={visible}
        ownership={route}
        onOpenMemory={jest.fn()}
      />,
    );
    expect(
      await screen.findByTestId('saved-memory-entry-' + target),
    ).toBeVisible();
    expect(screen.getByTestId('saved-memory-swipe-' + target)).toBeVisible();
    if (rotor) {
      for (const unavailable of [ambiguous, neighbor]) {
        const row = await screen.findByTestId(
          'saved-memory-entry-' + unavailable,
        );
        expect(row.props.accessibilityActions).toBeUndefined();
        await fireEvent(row, 'accessibilityAction', {
          nativeEvent: { actionName: 'delete' },
        });
      }
      expect(alert).not.toHaveBeenCalled();
      const row = screen.getByTestId('saved-memory-entry-' + target);
      expect(row.props.accessibilityActions).toEqual([
        { name: 'delete', label: '기억 삭제' },
      ]);
      await fireEvent(row, 'accessibilityAction', {
        nativeEvent: { actionName: 'delete' },
      });
      expect(alert).toHaveBeenCalledTimes(1);
    } else {
      const event = {} as Parameters<
        NonNullable<
          Parameters<typeof PanResponder.create>[0]['onPanResponderRelease']
        >
      >[0];
      const gesture = { dx: -92, dy: 1, numberActiveTouches: 1 } as Parameters<
        NonNullable<
          Parameters<typeof PanResponder.create>[0]['onPanResponderRelease']
        >
      >[1];
      const handlers = pan.mock.calls.at(-1)![0];
      await act(() => {
        handlers.onPanResponderGrant?.(event, gesture);
        handlers.onPanResponderMove?.(event, gesture);
        handlers.onPanResponderRelease?.(event, gesture);
      });
      expect(alert).not.toHaveBeenCalled();
      expect(await load()).toHaveLength(3);
      await fireEvent.press(
        await screen.findByTestId('saved-memory-delete-' + target),
      );
    }
    expect(await load()).toHaveLength(3);
    const buttons = alert.mock.calls.at(-1)?.[2];
    const confirm = buttons?.find(
      button =>
        button.style === (decision === 'cancel' ? 'cancel' : 'destructive'),
    )?.onPress;
    if (decision === 'changed') {
      await db.database.execute(
        "UPDATE agent_memory_records SET record_json=json_set(record_json, '$.text', 'Newest synthetic revision') WHERE id=?",
        [id],
      );
    }
    if (decision === 'locked')
      await act(() => {
        for (const notify of listeners)
          notify({ kind: 'protectedData', available: false });
      });
    expect(confirm).toBeDefined();
    await act(async () => {
      await confirm?.();
    });
    expect(await records.get('source_record', source.id)).toEqual(source);
    expect(await records.get('source_record', id)).toEqual(collision);
    if (decision === 'unavailable') {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        '이 기억은 안전하게 삭제할 수 있는 항목인지 확인하지 못했어요.',
      );
      expect(await load()).toHaveLength(3);
      expect(screen.getByTestId('saved-memory-entry-' + target)).toBeVisible();
    } else if (decision === 'legacy') {
      expect(
        (await engine.recall('after fallback')).map(row => row.id),
      ).not.toContain(ambiguous);
      await storage.compact(before);
      expect((await load()).map(row => row.id)).not.toContain(ambiguous);
      expect(screen.queryByTestId('saved-memory-entry-' + target)).toBeNull();
      const retained = await db.database.execute(
        'SELECT record_json FROM agent_memory_records WHERE id=?',
        [ambiguous],
      );
      expect(JSON.parse(retained.rows[0]?.record_json as string).id).toBe(
        ambiguous,
      );
    } else if (decision === 'confirm' || decision === 'locked' || rotor) {
      // A lock notification before the press keeps the explicit deletion.
      expect(
        new Set((await engine.recall('after')).map(row => row.id)),
      ).toEqual(new Set([neighbor, ambiguous]));
      await storage.compact(before);
      expect(new Set((await load()).map(row => row.id))).toEqual(
        new Set([neighbor, ambiguous]),
      );
      expect(screen.queryByTestId('saved-memory-entry-' + target)).toBeNull();
    } else {
      const current = (await load()).find(row => row.id === id);
      expect(current?.text).toBe(
        decision === 'changed'
          ? 'Newest synthetic revision'
          : 'Synthetic reviewed memory to delete',
      );
    }
  } finally {
    await view?.unmount();
    AppState.currentState = previous;
    jest.restoreAllMocks();
    await engine?.close();
    db.close();
  }
});
