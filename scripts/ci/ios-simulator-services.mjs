import { runIosSimulatorCommand } from './ios-simulator-commands.mjs';
import {
  iosPreparationFailure,
  recordIosPreparationDiagnostic,
} from './ios-test-preparation-diagnostics.mjs';

/**
 * Services that a hosted test Simulator does not start, each with what uses it.
 * `chronod` runs home screen widgets, Control Center controls and Live Activities. The app has no
 * extension and no code for any of them, and no test opens one. See "Simulator services" in docs/ios-validation.md.
 */
export const unusedSimulatorServices = Object.freeze(['com.apple.chronod']);

/** This time comes out of the job's 20 minutes, so all commands share it. */
const budgetMs = 60_000;

/**
 * `disable` keeps a service from starting again and `bootout` ends the running one. The record says whether it
 * still ran afterwards. A failure never decides the job: its tests then run with the service, as before.
 */
export function stopUnusedSimulatorServices(
  udid,
  diagnosticPath,
  { run = runIosSimulatorCommand, now = () => performance.now() } = {},
) {
  const started = now();
  const launchctl = (...args) => {
    const timeout = Math.floor(budgetMs - (now() - started));
    if (timeout <= 0) throw Object.assign(new Error('No time left'), { code: 'ETIMEDOUT' });
    return run(['spawn', udid, 'launchctl', ...args], { timeout, killSignal: 'SIGKILL' });
  };
  const attempt = (...args) => {
    try {
      launchctl(...args);
      return { status: 0 };
    } catch (error) {
      return iosPreparationFailure(error);
    }
  };
  const services = unusedSimulatorServices.map((service) => ({
    service,
    disable: attempt('disable', `system/${service}`),
    bootout: attempt('bootout', `system/${service}`),
  }));
  let loaded = null;
  try {
    const labels = launchctl('list')
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/).at(-1));
    // Only a list that holds other services shows that a missing service is really gone.
    if (labels.some((label) => label?.startsWith('com.apple.')))
      loaded = unusedSimulatorServices.filter((service) => labels.includes(service));
  } catch {
    // Unknown stays unknown: a list that did not come back is no proof that a service stopped.
  }
  recordIosPreparationDiagnostic(
    {
      event: 'simulator-services',
      outcome: loaded === null ? 'unknown' : loaded.length ? 'still-loaded' : 'stopped',
      elapsedMs: Math.round(now() - started),
      services,
    },
    diagnosticPath,
  );
}
