import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import '../testSupport/mockHistoricalMemoryDetail';
import { openOwnedHistoricalMemoryFixture as historicalMemoryFixture } from '../testSupport/ownedHistoricalMemoryFixture';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { resumeStatementMemoryAfterRead } from '../resumeStatementMemoryAfterRead';
import {
  checkProtection,
  nativeListeners,
  resetHistoricalProtectionMock,
} from '../testSupport/historicalMemoryFixture';
import { createNavigationController } from '../../navigation/navigationController';
beforeEach(resetHistoricalProtectionMock);
test.each(['warm connection witness denied', 'witness denied after read'])(
  'an app-side protection witness does not withhold the selected body: %s',
  async scenario => {
    const file = await historicalMemoryFixture();
    if (scenario === 'warm connection witness denied')
      checkProtection.mockResolvedValue(false);
    else checkProtection.mockResolvedValueOnce(true).mockResolvedValue(false);
    try {
      const view = await render(<SavedMemoryDetail memoryId={file.id} />);
      try {
        expect(
          (await screen.findByTestId('saved-memory-verbatim')).props.children,
        ).toBe(file.retained.text);
        expect(checkProtection).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      file.close();
    }
  },
);

test('a native lock notification keeps an already-open historical snapshot', async () => {
  const file = await historicalMemoryFixture();
  try {
    const view = await render(<SavedMemoryDetail memoryId={file.id} />);
    try {
      expect(await screen.findByTestId('saved-memory-verbatim')).toBeTruthy();
      await act(async () => {
        nativeListeners.forEach(listener =>
          listener({ kind: 'protectedData', available: false }),
        );
      });
      expect(AppState.currentState).toBe('active');
      expect(screen.getByTestId('saved-memory-verbatim')).toBeTruthy();
    } finally {
      await view.unmount();
    }
  } finally {
    file.close();
  }
});

test('controller Back revokes a selected historical body before focus changes', async () => {
  const file = await historicalMemoryFixture();
  const controller = createNavigationController<'root' | 'detail'>('root');
  const route = controller.push('detail')!;
  controller.registerLeaveGuard(route.key, async () => true);
  const ownership = {
    isCurrent() {
      const snapshot = controller.getSnapshot();
      return (
        !snapshot.isTransitioning && snapshot.currentRoute.key === route.key
      );
    },
    subscribe: controller.subscribe,
  };
  // Hold delivery of the selected detail's snapshot after SQLite releases it.
  let entered!: () => void;
  const reached = new Promise<void>(resolve => {
    entered = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  const transact = file.db.transaction.bind(file.db);
  file.db.transaction = async operation => {
    let snapshot = false;
    await transact(tx =>
      operation(
        Object.assign(Object.create(tx), {
          execute(query: string, parameters?: unknown[]) {
            if (query.includes('memory_parent_quarantine q')) snapshot = true;
            return tx.execute(query, parameters as never);
          },
        }),
      ),
    );
    if (snapshot) {
      entered();
      await held;
    }
  };
  try {
    const view = await render(
      <SavedMemoryDetail memoryId={file.id} ownership={ownership} />,
    );
    try {
      await reached;
      await act(async () => {
        expect(await controller.requestBack()).toBe(true);
        release();
      });
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
      expect(screen.queryByTestId('saved-memory-verbatim')).toBeNull();
      expect(resumeStatementMemoryAfterRead).not.toHaveBeenCalled();
    } finally {
      release();
      await view.unmount();
    }
  } finally {
    file.close();
  }
});
