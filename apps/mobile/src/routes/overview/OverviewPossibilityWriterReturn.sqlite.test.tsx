import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as reader from '../../generatedReports/readLatestOwnedPossibility';
import { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
const unreadable = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
test.each([
  'unrelated write',
  'in-period source removal',
  'lock during write',
  'cold storage failure',
] as const)(
  'a saved Overview possibility never re-generates after %s',
  async mode => {
    const fixture = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const { newStore, database, Screen, openDatabase } =
      await openFixture(fixture);
    const protection = installProtection();
    const { send, generate } = stockSender(fixture);
    const cold = newStore();
    let unmount: (() => Promise<void>) | undefined;
    let writer: Promise<void> | undefined;
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    try {
      await database.execute(
        'CREATE TABLE synthetic_unrelated_data (value INTEGER)',
      );
      await cold.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={cold} send={send} />));
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeVisible();

      if (mode === 'cold storage failure') {
        const lease = cold.savedReportLease(cold.getSnapshot().activeId)!;
        await unmount?.();
        const reopen = newStore();
        await reopen.attachExisting(lease.id, lease.version, now);
        openDatabase.mockRejectedValue(
          new Error('Synthetic database read failure'),
        );
        try {
          ({ unmount } = await render(<Screen store={reopen} send={send} />));
          expect(
            await screen.findByText(
              '저장한 질병 가능성 보고서를 불러오지 못했어요.',
            ),
          ).toBeVisible();
          expect(screen.queryByText(answer.observations)).toBeNull();
          await act(async () => protection.protect(true));
          expect(generate).toHaveBeenCalledTimes(1);
          expect(screen.queryByText(answer.observations)).toBeNull();
        } finally {
          await unmount?.();
          unmount = undefined;
          reopen.dispose();
        }
        return;
      }

      let started!: () => void;
      const entered = new Promise<void>(resolve => {
        started = resolve;
      });
      writer = database.transaction(async tx => {
        if (mode === 'in-period source removal') {
          await tx.execute('DELETE FROM health_observations WHERE id = ?', [
            fixture.inside.id,
          ]);
        } else
          await tx.execute('INSERT INTO synthetic_unrelated_data VALUES (1)');
        started();
        await held;
      });
      await act(async () => entered);
      // An in-flight write neither hides nor re-reads the saved report.
      expect(screen.getByText(answer.observations)).toBeVisible();
      if (mode === 'lock during write') {
        await act(async () => protection.protect(false));
        await act(async () => protection.protect(true));
      }
      await act(async () => {
        release();
        await writer;
        // Product source deletion notifies after commit.
        if (mode === 'in-period source removal') notifyLocalSourceDeleted();
      });
      // #3142: deleting a row that only falls inside the cited period keeps
      // the saved report visible; it still never regenerates.
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(screen.queryByText(unreadable)).toBeNull();
      await act(async () => protection.protect(false));
      await act(async () => protection.protect(true));
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await writer;
      await unmount?.();
      cold.dispose();
      AppState.currentState = previous;
      fixture.close();
    }
  },
);

test.each(['once', 'lock', 'unconfirmed', 'deleted'] as const)(
  'cold Possibility reproof after a same-owner write: %s',
  async mode => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const protection = installProtection();
    const { newStore, Screen, database } = await openFixture(f);
    const { send, generate } = stockSender(f);
    const prior = newStore();
    const cold = newStore();
    let unmount: (() => Promise<void>) | undefined;
    let enter!: () => void;
    let release!: (value: boolean) => void;
    const entered = new Promise<void>(resolve => {
      enter = resolve;
    });
    const held = new Promise<boolean>(resolve => {
      release = resolve;
    });
    let transactions: jest.SpyInstance | undefined;
    let read: ReturnType<typeof acquireIndependentReadEpoch>;
    let physicalClose: ReturnType<
      NonNullable<typeof read>['beginPhysicalReader']
    >;
    try {
      await prior.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={prior} send={send} />));
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await unmount();
      unmount = undefined;
      await cold.attachExisting('selected', 0, now);
      const readOriginal = reader.readLatestOwnedPossibility;
      transactions = jest.spyOn(reader, 'readLatestOwnedPossibility');
      transactions.mockImplementationOnce(
        async (...args: Parameters<typeof readOriginal>) => {
          const result = await readOriginal(...args);
          enter();
          await held;
          return result;
        },
      );
      ({ unmount } = await render(<Screen store={cold} send={send} />));
      await act(async () => entered);
      expect(screen.queryByText(answer.observations)).toBeNull();
      const writer = () =>
        database.execute(
          'UPDATE conversation_artifact_sessions SET hidden=hidden WHERE id=?',
          ['selected'],
        );
      if (mode === 'unconfirmed') {
        read = acquireIndependentReadEpoch(database);
        physicalClose = read?.beginPhysicalReader();
        expect(physicalClose).toBeDefined();
        await act(async () => {
          const pending = writer();
          physicalClose?.(false);
          await expect(pending).rejects.toThrow('did not close');
          release(true);
        });
      } else if (mode === 'deleted') {
        await act(async () => {
          await database.execute('DELETE FROM health_observations WHERE id=?', [
            f.inside.id,
          ]);
          release(true);
          // Product source deletion notifies after commit.
          notifyLocalSourceDeleted();
        });
      } else {
        await act(async () => {
          const pending = writer();
          if (mode === 'lock') {
            protection.protect(false);
            protection.protect(true);
          }
          await pending;
          release(true);
        });
      }
      if (mode === 'once' || mode === 'lock')
        expect(await screen.findByText(answer.observations)).toBeVisible();
      else if (mode === 'unconfirmed') {
        // The read finished before the refused write: its committed result
        // is shown. The unconfirmed settlement is a real storage failure,
        // so the next read (here after a deletion notice) reports it.
        expect(await screen.findByText(answer.observations)).toBeVisible();
        await act(async () => notifyLocalSourceDeleted());
        expect(await screen.findByText(unreadable)).toBeVisible();
        expect(screen.queryByText(answer.observations)).toBeNull();
      } else if (mode === 'deleted') {
        // #3142: the report cites the period, not this row; deleting a row
        // inside it keeps the saved report row. Display is not asserted.
        const { rows } = await database.execute(
          "SELECT COUNT(*) AS n FROM conversation_artifacts WHERE json_type(result_json, '$.possibilityOriginal') IS NOT NULL OR json_type(result_json, '$.possibilityOverviewOriginal') IS NOT NULL",
        );
        expect(Number(rows[0]?.n)).toBeGreaterThan(0);
        expect(
          screen.queryByText(
            '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
          ),
        ).toBeNull();
      } else {
        expect(
          await screen.findByText(
            '저장한 질병 가능성 보고서를 불러오지 못했어요.',
          ),
        ).toBeVisible();
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(
          screen.queryByTestId('generated-report-source-citation-0'),
        ).toBeNull();
      }
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      release(true);
      transactions?.mockRestore();
      physicalClose?.(true);
      read?.dispose();
      await unmount?.();
      prior.dispose();
      cold.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);
