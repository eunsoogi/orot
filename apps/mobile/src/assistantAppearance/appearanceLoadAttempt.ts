import { startupMigrationProgress } from '../storage/startupMigrationProgress';
import {
  classifyAppearanceLoadFailure,
  reportAppearanceLoadFailure,
} from './appearanceLoadDiagnostics';
import {
  isProtectionRefusal,
  observeAppearanceLoadProtection,
} from './appearanceLoadProtection';

/** Observes one assistant settings load. `settle` decides after a failure
 * whether to wait for the next protected foreground (an interruption by the
 * device lock or scene lifecycle) or to show the load failure, and reports
 * the fixed failure stage through the opt-in storage diagnostics. */
export type AppearanceLoadOutcome = 'resume' | 'resume-on-refusal' | 'failed';

/** `afterRefusalResume` is true when this attempt itself followed a resume
 * that rested on a protection refusal alone (for example a Keychain lock that
 * raced the lock notification). Such a refusal may resume only once in a row,
 * so a refusal that never clears reaches the recovery screen instead of
 * looping. */
export function observeAppearanceLoadAttempt(afterRefusalResume: boolean) {
  const protection = observeAppearanceLoadProtection();
  let disposed = false;
  let migrating = startupMigrationProgress.getSnapshot();
  const migration = startupMigrationProgress.subscribe(() => {
    if (startupMigrationProgress.getSnapshot()) migrating = true;
  });
  return {
    async settle(error: unknown): Promise<AppearanceLoadOutcome> {
      let observed = false;
      try {
        observed = await protection.observedInterruption();
      } catch {
        // An unreadable protection state is not evidence of an interruption.
      }
      const refusal = isProtectionRefusal(error);
      try {
        reportAppearanceLoadFailure(
          classifyAppearanceLoadFailure(error, {
            interrupted: observed || refusal,
            migrating,
          }),
        );
      } catch {
        // Diagnostics never change the recovery decision.
      }
      if (observed) return 'resume';
      return refusal && !afterRefusalResume ? 'resume-on-refusal' : 'failed';
    },
    dispose() {
      // Idempotent: the provider releases the observers as soon as the
      // attempt settles, and again from its cleanup if it unmounts first.
      if (disposed) return;
      disposed = true;
      migration();
      protection.dispose();
    },
  };
}
