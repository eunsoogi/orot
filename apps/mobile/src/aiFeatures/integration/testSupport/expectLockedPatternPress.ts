import type { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import type { EvidenceSourceReadResult } from '../evidenceSourceDocument';

/** The device locks during the read of a press, before the app has heard of it.
 * The source is then unavailable, not changed, and opens by a new press. */
export async function expectLockedPatternPress(
  hooks: ReturnType<typeof openFinalSaveSqlite>['hooks'],
  lock: (index: number) => void,
  press: () => Promise<EvidenceSourceReadResult>,
) {
  for (const [index, refusing] of [false, true].entries()) {
    let locked = false;
    const read = () => {
      if (!locked) lock(index);
      locked = true;
      if (refusing) throw new Error('Synthetic protected file.');
    };
    hooks.direct = read;
    hooks.beforeStatement = read;
    expect(await press()).toEqual({ status: 'unavailable' });
    expect(locked).toBe(true);
    hooks.direct = undefined;
    hooks.beforeStatement = undefined;
    expect((await press()).status).toBe('available');
  }
}
