import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { screen } from '@testing-library/react-native';
import { cancelAppointment } from '@orot/domain';
import {
  generated,
  type Fixture,
} from './testSupport/overviewVisitChangedEvidenceFixture';
import * as visitRetention from '../../aiFeatures/integration/prepareConversationVisitRetention';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { questions, read } from './testSupport/visitReplyScripts';

const visit = (f: Fixture) => f.prepared.appointment;
const changes = {
  cancelled: (f: Fixture) =>
    f.records.put('appointment', cancelAppointment(visit(f), now)),
  deleted: (f: Fixture) => f.records.delete('appointment', visit(f).id),
  edited: (f: Fixture) =>
    f.records.put('appointment', { ...visit(f), reason: '바뀐 합성 사유' }),
};

/** Creates questions and changes their visit before the answer is stored. */
async function create(
  model: (typeof visitModelKinds)[number],
  change: keyof typeof changes,
  after: (stored: readonly unknown[]) => Promise<void>,
) {
  let fixture: Fixture | undefined;
  const original = visitRetention.prepareConversationVisitRetention;
  jest
    .spyOn(visitRetention, 'prepareConversationVisitRetention')
    .mockImplementation(input => {
      const prepare = original(input);
      return async signal => {
        await changes[change](fixture!);
        return prepare(signal);
      };
    });
  const { outcome } = await pressCreateVisitQuestions({
    model,
    replies: [read, questions()],
    beforeCreate: async f => (fixture = f),
    afterCreate: async ({ storage }) =>
      after(await storage.listCompletionIdentities()),
  });
  return outcome;
}

describe.each(visitModelKinds)('%s', model => {
  test.each(['cancelled', 'deleted'] as const)(
    'shows and stores nothing for a visit that was %s meanwhile',
    async change => {
      const outcome = await create(model, change, async stored => {
        expect(stored).toEqual([]);
        expect(screen.queryByText(generated)).toBeNull();
      });
      expect(outcome).toEqual({
        status: 'failure',
        kind: 'visit_no_appointment',
      });
    },
  );

  test('shows and stores the questions of a visit that was edited meanwhile', async () => {
    const outcome = await create(model, 'edited', async stored => {
      expect(stored).toHaveLength(1);
      await visitCard.generated(generated);
    });
    expect(outcome.status).toBe('answer');
  });
});
