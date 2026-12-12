import type { RecordRepository } from '@orot/storage';
import type { HealthKitAutoSyncResult } from './autoSync';
import type { HealthKitAuthorizationFailure } from './autoSyncSettings';

type SettingsAuthorizationResult = HealthKitAutoSyncResult & {
  readonly authorizationFailure?: HealthKitAuthorizationFailure;
};
let settingsAuthorization:
  | {
      repository: RecordRepository;
      owner: () => boolean;
      current: () => boolean;
      run: Promise<SettingsAuthorizationResult>;
      settled: Promise<void>;
    }
  | undefined;

/** Finish the global iOS prompt before another owner can ask, without
 * borrowing that owner's result or waiting for the rest of its sync. */
export async function joinSettingsHealthAuthorization(input: {
  repository: RecordRepository;
  owner: () => boolean;
  current: () => boolean;
  notify: () => void;
  start: (settle: () => void) => Promise<SettingsAuthorizationResult>;
}) {
  const sameAttempt = (work: NonNullable<typeof settingsAuthorization>) =>
    work.repository === input.repository &&
    work.owner === input.owner &&
    work.current();
  while (settingsAuthorization && !sameAttempt(settingsAuthorization)) {
    const previous = settingsAuthorization;
    await previous.settled;
    if (settingsAuthorization === previous) break;
  }
  if (!input.current()) return;
  if (settingsAuthorization && sameAttempt(settingsAuthorization)) {
    settingsAuthorization.settled.then(input.notify);
    return await settingsAuthorization.run;
  }
  let settle!: () => void;
  const settled = new Promise<void>(resolve => {
    settle = resolve;
  });
  settled.then(input.notify);
  const run = Promise.resolve()
    .then(() => input.start(settle))
    .finally(settle);
  const work = {
    repository: input.repository,
    owner: input.owner,
    current: input.current,
    settled,
    run,
  };
  settingsAuthorization = work;
  try {
    return await run;
  } finally {
    if (settingsAuthorization === work) settingsAuthorization = undefined;
  }
}

const localResultOwners = new WeakMap<object, () => boolean>();

export function bindHealthKitSyncLocalResult<Result extends object>(
  result: Result,
  ownerCurrent?: () => boolean,
): Result {
  if (ownerCurrent && !localResultOwners.has(result))
    localResultOwners.set(result, ownerCurrent);
  return result;
}

export const ownedHealthKitLocalResult = (result: object) =>
  localResultOwners.get(result)?.() !== false;
