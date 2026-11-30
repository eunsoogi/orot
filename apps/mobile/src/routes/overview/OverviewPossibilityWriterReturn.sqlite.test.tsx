import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');

test.each([
  'unrelated write',
  'source removal',
  'lock during write',
  'cold denied probe',
] as const)(
  'a saved Overview possibility never re-generates after %s',
  async mode => {
    const fixture = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const { newStore, database, Screen } = await openFixture(fixture);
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

      if (mode === 'cold denied probe') {
        const lease = cold.savedReportLease(cold.getSnapshot().activeId)!;
        await unmount?.();
        const reopen = newStore();
        await reopen.attachExisting(lease.id, lease.version, now);
        protection.probe.mockResolvedValue(false);
        try {
          ({ unmount } = await render(<Screen store={reopen} send={send} />));
          expect(
            await screen.findByText(
              '저장한 질병 가능성 보고서를 불러오지 못했어요.',
            ),
          ).toBeVisible();
          expect(screen.queryByText(answer.observations)).toBeNull();
          protection.probe.mockResolvedValue(true);
          await act(async () => protection.protect(true));
          expect(generate).toHaveBeenCalledTimes(1);
          expect(await screen.findByText(answer.observations)).toBeVisible();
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
        if (mode === 'source removal') {
          await tx.execute('DELETE FROM health_observations WHERE id = ?', [
            fixture.inside.id,
          ]);
        } else
          await tx.execute('INSERT INTO synthetic_unrelated_data VALUES (1)');
        started();
        await held;
      });
      await act(async () => entered);
      expect(screen.queryByText(answer.observations)).toBeNull();
      if (mode === 'lock during write') {
        await act(async () => protection.protect(false));
        await act(async () => protection.protect(true));
      }
      await act(async () => {
        release();
        await writer;
      });
      if (mode === 'unrelated write') {
        expect(await screen.findByText(answer.observations)).toBeVisible();
        await act(async () => protection.protect(false));
        await act(async () => protection.protect(true));
      } else {
        expect(
          await screen.findByText(
            '저장한 질병 가능성 보고서를 불러오지 못했어요.',
          ),
        ).toBeVisible();
      }
      expect(screen.queryByText(answer.observations)).toBeNull();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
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
