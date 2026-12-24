import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type {
  MealMenuRecognitionConsent,
  MealMenuRecognitionTarget,
} from './mealMenuRecognitionConsent';

/**
 * "식사를 등록할 때 메뉴 자동 분석" setting.
 *
 * - `unasked`: first state. Registration shows the consent step once.
 * - `on`: the person agreed; each new meal is analyzed after it is saved.
 * - `off`: never analyzed or asked on registration (skipped consent, switched off in
 *   Settings, or revoked consent). The meal detail button still works.
 *
 * One row in the encrypted database stores `on` with the receipt digest it was granted
 * for, or `off`; no row means `unasked`. The consent itself stays in the existing
 * consent receipts, so this setting never authorizes a send on its own.
 */
export type MealMenuAutoAnalysis = 'unasked' | 'on' | 'off';

export type StoredMealMenuAutoAnalysis =
  | { readonly state: 'unasked' }
  | { readonly state: 'on'; readonly grantedDigest: string }
  | { readonly state: 'off' };

export interface MealMenuAutoAnalysisStore {
  read(): Promise<StoredMealMenuAutoAnalysis>;
  write(
    value: Exclude<StoredMealMenuAutoAnalysis, { state: 'unasked' }>,
    current?: () => boolean,
  ): Promise<void>;
}

/**
 * The state registration acts on, for the current account and model:
 * - stored `on` and this target has a receipt: `on`;
 * - stored `on`, and this target was agreed only under the earlier text that promised
 *   three photos: `earlier_text` until registration has asked about it once;
 * - stored `on`, no receipt for this target, but the granted one still exists: the
 *   account or model changed, so `unasked` (the consent step names the new recipient);
 * - stored `on` and the granted receipt is gone: consent was revoked in
 *   "외부 전송 동의 내역", so `off` is written and returned. Revoking never leads to
 *   being asked again on the next registration.
 */
export async function resolveMealMenuAutoAnalysis(input: {
  readonly store: MealMenuAutoAnalysisStore;
  readonly consent: MealMenuRecognitionConsent;
  readonly target: MealMenuRecognitionTarget;
}): Promise<MealMenuAutoAnalysis | 'earlier_text'> {
  const stored = await input.store.read();
  if (stored.state === 'off') return 'off';
  if (await input.consent.has(input.target)) return 'on';
  if (stored.state === 'unasked') return 'unasked';
  if (await input.consent.hasDigest(stored.grantedDigest))
    return (await input.consent.earlierQuestionOpen(input.target))
      ? 'earlier_text'
      : 'unasked';
  await input.store.write({ state: 'off' });
  return 'off';
}

/** "동의하고 메뉴 찾기": records the receipt for this target and turns the setting on. */
export async function agreeToMealMenuAutoAnalysis(input: {
  readonly store: MealMenuAutoAnalysisStore;
  readonly consent: MealMenuRecognitionConsent;
  readonly target: MealMenuRecognitionTarget;
  readonly current?: () => boolean;
}): Promise<boolean> {
  const current = input.current ?? (() => true);
  if (!current()) return false;
  const digest = await input.consent.grant(input.target, current);
  if (!digest || !current()) return false;
  await input.store.write({ state: 'on', grantedDigest: digest }, current);
  return current();
}

/** "건너뛰기" on the consent step, or switching off in Settings. No receipt is written. */
export function declineMealMenuAutoAnalysis(store: MealMenuAutoAnalysisStore) {
  return store.write({ state: 'off' });
}

/** Installed at startup; no row still reads as `unasked`. */
export async function setupMealMenuAutoAnalysis(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS meal_menu_auto_analysis (' +
      'singleton INTEGER PRIMARY KEY CHECK (singleton = 1), ' +
      "state TEXT NOT NULL CHECK (state IN ('on', 'off')), " +
      'granted_digest TEXT, ' +
      "CHECK ((state = 'on') = (granted_digest IS NOT NULL)))",
  );
}

export function createMealMenuAutoAnalysisStore(
  database: SqlDatabase,
): MealMenuAutoAnalysisStore {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= database.transaction(setupMealMenuAutoAnalysis).catch(error => {
      ready = undefined;
      throw error;
    }));
  return {
    async read() {
      await ensure();
      let stored: StoredMealMenuAutoAnalysis = { state: 'unasked' };
      // Reads are queued with writes, like the consent receipts.
      await database.transaction(async tx => {
        const row = (
          await tx.execute(
            'SELECT state, granted_digest FROM meal_menu_auto_analysis WHERE singleton = 1',
          )
        ).rows[0];
        if (row?.state === 'off') stored = { state: 'off' };
        else if (
          row?.state === 'on' &&
          typeof row.granted_digest === 'string' &&
          /^[a-f0-9]{64}$/.test(row.granted_digest)
        )
          stored = { state: 'on', grantedDigest: row.granted_digest };
      });
      return stored;
    },
    async write(value, current = () => true) {
      const requireCurrent = () => {
        if (!current())
          throw new Error('Menu automatic-analysis owner changed.');
      };
      requireCurrent();
      if (value.state === 'on' && !/^[a-f0-9]{64}$/.test(value.grantedDigest))
        throw new Error('Invalid consent digest');
      await ensure();
      await database.transaction(async tx => {
        requireCurrent();
        await tx.execute(
          'INSERT INTO meal_menu_auto_analysis (singleton, state, granted_digest) VALUES (1, ?, ?) ' +
            'ON CONFLICT(singleton) DO UPDATE SET state = excluded.state, granted_digest = excluded.granted_digest',
          [value.state, value.state === 'on' ? value.grantedDigest : null],
        );
        requireCurrent();
      });
    },
  };
}

let store: Promise<MealMenuAutoAnalysisStore> | undefined;
const load = () =>
  (store ??= import('../storage/secureDatabase')
    .then(module => module.openLocalAgentMemoryDatabase())
    .then(createMealMenuAutoAnalysisStore)
    .catch(error => {
      store = undefined;
      throw error;
    }));

/** The setting bound to the app's encrypted database. */
export const mealMenuAutoAnalysisStore: MealMenuAutoAnalysisStore = {
  read: async () => (await load()).read(),
  write: async (value, current) => (await load()).write(value, current),
};
