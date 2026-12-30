import { createCalendarClassificationFixtures } from '../e2e/calendarClassificationFixtures';
import { saveCalendarCandidate } from '../src/medicalAppointments/saveCalendarCandidate';
import type { CandidateReview } from '../src/medicalAppointments/classificationWorkflow';

it('uses the shipping save and domain update paths without duplicating the session occurrence', async () => {
  const fixture = createCalendarClassificationFixtures();
  const candidate: CandidateReview = {
    candidateId: 'calendar-candidate-1',
    event: fixture.events[0]!,
    status: 'classified',
    classification: 'medical',
    uncertainty: 'low',
    reason: 'Synthetic fixture only',
  };
  expect(
    await saveCalendarCandidate(candidate, fixture.repository, fixture.bridge),
  ).toBe('saved');
  expect(
    await saveCalendarCandidate(candidate, fixture.repository, fixture.bridge),
  ).toBe('saved');
  const saved = await fixture.repository.list();
  expect(saved).toHaveLength(1);
  expect(saved[0]?.id).toBe('synthetic-appointment-1');
  expect(saved[0]?.calendarEventIdentifier).toBe('synthetic-calendar-0');
  await fixture.repository.cancel(saved[0]!.id);
  expect(
    await saveCalendarCandidate(candidate, fixture.repository, fixture.bridge),
  ).toBe('preserved');
  expect(await fixture.repository.list()).toHaveLength(1);
  expect(
    await createCalendarClassificationFixtures().repository.list(),
  ).toEqual([]);
});
