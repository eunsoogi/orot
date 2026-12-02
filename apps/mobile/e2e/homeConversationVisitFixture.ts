import type { Appointment } from '@orot/domain';

/** Supplies a future confirmed visit only for the opt-in native navigation probe. */
export function homeConversationVisitFixture(
  setting: unknown,
  now: number,
): Appointment[] {
  if (setting !== 'YES' && setting !== 'long-clinic') return [];
  const longClinic = setting === 'long-clinic';
  const startsAt = new Date(now + 3_600_000);
  // Tomorrow at a fixed local time keeps the layout fixture valid across midnight and time zones.
  if (longClinic) {
    startsAt.setTime(now);
    startsAt.setDate(startsAt.getDate() + 1);
    startsAt.setHours(10, 15, 0, 0);
  }
  const start = startsAt.toISOString();
  const title = longClinic
    ? '합성 대학병원 심장내과 장기 추적 진료와 검사 결과 상담을 위한 통합 외래 진료센터'
    : '합성 진료 예약';
  return [
    {
      id: 'synthetic-home-conversation-visit',
      effectiveAt: start,
      endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
      recordedAt: new Date(now).toISOString(),
      ingestedAt: new Date(now).toISOString(),
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
      clinicLabel: title,
      calendarEventIdentifier: 'synthetic-home-conversation-calendar',
      calendarEventSnapshot: {
        title,
        timeZoneIdentifier: 'Asia/Seoul',
        isAllDay: false,
        occurrenceDate: null,
        isDetached: false,
        recurrenceRules: [],
      },
    },
  ];
}
