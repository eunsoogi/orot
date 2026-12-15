import { deferred as hold } from '../../../test-support/deferred';
import { Detail, harness } from '../testSupport/pendingReportDetail';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { GeneratedReportDetail } from '../types';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';

test.each(['inactive-only', 'background'] as const)(
  'keeps the same saved Daily Report after %s without reading again',
  async mode => {
    const fixture = harness();
    fixture.read.mockResolvedValueOnce({ paragraphs: ['first report'] });
    const view = await render(<Detail />);
    try {
      const body = await screen.findByText('first report');
      await fixture.phase('inactive');
      if (mode === 'background') await fixture.phase('background');
      expect(screen.getByText('first report')).toBe(body);
      await fixture.phase('active');
      expect(screen.getByText('first report')).toBe(body);
      expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(false);
      expect(fixture.read).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      fixture.restore();
    }
  },
);

test.each([
  ['actual source deletion', notifyLocalSourceDeleted],
  ['actual local clear', notifyLocalDataCleared],
] as const)(
  '%s does not expose old protected material',
  async (_name, revoke) => {
    const fixture = harness();
    const old = hold<GeneratedReportDetail>();
    fixture.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(null);
    const view = await render(<Detail />);
    try {
      await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));
      await fixture.phase('background');
      expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(false);
      await act(() => revoke());
      expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(true);
      await fixture.phase('active');
      await act(() =>
        old.resolve({ paragraphs: ['late cancelled protected report'] }),
      );
      expect(
        await screen.findByText('현재 열 수 없는 자료예요.'),
      ).toBeVisible();
      expect(screen.queryByText('late cancelled protected report')).toBeNull();
      // A source deletion rereads once on return and finds no report; a data
      // clear retires the selection without reading.
      expect(fixture.read).toHaveBeenCalledTimes(
        revoke === notifyLocalSourceDeleted ? 2 : 1,
      );
    } finally {
      await view.unmount();
      fixture.restore();
    }
  },
);

test('a route that loses ownership while suspended cannot renew on a later active event', async () => {
  const fixture = harness();
  fixture.read.mockResolvedValue({ paragraphs: ['prior synthetic body'] });
  let owned = true;
  // The controller notifies every subscriber, including access and removal.
  const listeners = new Set<() => void>();
  const ownership = {
    isCurrent: () => owned,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const view = await render(<Detail ownership={ownership} />);
  try {
    await screen.findByText('prior synthetic body');
    await fixture.phase('background');
    await act(() => {
      owned = false;
      listeners.forEach(listener => listener());
      owned = true;
      listeners.forEach(listener => listener());
    });
    await fixture.phase('active');
    expect(await screen.findByText('현재 열 수 없는 자료예요.')).toBeVisible();
    expect(screen.queryByText('prior synthetic body')).toBeNull();
    expect(fixture.read).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    fixture.restore();
  }
});
