import { act, screen } from '@testing-library/react-native';
import {
  captureEnabledButton,
  displayTransitions,
  monitorDisplayCommits,
} from '../../../../test-support/displayTransitions';
import type { captureOverviewAppState } from './overviewHeartForegroundFixture';
import type { installOverviewNativeSceneFixture } from './overviewNativeSceneFixture';

type Phase = 'active' | 'inactive' | 'background';
const hidden = { includeHiddenElements: true };

export function captureOverviewCreate(id: string) {
  const checkButton = captureEnabledButton(() => screen.getByTestId(id));
  const blocked =
    id === 'overview-create-possibility'
      ? 'overview-possibility-create-blocked'
      : id + '-blocked';
  return () => {
    checkButton();
    expect(screen.queryByTestId(blocked, hidden)).toBeNull();
    expect(screen.queryByTestId(id + '-progress', hidden)).toBeNull();
    expect(
      screen.queryAllByText(/준비\s*((하는|하고)?\s*중|하고\s*있)/u, hidden),
    ).toHaveLength(0);
  };
}

/** The app and scene can return in separate commits. Observe each one,
 * including a caption added and removed inside a single act(). */
export function monitorOverviewCreate(
  app: ReturnType<typeof captureOverviewAppState>,
  native: { phase(next: Phase): void; protect(available: boolean): void },
  scene?: ReturnType<typeof installOverviewNativeSceneFixture>,
) {
  const commits = monitorDisplayCommits();
  return {
    wrapper: commits.wrapper,
    async check(id: string, checkContent?: () => void) {
      const checkCreate = captureOverviewCreate(id);
      const check = () => {
        checkCreate();
        checkContent?.();
      };
      check();
      commits.watch(check);
      try {
        for (const edge of displayTransitions) {
          if (edge === 'lock' || edge === 'unlock') {
            if (scene) await act(async () => scene[edge]());
            check();
            await act(async () => native.protect(edge === 'unlock'));
          } else {
            await act(async () => app.move(edge));
            check();
            await act(async () => native.phase(edge));
            check();
            if (scene)
              await act(async () =>
                scene.status(edge === 'active' ? 'ready' : 'pending'),
              );
          }
          check();
        }
      } finally {
        commits.stop();
      }
    },
  };
}
