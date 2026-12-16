import { useLayoutEffect, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, ScrollView } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { savedMemoryCommitFixture } from '../../routes/testSupport/savedMemoryCommitFixture';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { bindSavedMemoryDatabase } from '../savedMemoryReturn';

function captureFrames() {
  const frames = new Map<number, Parameters<typeof requestAnimationFrame>[0]>();
  let next = 0;
  const raf = jest
    .spyOn(globalThis, 'requestAnimationFrame')
    .mockImplementation(callback => {
      frames.set(++next, callback);
      return next;
    });
  const cancel = jest
    .spyOn(globalThis, 'cancelAnimationFrame')
    .mockImplementation(frame => {
      if (typeof frame === 'number') frames.delete(frame);
    });
  const scroll = jest
    .spyOn(ScrollView.prototype, 'scrollTo')
    .mockImplementation(() => {});
  const deliver = () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(callback => callback(0));
  };
  return {
    scroll,
    deliver,
    async flush() {
      await act(async () => deliver());
    },
    restore() {
      raf.mockRestore();
      cancel.mockRestore();
      scroll.mockRestore();
    },
  };
}

async function setOffset(y: number) {
  await fireEvent.scroll(screen.getByTestId('navigation-route-scroll'), {
    nativeEvent: { contentOffset: { x: 0, y } },
  });
}

function NativeCommitProbe({
  children,
  deliver,
}: {
  children: ReactNode;
  deliver?: () => void;
}) {
  useLayoutEffect(() => deliver?.(), [deliver]);
  return children;
}

test.each([
  ['native-first', 'database'],
  ['logical-first', 'route'],
  ['native-first', 'loader'],
] as const)(
  'both focus orders restore the same page, not stale Back frames: %s %s',
  async (order, replacementKind) => {
    AppState.currentState = 'active';
    const first = savedMemoryCommitFixture();
    const replacement = savedMemoryCommitFixture();
    let database = first;
    const phases = new Set<Parameters<typeof AppState.addEventListener>[1]>();
    const app = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        phases.add(listener);
        return {
          remove: () => {
            phases.delete(listener);
          },
        };
      });
    const phase = async (value: 'active' | 'inactive') =>
      act(async () => {
        AppState.currentState = value;
        for (const listener of phases) listener(value);
      });
    const frames = captureFrames();
    const listeners = new Set<() => void>();
    let current = true;
    let retained = true;
    const owner = {
      isCurrent: () => current,
      isRetained: () => retained,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const successor = {
      ...owner,
      isCurrent: () => true,
      isRetained: () => true,
    };
    const logical = async (active: boolean) => {
      current = active;
      await act(async () => listeners.forEach(listener => listener()));
    };
    const load = jest.fn(async () => {
      const witness = database;
      const rows = await witness.read();
      bindSavedMemoryDatabase(rows, () => witness === database);
      return rows;
    });
    const open = jest.fn();
    const jsx = (
      active = true,
      ownership = owner,
      reader: () => ReturnType<typeof load> = load,
      deliver?: () => void,
    ) => (
      <NativeCommitProbe deliver={deliver}>
        <NavigationRouteScrollView>
          <SavedMemoryBrowser
            active={active}
            load={reader}
            onOpenMemory={open}
            ownership={ownership}
          />
        </NavigationRouteScrollView>
      </NativeCommitProbe>
    );
    const tail = 'saved-memory-entry-row-19';
    const press = () => fireEvent.press(screen.getByTestId(tail));
    try {
      await first.seed();
      for (let index = 0; index < 20; index++)
        await first.append('row-' + String(index).padStart(2, '0'));
      const view = await render(jsx());
      expect(
        await screen.findByTestId('saved-memory-entry-review-first'),
      ).toBeTruthy();
      expect(screen.queryByTestId(tail)).toBeNull();
      await fireEvent.press(await screen.findByText('더 보기'));
      await setOffset(425);
      await press();
      await logical(false);
      await view.rerender(jsx(false));
      if (order === 'native-first') {
        await view.rerender(jsx());
        expect(screen.getByTestId(tail)).toBeTruthy();
        await press();
        expect(open).toHaveBeenCalledTimes(1);
        await frames.flush();
        expect(frames.scroll).not.toHaveBeenCalled();
        await logical(true);
      } else {
        await logical(true);
        await frames.flush();
        expect(frames.scroll).not.toHaveBeenCalled();
        await view.rerender(jsx());
      }
      await frames.flush();
      expect(frames.scroll.mock.calls).toEqual([
        [{ x: 0, y: 425, animated: false }],
      ]);
      expect(load).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(tail)).toBeTruthy();

      const queueBack = async () => {
        await logical(false);
        await view.rerender(jsx(false));
        await logical(true);
        await view.rerender(jsx());
      };
      // A second detail can open before the original Back frame runs.
      frames.scroll.mockClear();
      await setOffset(500);
      await press();
      await queueBack();
      await setOffset(815);
      await press();
      await queueBack();
      await frames.flush();
      expect(frames.scroll.mock.calls).toEqual([
        [{ x: 0, y: 815, animated: false }],
      ]);

      // Losing foreground clears only the queued command, not admitted rows.
      frames.scroll.mockClear();
      await setOffset(680);
      await press();
      await queueBack();
      await phase('inactive');
      await frames.flush();
      expect(screen.getByTestId(tail)).toBeTruthy();
      expect(frames.scroll).not.toHaveBeenCalled();
      await phase('active');
      await frames.flush();
      expect(frames.scroll.mock.calls).toEqual([
        [{ x: 0, y: 680, animated: false }],
      ]);

      // The list is still the same native host when the database or route is retired.
      frames.scroll.mockClear();
      await press();
      await queueBack();
      if (replacementKind === 'database') {
        database = replacement;
        await view.rerender(jsx());
      } else if (replacementKind === 'route') {
        retained = false;
        await logical(false);
        await view.rerender(jsx(true, successor));
      } else {
        // Same route/DB, but the committed loader changed. Deliver the queued
        // frame in layout, before the old hook's passive cleanup can retire it.
        await view.rerender(jsx(true, owner, () => load(), frames.deliver));
      }
      await frames.flush();
      if (replacementKind === 'database')
        expect(screen.queryByTestId(tail)).toBeNull();
      else expect(load).toHaveBeenCalledTimes(2);
      expect(frames.scroll).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      frames.restore();
      app.mockRestore();
      first.stop();
      first.f.close();
      replacement.stop();
      replacement.f.close();
    }
  },
);
