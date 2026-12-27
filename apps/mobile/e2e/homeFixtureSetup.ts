import { awaitProtectedForeground } from '../src/assistantAppearance/appearanceLoadProtection';
import { setupFailureLabel } from '../src/assistantAppearance/setupFailureLabel';
import { openLocalStorage } from '../src/storage/secureDatabase';
import { seedOverviewHealth } from './overviewFixture';

/** Seeds the Home observations and reports `ready` or the terminal failure label. Before that it
 * reports the running step, so a setup that never finishes also names where it stopped.
 *
 * React can mount this probe before the scene is active. The native database refuses a first
 * install until then, so the open waits for that lifecycle event, as the app's own retry does.
 */
export async function prepareHomeFixture(
  signal: AbortSignal,
  report: (state: string) => void,
): Promise<void> {
  let stage = 'foreground';
  const enter = (next: string) => {
    stage = next;
    if (!signal.aborted) report(`loading; stage=${stage}`);
  };
  try {
    enter('foreground');
    await awaitProtectedForeground(signal);
    if (signal.aborted) return;
    enter('storage-open');
    const records = await openLocalStorage();
    enter('health-seed');
    await seedOverviewHealth(records, new Date());
    if (!signal.aborted) report('ready');
  } catch (error) {
    if (!signal.aborted) report(setupFailureLabel(stage, error));
  }
}
