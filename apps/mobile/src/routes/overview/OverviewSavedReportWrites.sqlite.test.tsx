import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import * as possibilityRead from '../../generatedReports/readLatestOwnedPossibility';
import { measureWritesResponsiveness } from './testSupport/hostResponsiveness';
import type { SqlDatabase } from '@orot/storage';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
// Synthetic stand-in for conversation, tool-call and import persistence.
const unrelatedWrites = 20;

const writeUnrelated =
  (database: Pick<SqlDatabase, 'transaction'>) => (value: number) =>
    database.transaction(async tx => {
      await tx.execute('INSERT INTO synthetic_unrelated VALUES (?)', [value]);
    });

function routeOwnership() {
  let current = true;
  const listeners = new Set<() => void>();
  return {
    ownership: {
      isCurrent: () => current,
      isRetained: () => true,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    cover(next: boolean) {
      current = !next;
      listeners.forEach(listener => listener());
    },
  };
}

test.each(['unrelated writes', 'covered route store change'] as const)(
  'a displayed saved Possibility stays readable through %s',
  async mode => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { newStore, Screen, database } = await openFixture(f);
    const { send, generate } = stockSender(f);
    const prior = newStore();
    const cold = newStore();
    const reads = jest.spyOn(possibilityRead, 'readLatestOwnedPossibility');
    let unmount: (() => Promise<void>) | undefined;
    try {
      await prior.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={prior} send={send} />));
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await unmount();
      await database.execute('CREATE TABLE synthetic_unrelated (v INTEGER)');
      await cold.attachExisting('selected', 0, now);
      const route = routeOwnership();
      ({ unmount } = await render(
        <Screen
          store={cold}
          send={send}
          ownership={route.ownership as never}
        />,
      ));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      reads.mockClear();
      if (mode === 'unrelated writes') {
        const sample = await measureWritesResponsiveness(
          unrelatedWrites,
          writeUnrelated(database),
        );
        console.info('Possibility responsiveness', {
          ...sample,
          reads: reads.mock.calls.length,
        });
      } else {
        // Another tab covers At a Glance while the conversation store changes.
        await act(async () => {
          route.cover(true);
          cold.setDraft(cold.getSnapshot().activeId, 'synthetic draft');
        });
        await act(async () => route.cover(false));
      }
      expect(screen.getByText(answer.observations)).toBeVisible();
      expect(screen.queryByText(possibilityError)).toBeNull();
      // Committed writes are not a display signal: no re-read.
      expect(reads).not.toHaveBeenCalled();
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
      await unmount?.();
      prior.dispose();
      cold.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);
