import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { MealMenuRecognitionConsent } from './mealMenuRecognitionConsent';

/**
 * "식사를 등록할 때 메뉴 자동 분석" setting: a plain preference that never authorizes a
 * send. Photos leave at registration only when it is not off and a consent exists.
 *
 * One row in the encrypted database stores `off`. No row acts as on. Before the consent
 * moved to the model settings the row also stored `on` with the receipt digest it was
 * agreed with; such a row stays on until that receipt is withdrawn.
 */
export type StoredMealMenuAutoAnalysis =
  | { readonly state: 'unset' }
  | { readonly state: 'on'; readonly grantedDigest: string }
  | { readonly state: 'off' };

export interface MealMenuAutoAnalysisStore {
  read(): Promise<StoredMealMenuAutoAnalysis>;
  /** The person's choice, or `false` for a withdrawn consent. */
  write(on: boolean): Promise<void>;
  /** Turns off only the choice stored with this withdrawn receipt. */
  retire(grantedDigest: string): Promise<void>;
}

interface MealMenuAutoAnalysisInput {
  readonly store: MealMenuAutoAnalysisStore;
  readonly consent: Pick<MealMenuRecognitionConsent, 'digestState'>;
}

/**
 * The switch as it is now. A stored `on` whose receipt is gone was withdrawn in "외부
 * 전송 동의 내역", so it becomes `off`. A receipt that could not be read, such as while
 * the device is locked, says nothing and changes nothing.
 */
async function resolve(
  input: MealMenuAutoAnalysisInput,
): Promise<'on' | 'off' | 'unreadable'> {
  const stored = await input.store.read();
  if (stored.state !== 'on') return stored.state === 'off' ? 'off' : 'on';
  const receipt = await input.consent.digestState(stored.grantedDigest);
  if (receipt === 'granted') return 'on';
  if (receipt === 'unreadable') return 'unreadable';
  await input.store.retire(stored.grantedDigest);
  return 'off';
}

/** Whether registration analyzes by itself. */
export async function isMealMenuAutoAnalysisOn(
  input: MealMenuAutoAnalysisInput,
): Promise<boolean> {
  return (await resolve(input)) !== 'off';
}

/**
 * Before a menu consent is recorded. The code before the change left the switch `on` at
 * a withdrawal until its next read, and agreeing again to the same model brings back the
 * same receipt. The withdrawn `on` must be `off` first, or the new consent would start
 * the automatic sending by itself. `false` when this could not be decided.
 */
export async function retireWithdrawnMealMenuAutoAnalysis(
  input: MealMenuAutoAnalysisInput,
): Promise<boolean> {
  return resolve(input).then(
    state => state !== 'unreadable',
    () => false,
  );
}

/** Installed at startup; no row still reads as `unset`. */
export async function setupMealMenuAutoAnalysis(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS meal_menu_auto_analysis (' +
      'singleton INTEGER PRIMARY KEY CHECK (singleton = 1), ' +
      "state TEXT NOT NULL CHECK (state IN ('on', 'off')), " +
      'granted_digest TEXT, ' +
      "CHECK ((state = 'on') = (granted_digest IS NOT NULL)))",
  );
}

/** Changes a row only when the analysis was on, which includes no row. */
export const turnOffMealMenuAutoAnalysis =
  "INSERT INTO meal_menu_auto_analysis (singleton, state) VALUES (1, 'off') " +
  "ON CONFLICT(singleton) DO UPDATE SET state = 'off', granted_digest = NULL " +
  "WHERE state = 'on'";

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
      let stored: StoredMealMenuAutoAnalysis = { state: 'unset' };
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
    async write(on) {
      await ensure();
      await database.transaction(async tx => {
        await tx.execute(
          on
            ? 'DELETE FROM meal_menu_auto_analysis WHERE singleton = 1'
            : turnOffMealMenuAutoAnalysis,
        );
      });
    },
    async retire(grantedDigest) {
      await ensure();
      await database.transaction(async tx => {
        await tx.execute(
          "UPDATE meal_menu_auto_analysis SET state = 'off', granted_digest = NULL " +
            'WHERE singleton = 1 AND granted_digest = ?',
          [grantedDigest],
        );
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
  write: async on => (await load()).write(on),
  retire: async grantedDigest => (await load()).retire(grantedDigest),
};
