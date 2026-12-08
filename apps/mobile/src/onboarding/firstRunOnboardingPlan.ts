import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { RecordSyncOnboardingPort } from './recordSyncOnboardingPort';

export type FirstRunOnboardingStep = 'welcome' | 'assistant' | 'recordSync';

export interface FirstRunOnboardingPlan {
  /** Steps shown in this launch, in order. Empty means enter the app. */
  readonly steps: readonly FirstRunOnboardingStep[];
  /** Categories checked when Record Sync opens. */
  readonly initialSelection: readonly HealthKitAutoSyncFeature[];
}

const enterApp: FirstRunOnboardingPlan = { steps: [], initialSelection: [] };

/**
 * The plan used when planning itself fails. A new user has no app behind the
 * steps yet, so entering would leave an empty screen: they still get Welcome
 * and Assistant, without Record Sync. An existing user enters the app.
 */
export function fallbackOnboardingPlan(
  newUser: boolean,
): FirstRunOnboardingPlan {
  return newUser
    ? { steps: ['welcome', 'assistant'], initialSelection: [] }
    : enterApp;
}

async function healthDataAvailable(port: RecordSyncOnboardingPort) {
  try {
    return await port.isHealthDataAvailable();
  } catch {
    // An unanswered availability check must not ask for Health access.
    return false;
  }
}

/**
 * Without a saved assistant appearance, Welcome and Assistant always run, and
 * Record Sync follows only on a device that can use Health app records. No
 * mark is read here: a fresh or reset database cannot hold one, and saving the
 * appearance is itself the completion of the first two steps.
 */
export async function planNewUserOnboarding(
  port: RecordSyncOnboardingPort,
): Promise<FirstRunOnboardingPlan> {
  const available = await healthDataAvailable(port);
  return {
    steps: available
      ? ['welcome', 'assistant', 'recordSync']
      : ['welcome', 'assistant'],
    initialSelection: port.supportedFeatures(),
  };
}

/**
 * With a saved appearance only Record Sync can appear. Any read failure enters
 * the app without writing, so the next launch decides again. An existing user
 * who already opted in to any category gets the completion mark silently.
 */
export async function planExistingUserOnboarding(
  port: RecordSyncOnboardingPort,
): Promise<FirstRunOnboardingPlan> {
  let mark;
  try {
    mark = await port.readMark();
  } catch {
    return enterApp;
  }
  if (mark === 'completed') return enterApp;
  if (!(await healthDataAvailable(port))) return enterApp;
  const supported = port.supportedFeatures();
  let saved: HealthKitAutoSyncFeature[];
  try {
    saved = await port.readSelection();
  } catch {
    return enterApp;
  }
  if (!Array.isArray(saved)) return enterApp;
  const savedSupported = supported.filter(feature => saved.includes(feature));
  if (mark === 'pending') {
    // The app closed while the iOS access sheet could still be open. Show the
    // step again with the selection this step saved.
    return {
      steps: ['recordSync'],
      initialSelection: savedSupported.length ? savedSupported : supported,
    };
  }
  if (saved.length > 0) {
    try {
      await port.writeMark('completed');
    } catch {
      // The next launch repeats this silent check; the person sees nothing.
    }
    return enterApp;
  }
  return { steps: ['recordSync'], initialSelection: supported };
}
