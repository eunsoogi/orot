import type { CalendarAccessState } from '../calendar/types';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { RecordSyncOnboardingPort } from './recordSyncOnboardingPort';

export type FirstRunOnboardingStep = 'welcome' | 'assistant' | 'recordSync';
export type RecordSyncOnboardingVariant =
  'combined' | 'healthOnly' | 'calendarOnly';

export interface FirstRunOnboardingPlan {
  /** Steps shown in this launch, in order. Empty means enter the app. */
  readonly steps: readonly FirstRunOnboardingStep[];
  /** Categories checked when Record Sync opens. */
  readonly initialSelection: readonly HealthKitAutoSyncFeature[];
  /** Which Record Sync layout to show when `steps` includes `'recordSync'`. */
  readonly recordSyncVariant?: RecordSyncOnboardingVariant;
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

async function readCalendarAccessSafe(
  port: RecordSyncOnboardingPort,
): Promise<CalendarAccessState | null> {
  try {
    return await port.readCalendarAccess();
  } catch {
    return null;
  }
}

function variantFor(
  needsHealth: boolean,
  needsCalendar: boolean,
): RecordSyncOnboardingVariant | undefined {
  if (needsHealth && needsCalendar) return 'combined';
  if (needsHealth) return 'healthOnly';
  if (needsCalendar) return 'calendarOnly';
  return undefined;
}

async function silentlyMarkCalendarCompleted(port: RecordSyncOnboardingPort) {
  try {
    await port.writeCalendarMark('completed');
  } catch {
    // The next launch repeats this silent check; the person sees nothing.
  }
}

/**
 * Without a saved assistant appearance, Welcome and Assistant always run.
 * Record Sync follows whenever HealthKit or Calendar (undetermined) should be
 * asked, including Calendar-only on devices where HealthKit is unavailable.
 */
export async function planNewUserOnboarding(
  port: RecordSyncOnboardingPort,
): Promise<FirstRunOnboardingPlan> {
  const [needsHealth, calendarAccess] = await Promise.all([
    healthDataAvailable(port),
    readCalendarAccessSafe(port),
  ]);
  const needsCalendar = calendarAccess === 'notDetermined';
  if (calendarAccess !== null && !needsCalendar) {
    await silentlyMarkCalendarCompleted(port);
  }
  const variant = variantFor(needsHealth, needsCalendar);
  if (!variant) {
    return { steps: ['welcome', 'assistant'], initialSelection: [] };
  }
  return {
    steps: ['welcome', 'assistant', 'recordSync'],
    initialSelection: needsHealth ? port.supportedFeatures() : [],
    recordSyncVariant: variant,
  };
}

async function evaluateExistingHealth(port: RecordSyncOnboardingPort): Promise<{
  readonly needsHealth: boolean;
  readonly initialSelection: readonly HealthKitAutoSyncFeature[];
}> {
  let mark;
  try {
    mark = await port.readMark();
  } catch {
    return { needsHealth: false, initialSelection: [] };
  }
  if (mark === 'completed') {
    return { needsHealth: false, initialSelection: [] };
  }
  if (!(await healthDataAvailable(port))) {
    return { needsHealth: false, initialSelection: [] };
  }
  const supported = port.supportedFeatures();
  let saved: HealthKitAutoSyncFeature[];
  try {
    saved = await port.readSelection();
  } catch {
    return { needsHealth: false, initialSelection: [] };
  }
  if (!Array.isArray(saved)) {
    return { needsHealth: false, initialSelection: [] };
  }
  const savedSupported = supported.filter(feature => saved.includes(feature));
  if (mark === 'pending') {
    // The app closed while an OS access sheet or sync was still active. Show
    // the step again with the saved selection.
    return {
      needsHealth: true,
      initialSelection: savedSupported.length ? savedSupported : supported,
    };
  }
  if (saved.length > 0) {
    try {
      await port.writeMark('completed');
    } catch {
      // The next launch repeats this silent check; the person sees nothing.
    }
    return { needsHealth: false, initialSelection: [] };
  }
  return { needsHealth: true, initialSelection: supported };
}

async function evaluateExistingCalendar(
  port: RecordSyncOnboardingPort,
): Promise<boolean> {
  let calendarMark;
  try {
    calendarMark = await port.readCalendarMark();
  } catch {
    return false;
  }
  if (calendarMark === 'completed') return false;
  const calendarAccess = await readCalendarAccessSafe(port);
  if (calendarAccess === null) return false;
  if (calendarAccess !== 'notDetermined') {
    await silentlyMarkCalendarCompleted(port);
    return false;
  }
  return true;
}

/**
 * With a saved appearance only Record Sync can appear. HealthKit and Calendar
 * marks are evaluated independently so existing users who already answered
 * HealthKit see only the one-time Calendar question if Calendar is undetermined.
 */
export async function planExistingUserOnboarding(
  port: RecordSyncOnboardingPort,
): Promise<FirstRunOnboardingPlan> {
  const [health, needsCalendar] = await Promise.all([
    evaluateExistingHealth(port),
    evaluateExistingCalendar(port),
  ]);
  const variant = variantFor(health.needsHealth, needsCalendar);
  if (!variant) return enterApp;
  return {
    steps: ['recordSync'],
    initialSelection: health.initialSelection,
    recordSyncVariant: variant,
  };
}
