import { useMemo } from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createBoundReadResultWitness } from '../../storage/boundReadResultWitness';
import { settleRecentPublication } from '../../storage/settledRecentPublication';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { RecentMaterialReadyLease } from '../../generatedReports/certifiedRecentMaterialPage';
import { useRecentSavedMaterial } from '../useRecentSavedMaterial';
import { useSettledRecentPaint } from '../useSettledRecentPaint';
import {
  holdRecentTestPage,
  recentTestExecution,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

type Row = Readonly<{ key: string; createdAt: string }>;
const mediaRow = { key: 'synthetic-media', createdAt: '2026-12-01' };
const materialRow = { key: 'synthetic-material', createdAt: '2026-12-01' };
const originalPaint = { rows: [mediaRow, materialRow] } as const;
test('retained Records cover reuses a certified pair, not its old cursor', async () => {
  const oldPhase = AppState.currentState;
  AppState.currentState = 'active';
  const phases = new Set<(phase: AppStateStatus) => void>();
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((name, callback) => {
      if (name === 'change') phases.add(callback);
      return { remove: () => phases.delete(callback) };
    });
  const backing = openOpSqliteFileQueue();
  const writer = openSqliteTestDatabase(backing.filename);
  const transaction = jest.fn(
    backing.database.transaction.bind(backing.database),
  );
  const database = guardedNativeDatabase<SqlDatabase>({
    execute: (sql, binds) => backing.database.execute(sql, binds),
    transaction: transaction as SqlDatabase['transaction'],
  });
  let visible = true;
  let epoch = 0;
  let ready: RecentMaterialReadyLease | undefined;
  const tabEvents = new Set<() => void>();
  const sourceEvents = new Set<() => void>();
  const subscribe = (events: Set<() => void>) => (listener: () => void) => {
    events.add(listener);
    return () => {
      events.delete(listener);
    };
  };
  const tab = {
    capture() {
      const captured = epoch;
      return () => visible && captured === epoch;
    },
    subscribe: subscribe(tabEvents),
  };
  const changes = subscribe(sourceEvents);
  const ownedChanges = (_current: () => boolean, invalidate: () => void) =>
    changes(invalidate);
  const paintOwner = { database, isCurrent: () => true };
  const admit = () => {
    const lease: RecentMaterialReadyLease = {
      database,
      isCurrent: () => ready === lease && AppState.currentState === 'active',
    };
    ready = lease;
  };
  const phase = (next: AppStateStatus) => {
    AppState.currentState = next;
    for (const listener of [...phases]) listener(next);
  };
  const proof = jest.fn(async () => AppState.currentState === 'active');
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...recentTestExecution,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: proof,
  });
  const page = (role: 'media' | 'material') =>
    jest.fn(async () => {
      const { rows } = await database.execute(
        'SELECT id FROM test_records_warm_selection WHERE role = ?',
        [role],
      );
      return rows.map(entry => ({
        key: String(entry.id),
        createdAt: '2026-12-01',
      }));
    });
  const media = page('media');
  const material = page('material');
  const capture = holdRecentTestPage<void>();
  let current!: ReturnType<typeof useSettledRecentPaint<typeof originalPaint>>;
  let mediaStream!: ReturnType<typeof useRecentSavedMaterial<Row>>;
  function TestRoute() {
    current = useSettledRecentPaint(
      true,
      undefined,
      tab,
      paintOwner,
      ready,
      visible,
    );
    const port = (publish: typeof current.publishMedia) => ({
      blocked: current.blocked,
      publish,
      settledOwner: paintOwner.isCurrent,
    });
    mediaStream = useRecentSavedMaterial(
      visible && !!ready,
      undefined,
      media,
      false,
      true,
      tab,
      changes,
      true,
      undefined,
      port(current.publishMedia),
    );
    const lease = ready;
    const scopedMaterial = useMemo(
      () =>
        Object.assign(() => material(), {
          sourceIsCurrent: () => lease?.isCurrent() === true,
        }),
      [lease],
    );
    useRecentSavedMaterial(
      visible && !!ready,
      undefined,
      scopedMaterial,
      false,
      true,
      tab,
      changes,
      true,
      ownedChanges,
      port(current.publishMaterial),
    );
    capture.resolve();
    return null;
  }
  const issue = async (role: 'media' | 'material', row: Row) => {
    const witness = createBoundReadResultWitness(database, () => true, {
      requireSettledOwner: true,
    });
    if (!witness) throw new Error('Synthetic Records witness is unavailable');
    let receipt: ReturnType<typeof settleRecentPublication>;
    try {
      await database.transaction(async tx => {
        await witness.sample(tx);
        receipt = settleRecentPublication(
          database,
          witness,
          role,
          [row],
          false,
          paintOwner.isCurrent,
        );
      });
      return receipt;
    } finally {
      witness.dispose();
    }
  };
  try {
    await database.execute(
      'CREATE TABLE test_records_warm_selection (id TEXT, role TEXT)',
    );
    await database.execute(
      'INSERT INTO test_records_warm_selection VALUES (?, ?), (?, ?)',
      [mediaRow.key, 'media', materialRow.key, 'material'],
    );
    admit();
    const screen = await render(<TestRoute />);
    try {
      await capture.promise;
      await waitFor(() => {
        expect(mediaStream.rows).toEqual([mediaRow]);
        expect(material).toHaveBeenCalledTimes(1);
      });
      const mediaReceipt = await issue('media', mediaRow);
      const materialReceipt = await issue('material', materialRow);
      expect([mediaReceipt, materialReceipt]).not.toContain(undefined);
      await act(async () => {
        current.publishMedia(mediaReceipt);
        current.publishMaterial(materialReceipt);
        current.recordPaint(originalPaint, true, [mediaRow], [materialRow]);
      });
      proof.mockClear();
      transaction.mockClear();
      // Replacing the read lease is not a source mutation or an AppState event.
      await act(async () => {
        admit();
        await screen.rerender(<TestRoute />);
      });
      expect(material).toHaveBeenCalledTimes(1);
      expect(media).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(current.warm).toBe(originalPaint));
      const switchTab = (next: boolean) =>
        act(async () => {
          visible = next;
          epoch++;
          for (const listener of [...tabEvents]) listener();
          await screen.rerender(<TestRoute />);
        });
      await switchTab(false);
      expect(current.warm).toBeUndefined();
      await switchTab(true);
      await waitFor(() => expect(current.warm).toBe(originalPaint));
      expect(media).toHaveBeenCalledTimes(1);
      expect(material).toHaveBeenCalledTimes(1);
      await act(async () => {
        ready = undefined;
        phase('background');
        await screen.rerender(<TestRoute />);
      });
      await act(async () => phase('active'));
      expect(current.warm).toBeUndefined();
      await act(async () => {
        admit();
        await screen.rerender(<TestRoute />);
      });
      await waitFor(() => expect(current.warm).toBe(originalPaint));
      expect(media).toHaveBeenCalledTimes(1);
      expect(material).toHaveBeenCalledTimes(1);
      expect(proof).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
      const oldAction = current.reproveWarm;
      await switchTab(false);
      await expect(oldAction?.()).resolves.toBe(false);
      await switchTab(true);
      await waitFor(() => expect(current.warm).toBe(originalPaint));
      await act(async () => {
        ready = undefined;
        phase('background');
        await screen.rerender(<TestRoute />);
        await writer.database.execute(
          'DELETE FROM test_records_warm_selection WHERE id = ?',
          [mediaRow.key],
        );
        // The app's supported deletion path emits after the actual commit.
        notifyLocalSourceDeleted();
      });
      await act(async () => {
        phase('active');
        admit();
        await screen.rerender(<TestRoute />);
      });
      await waitFor(() => {
        expect(media).toHaveBeenCalledTimes(2);
        expect(mediaStream.state).toBe('ready');
        expect(mediaStream.rows).toEqual([]);
      });
      expect(current.warm).toBeUndefined();
    } finally {
      await screen.unmount();
    }
  } finally {
    appState.mockRestore();
    AppState.currentState = oldPhase;
    writer.close();
    await backing.close();
  }
});
