/** Keep the canonical appointment repository lazy at startup. */
export async function defaultReminderAppointmentLoader() {
  const { openLocalAppointmentRepository } =
    require('../appointments/localRepository') as typeof import('../appointments/localRepository');
  return openLocalAppointmentRepository();
}
