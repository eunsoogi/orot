/** Keep the canonical appointment repository lazy at startup. */
export async function defaultReminderAppointmentLoader() {
  const { openLocalAppointmentRepository } =
    await import('../appointments/localRepository');
  return openLocalAppointmentRepository();
}
