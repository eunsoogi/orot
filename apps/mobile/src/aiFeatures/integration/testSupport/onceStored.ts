import type { HealthLookupApp } from './healthLookupApp';

/** All that is stored to continue a question. */
export const storedCopies = async ({ db }: HealthLookupApp) => {
  const stored = await Promise.all(
    [
      'SELECT input, result FROM conversation_operation_journal',
      'SELECT * FROM conversation_cold_resumes',
      'SELECT * FROM conversation_steering_bindings',
    ].map(sql => db.execute(sql)),
  );
  return JSON.stringify(stored.map(({ rows }) => rows));
};

/** Run this once, after the running question stored a result with the text. */
export function onceStored(
  f: HealthLookupApp,
  text: string | RegExp,
  run: (app: HealthLookupApp) => Promise<unknown>,
) {
  const { db } = f;
  const transaction = db.transaction.bind(db);
  let done = false;
  db.transaction = async work => {
    const result = await transaction(work);
    if (done) return result;
    const stored = await storedCopies(f);
    if (typeof text === 'string' ? stored.includes(text) : text.test(stored)) {
      done = true;
      await run(f);
    }
    return result;
  };
  return () => expect(done).toBe(true);
}
