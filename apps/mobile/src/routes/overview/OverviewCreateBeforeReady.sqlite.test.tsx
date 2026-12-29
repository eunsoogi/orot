import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { overviewModelRecheck } from './overviewModelRecheck';
import { createWidgets as widgets } from './testSupport/overviewCreateBeforeReadyFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

registerOverviewNativeSceneFixture();
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** The create action of every commit, from the first frame on. */
const mockDrawn: { disabled?: boolean; reason?: string }[] = [];
jest.mock('./OverviewArtifactCreateAction', () => {
  const actual = jest.requireActual('./OverviewArtifactCreateAction');
  return {
    OverviewArtifactCreateAction: (
      props: React.ComponentProps<typeof actual.OverviewArtifactCreateAction>,
    ) => {
      mockDrawn.push({
        disabled: Boolean(props.disabled),
        reason: props.blocked?.reason,
      });
      return actual.OverviewArtifactCreateAction(props);
    },
  };
});

const pending = { modelSelectionPending: true };
const settle = (ms = 100) =>
  act(async () => new Promise(resolve => setTimeout(resolve, ms)));

describe.each(Object.keys(widgets) as (keyof typeof widgets)[])('%s', name => {
  async function open() {
    mockDrawn.length = 0;
    const widget = await widgets[name](pending);
    const view = await render(widget.view(true));
    await settle();
    const known =
      'storedRead' in widget
        ? mockDrawn.slice(mockDrawn.findIndex(action => !action.disabled))
        : mockDrawn;
    expect(known.length).toBeGreaterThan(0);
    expect(known.filter(action => action.disabled)).toEqual([]);
    const button = () => screen.getByTestId(widget.button);
    const expectBusy = (busy: boolean) =>
      expect(button()).toHaveProp(
        'accessibilityState',
        expect.objectContaining({ busy, disabled: busy }),
      );
    // Nothing is known against a creation, so the action looks as usual.
    expectBusy(false);
    expect(screen.queryByTestId(`${widget.button}-blocked`)).toBeNull();
    await fireEvent.press(button());
    expectBusy(true);
    await fireEvent.press(button());
    await settle();
    expect(widget.sent).not.toHaveBeenCalled();
    return {
      ...widget,
      view,
      element: widget.view,
      expectBusy,
      async finish() {
        await view.unmount();
        widget.close();
      },
    };
  }

  test('a press before the conversation is ready starts exactly one creation', async () => {
    const f = await open();
    try {
      await f.live.become({});
      await settle();
      expect(f.sent).toHaveBeenCalledTimes(1);
      await settle();
      expect(f.sent).toHaveBeenCalledTimes(1);
    } finally {
      await f.finish();
    }
  });

  test('a reason that becomes known after the press creates nothing', async () => {
    const f = await open();
    try {
      await f.live.become({ modelSelectionFailed: true });
      expect(screen.getByTestId(f.button)).toBeDisabled();
      expect(
        screen.getByText(t('overview.widget.blocked.model')),
      ).toBeVisible();
      await f.live.become({});
      await settle();
      expect(f.sent).not.toHaveBeenCalled();
      f.expectBusy(false);
    } finally {
      await f.finish();
    }
  });

  test('a failed model that is checked again is no reason until that check ends', async () => {
    const f = await open();
    const recheck = overviewModelRecheck(f.live.store);
    try {
      mockDrawn.length = 0;
      await act(async () => recheck.set(true));
      await f.live.become({ modelSelectionFailed: true });
      f.expectBusy(true);
      expect(mockDrawn.filter(action => action.reason)).toEqual([]);
      await act(async () => recheck.set(false));
      expect(screen.getByTestId(f.button)).toBeDisabled();
      expect(
        screen.getByText(t('overview.widget.blocked.model')),
      ).toBeVisible();
      expect(f.sent).not.toHaveBeenCalled();
    } finally {
      await f.finish();
    }
  });

  test('a conversation that is never ready ends the press with the failure line', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    const f = await open();
    try {
      await act(async () => jest.advanceTimersByTime(9_000));
      f.expectBusy(true);
      await act(async () => jest.advanceTimersByTime(1_000));
      await settle();
      f.expectBusy(false);
      expect(screen.getByText(f.failure)).toBeVisible();
      expect(f.sent).not.toHaveBeenCalled();
    } finally {
      await f.finish();
    }
  });

  test('a reason known at the first display is there from the first frame', async () => {
    mockDrawn.length = 0;
    const f = await widgets[name]({ modelSelectionFailed: true });
    const view = await render(f.view(true));
    try {
      expect(mockDrawn[0]).toEqual({ disabled: true, reason: 'model' });
      expect(screen.getByTestId(f.button)).toBeDisabled();
      expect(
        screen.getByText(t('overview.widget.blocked.model')),
      ).toBeVisible();
      await settle();
      expect(mockDrawn.filter(action => action.reason !== 'model')).toEqual([]);
      expect(f.sent).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      f.close();
    }
  });

  test.each(['app', 'tab', 'closed screen'] as const)(
    'leaving the %s keeps the press, and the return starts it once',
    async left => {
      jest.useFakeTimers({ advanceTimers: true });
      const app = captureOverviewAppState();
      const f = await open();
      let view = f.view;
      const move = async (away: boolean) => {
        if (left === 'app')
          await act(async () => {
            app.move(away ? 'background' : 'active');
            f.phase();
          });
        else if (left === 'tab') await view.rerender(f.element(!away));
        else if (away) await view.unmount();
        else view = await render(f.element(true));
        await settle();
      };
      try {
        await move(true);
        // Time away is no failure of the conversation.
        await act(async () => jest.advanceTimersByTime(30_000));
        await move(false);
        f.expectBusy(true);
        await move(true);
        await f.live.become({});
        await settle();
        expect(f.sent).not.toHaveBeenCalled();
        await move(false);
        await settle();
        expect(f.sent).toHaveBeenCalledTimes(1);
        await move(true);
        await move(false);
        expect(f.sent).toHaveBeenCalledTimes(1);
      } finally {
        await view.unmount();
        f.close();
        app.restore();
      }
    },
  );
});
