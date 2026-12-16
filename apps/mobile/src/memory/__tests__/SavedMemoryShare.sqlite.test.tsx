import {
  draft,
  mountSavedMemoryShareBrowser as mount,
} from '../testSupport/savedMemoryShareBrowser';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createManualHistoryRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { deferred } from '../../../test-support/deferred';
import { savedMemoryShareRevision } from '../../storage/savedMemoryShareRevision';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';

it('shares the exact correction only on a tap, permits a cancelled retry and keeps Delete and navigation independent', () =>
  withMigratedDatabase(async ({ database }) => {
    const f = await mount(database);
    const stamp = await savedMemoryShareRevision(database);
    expect(f.eligible).toHaveBeenCalledWith([f.selected.id], stamp);
    for (const id of [
      'generated-report:report',
      'conversation-answer:answer',
      'projection',
      'historical',
      'quarantined',
    ])
      expect(
        screen.getByTestId('saved-memory-swipe-' + id).props.materialActions,
      ).toHaveLength(1);
    expect(f.surface().props.materialActions).toEqual([
      expect.objectContaining({
        label: '기억 공유',
        symbol: 'square.and.arrow.up',
        tone: 'primary',
        iconOnly: true,
      }),
      expect.objectContaining({
        label: '기억 삭제',
        symbol: 'trash',
        tone: 'destructive',
        iconOnly: true,
      }),
    ]);
    await fireEvent(f.surface(), 'materialSwipeReveal', {
      nativeEvent: { revealed: true },
    });
    expect(f.surface().props.materialRevealed).toBe(true);
    const other = screen.getByTestId(
      'saved-memory-swipe-generated-report:report',
    );
    await fireEvent(other, 'materialSwipeReveal', {
      nativeEvent: { revealed: true },
    });
    expect(other.props.materialRevealed).toBe(true);
    expect(f.surface().props.materialRevealed).toBe(false);
    await fireEvent(f.surface(), 'materialSwipeReveal', {
      nativeEvent: { revealed: true },
    });
    expect(other.props.materialRevealed).toBe(false);
    await f.press('delete', 0);
    await f.press('share', 1);
    expect(f.alert).not.toHaveBeenCalled();
    expect(f.capture).not.toHaveBeenCalled();
    await f.press('share');
    await waitFor(() => expect(f.retire).toHaveBeenCalledTimes(1));
    expect(f.capture).toHaveBeenCalledWith(
      f.selected.id,
      stamp,
      expect.any(String),
    );
    const digest = require('node:crypto')
      .createHash('sha256')
      .update(draft.title + '\n' + f.selected.details)
      .digest('hex');
    expect(f.present).toHaveBeenCalledWith('ticket', digest);
    expect(f.row().props.accessibilityActions).toEqual([
      { name: 'share', label: '기억 공유' },
      { name: 'delete', label: '기억 삭제' },
    ]);
    await fireEvent(f.row(), 'accessibilityAction', {
      nativeEvent: { actionName: 'share' },
    });
    await waitFor(() => expect(f.present).toHaveBeenCalledTimes(2));
    expect(f.genericShare).not.toHaveBeenCalled();
    expect(f.alert).not.toHaveBeenCalled();
    await f.press('delete', 1);
    expect(f.alert).toHaveBeenCalledTimes(1);
    await act(() =>
      f.alert.mock.calls[0]?.[2]
        ?.find(button => button.style === 'cancel')
        ?.onPress?.(),
    );
    expect(await f.history.list()).toEqual([f.selected]);
    await fireEvent.press(f.row());
    expect(f.open).toHaveBeenCalledWith(f.id, expect.any(Function));
  }));

test.each(['correction', 'deletion', 'replacement', 'unavailable'] as const)(
  'the selected Memory is re-read after capture: %s',
  action =>
    withMigratedDatabase(async ({ database }) => {
      const f = await mount(database);
      if (action === 'correction')
        await f.history.correct(f.selected.id, draft);
      if (action === 'deletion') await f.history.delete(f.selected.id);
      if (action === 'replacement')
        await database.execute(
          "UPDATE manual_history_entries SET payload_json=json_set(payload_json,'$.details','replacement') WHERE id=?",
          [f.selected.id],
        );
      if (action === 'unavailable') f.capture.mockResolvedValue('');
      await f.press('share');
      await screen.findByRole('alert');
      expect(f.present).not.toHaveBeenCalled();
      expect(f.genericShare).not.toHaveBeenCalled();
    }),
);

test.each(['route', 'visibility', 'detach', 'detail'] as const)(
  'synchronously retires an open ticket on %s, without exporting to another owner',
  action =>
    withMigratedDatabase(async ({ database }) => {
      const f = await mount(database);
      const done = deferred<string>();
      f.present.mockReturnValue(done.promise);
      await f.press('share');
      await waitFor(() => expect(f.present).toHaveBeenCalledTimes(1));
      expect(f.row().props.accessibilityActions).toBeUndefined();
      if (action === 'detach') await f.view.unmount();
      if (action === 'detail') await fireEvent.press(f.row());
      if (action === 'route') await act(f.leave);
      if (action === 'visibility')
        await act(() => notifyConversationVisibilityChanged());
      expect(f.retire).toHaveBeenCalledWith('ticket');
      await act(() => done.resolve('unavailable'));
      expect(f.retire).toHaveBeenCalledTimes(1);
      expect(f.alert).not.toHaveBeenCalled();
      expect(f.genericShare).not.toHaveBeenCalled();
    }),
);

test.each(['denied', 'missing', 'detached'] as const)(
  'no Share action or generic fallback when native authority is %s',
  mode =>
    withMigratedDatabase(async ({ database }) => {
      const f = await mount(database, mode);
      if (mode === 'denied')
        await waitFor(() => expect(f.eligible).toHaveBeenCalledTimes(1));
      else expect(f.eligible).not.toHaveBeenCalled();
      expect(
        f
          .surface()
          .props.materialActions.map((item: { label: string }) => item.label),
      ).toEqual(['기억 삭제']);
      await f.press('share');
      await fireEvent(f.row(), 'accessibilityAction', {
        nativeEvent: { actionName: 'share' },
      });
      expect(f.capture).not.toHaveBeenCalled();
      expect(f.genericShare).not.toHaveBeenCalled();
      expect(f.alert).not.toHaveBeenCalled();
    }),
);

test.each(['route', 'database'] as const)(
  'a delayed row capture cannot outlive the %s that selected it',
  owner =>
    withMigratedDatabase(async ({ database }) => {
      const f = await mount(database);
      const captured = deferred<string>();
      f.capture.mockReturnValue(captured.promise);
      await f.press('share');
      await waitFor(() => expect(f.capture).toHaveBeenCalledTimes(1));
      if (owner === 'route') await act(f.leave);
      else
        jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
      await act(() => captured.resolve('late'));
      expect(f.retire).toHaveBeenCalledWith('late');
      expect(f.present).not.toHaveBeenCalled();
    }),
);

it('retires the tap on departure, keeps the same visible list through lock and allows a fresh tap', () =>
  withMigratedDatabase(async ({ database }) => {
    const app = captureDisplayTransitions();
    try {
      const f = await mount(database);
      const original = f.row();
      const done = deferred<string>();
      f.present.mockReturnValueOnce(done.promise);
      await f.press('share');
      await waitFor(() => expect(f.present).toHaveBeenCalledTimes(1));
      await exerciseDisplayTransitions(app, () => {
        expect(f.retire).toHaveBeenCalledTimes(1);
        expect(f.row()).toBe(original);
        expect(f.row()).toBeVisible();
        expect(f.eligible).toHaveBeenCalledTimes(1);
      });
      await act(() => done.resolve('unavailable'));
      expect(screen.queryByRole('alert')).toBeNull();
      f.capture.mockResolvedValueOnce('fresh');
      f.present.mockResolvedValueOnce('completed');
      await f.press('share');
      await waitFor(() => expect(f.retire).toHaveBeenCalledWith('fresh'));
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      app.restore();
    }
  }));

it('admits only mounted pages and preserves the first attachment when loading more', () =>
  withMigratedDatabase(async ({ database }) => {
    const older = createManualHistoryRepository(database, {
      clock: () => '2015-01-01T00:00:00Z',
    });
    for (let i = 0; i < 20; i++)
      await older.create({ ...draft, details: 'Older entry ' + i });
    const f = await mount(database);
    const retained = f.row();
    expect(f.eligible).toHaveBeenCalledTimes(1);
    expect(f.eligible.mock.calls[0][0].length).toBeLessThanOrEqual(20);
    await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(f.eligible).toHaveBeenCalledTimes(2));
    const ids = f.eligible.mock.calls.flatMap(([page]) => page);
    expect(ids).toHaveLength(21);
    expect(new Set(ids).size).toBe(21);
    expect(f.row()).toBe(retained);
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.present).not.toHaveBeenCalled();
  }));
