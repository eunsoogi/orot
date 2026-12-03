const permissionPreparation = {
  selector:
    'OrotUITests/DailyReminderDeliveryUITests/testPrepareNotificationPermissionWithoutScheduling',
  flag: 'TEST_RUNNER_OROT_NOTIFICATION_PERMISSION_PREPARATION',
};
const cases = [
  {
    selector:
      'OrotIntegrationTests/DailyReminderSystemCenterTests/testNotificationTriggerClassRegistrationComparison',
    flag: 'TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON',
  },
  permissionPreparation,
];

export const notificationTriggerClassDiagnosticTests = cases.map(({ selector }) => selector);

/** Read only the two fixed native messages from the explicitly selected permission probe. */
export function notificationPermissionProbeLogPredicate(profile, identifiers, input) {
  if (
    (profile === 'core' || profile === 'duo') &&
    identifiers.length === 1 &&
    identifiers[0] === permissionPreparation.selector &&
    input[permissionPreparation.flag] === 'YES'
  )
    return 'process == "Orot" AND subsystem == "com.orot.mobile" AND category == "notification-permission-preparation" AND (eventMessage == "native-status-entered" OR eventMessage == "system-settings-returned")';
  return null;
}

/** Permission preparation and trigger comparison each own one explicit invocation. */
export function verifyTriggerClassDiagnostic(profile, identifiers, input) {
  const keys = Object.keys(input).filter((key) =>
    /^(?:TEST_RUNNER_)?OROT_NOTIFICATION_(?:TRIGGER_CLASS_COMPARISON|PERMISSION_PREPARATION)/u.test(
      key,
    ),
  );
  // An explicit Duo qualification run must supply its opt-in instead of silently skipping.
  const requiresDuoOptIn =
    profile === 'duo' &&
    identifiers.some((identifier) => notificationTriggerClassDiagnosticTests.includes(identifier));
  if (!keys.length && !requiresDuoOptIn) return;
  const selected = cases.find(({ flag }) => keys.length === 1 && keys[0] === flag);
  if (
    !selected ||
    input[selected.flag] !== 'YES' ||
    (profile !== 'core' && profile !== 'duo') ||
    identifiers.length !== 1 ||
    identifiers[0] !== selected.selector
  )
    throw new Error(
      'Notification diagnostic requires its exact single Core or Duo selector and opt-in',
    );
}
