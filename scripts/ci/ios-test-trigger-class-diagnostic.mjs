const cases = [
  {
    selector:
      'OrotIntegrationTests/DailyReminderSystemCenterTests/testNotificationTriggerClassRegistrationComparison',
    flag: 'TEST_RUNNER_OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON',
  },
  {
    selector:
      'OrotUITests/DailyReminderDeliveryUITests/testPrepareNotificationPermissionWithoutScheduling',
    flag: 'TEST_RUNNER_OROT_NOTIFICATION_PERMISSION_PREPARATION',
  },
];

/** Permission preparation and trigger comparison each own one explicit Core invocation. */
export function verifyTriggerClassDiagnostic(profile, identifiers, input) {
  const keys = Object.keys(input).filter((key) =>
    /^(?:TEST_RUNNER_)?OROT_NOTIFICATION_(?:TRIGGER_CLASS_COMPARISON|PERMISSION_PREPARATION)/u.test(
      key,
    ),
  );
  if (!keys.length) return;
  const selected = cases.find(({ flag }) => keys.length === 1 && keys[0] === flag);
  if (
    !selected ||
    input[selected.flag] !== 'YES' ||
    profile !== 'core' ||
    identifiers.length !== 1 ||
    identifiers[0] !== selected.selector
  )
    throw new Error('Notification diagnostic requires its exact single Core selector and opt-in');
}
