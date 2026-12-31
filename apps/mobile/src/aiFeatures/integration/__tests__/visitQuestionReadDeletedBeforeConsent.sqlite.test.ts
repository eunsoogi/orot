import '../testSupport/mockVisitSaveOwners';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { settingsApprove } from '../testSupport/settingsOnlyConsent';
import { conversationSourceItem } from '../../../agent/visitQuestions/conversationEvidence';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { syntheticVisitProvider } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { installFirstWriteSchema } from '../../../storage/firstWriteSchema';
import { health } from '../../../routes/overview/testSupport/visitReplyScripts';
import {
  putEarlierAnswers,
  putHeartRate,
  putThreeTopics,
  questionsReply,
} from '../testSupport/visitQuestionSaveRecords';
import {
  selectedVisitModel,
  visitQuestionServices,
} from '../testSupport/visitQuestionServices';
import { visitQuestionReads } from '../visitQuestionReads';

type Scene = Awaited<ReturnType<typeof scene>>;
type Change = (scene: Scene) => Promise<unknown>;

// No surface moves the clock of these runs.
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(now), advanceTimers: true });
});

async function scene() {
  const f = await visitHealthFixture('sleep');
  const services = visitQuestionServices(f);
  await services.artifacts.currentGeneration();
  await f.database.transaction(installFirstWriteSchema);
  await putThreeTopics(f);
  await putEarlierAnswers(services.artifacts, 1);
  return { f, ...services };
}

/** Questions by a cloud model that read three health periods and an earlier
 * answer. The data changes before the consent to send all of them. */
async function questions(
  change: Change,
  consent: ExecutionConsentPort['authorize'] = async () => 'authorized',
) {
  const opened = await scene();
  const { f, runTurn } = opened;
  try {
    const replies = [
      {
        calls: [
          health({
            topics: ['sleep', 'measurements', 'symptoms'],
            detail: 'summary',
          }),
        ],
      },
      { calls: [{ name: appDataReads.conversation, args: { query: '합성' } }] },
      questionsReply([[2]]),
    ];
    let sent = 0;
    const provider = syntheticVisitProvider('account', () => replies[sent++]!);
    let changed = false;
    const outcome = await runTurn({
      question: '진료 질문을 준비해 주세요',
      context: {
        ...{ intent: 'visit-questions', entryKey: 'synthetic' },
        appointmentId: appointment.id,
      },
      signal: new AbortController().signal,
      resolveSelectedAi: async () => selectedVisitModel(provider, false),
      confirmConsent: async () => true,
      consent: {
        async authorize(request) {
          if (sent === 2 && !changed) {
            changed = true;
            await change(opened);
          }
          return consent(request);
        },
      },
    });
    expect(changed).toBe(true);
    return { outcome, sent };
  } finally {
    await closeLocalAgentMemory();
    f.close();
  }
}

const removeSymptom: Change = ({ f }) =>
  f.records.delete('symptom_entry', 'symptom');

test.each<[string, Change]>([
  ['a health record in a period', removeSymptom],
  [
    "another conversation's answer",
    ({ artifacts }) => artifacts.deleteSession('earlier-0'),
  ],
  ['the visit', ({ f }) => f.records.delete('appointment', appointment.id)],
])('nothing more is sent after the deletion of %s', async (_name, change) => {
  expect(await questions(change)).toEqual({
    outcome: { status: 'failure', kind: 'read_record_deleted' },
    sent: 2,
  });
});

test.each<[string, Change]>([
  [
    'an edited record',
    ({ f }) => putHeartRate(f, 'heart-rate', 99, '2026-10-01T01:00:00Z'),
  ],
  [
    'the deletion of an earlier heart rate',
    async ({ f }) => {
      await putHeartRate(f, 'unread', 60, '2020-09-01T01:00:00Z');
      await f.records.delete('health_observation', 'unread');
    },
  ],
  [
    'the deletion of a record that was not read',
    async ({ f }) => {
      await f.records.put('appointment', { ...appointment, id: 'unread' });
      await f.records.delete('appointment', 'unread');
    },
  ],
])('the questions are shown after %s', async (_name, change) => {
  expect(await questions(change)).toMatchObject({
    outcome: { status: 'answer' },
    sent: 3,
  });
});

test('questions that Settings approve never stop and go on after a deletion', async () => {
  expect(await questions(removeSymptom, settingsApprove)).toMatchObject({
    outcome: { status: 'answer' },
    sent: 3,
  });
});

test('a memory, a meal and a sent photo count under their own names', () => {
  const at = '2026-10-01T01:00:00Z';
  const reply = `photo-reply:${'a'.repeat(32)}`;
  const shown = { label: 'Synthetic', occurredAt: at };
  const memory: VisitQuestionEvidenceItem = {
    sourceKind: 'reviewed_memory',
    sourceId: 'm',
    sourceRevision: 'r',
    evidenceId: 'm',
    evidenceRevision: 'r',
    content: 'Synthetic',
    locator: null,
    effectiveTime: at,
    reviewState: 'reviewed',
  };
  const items = [
    conversationSourceItem({
      ...{ ...shown, kind: 'meal_record', id: 'lunch', revision: 'r' },
    }),
    conversationSourceItem({
      ...{ ...shown, kind: 'conversation_photo', id: `${reply}#1` },
      ...{ revision: 'sent-jpeg-v1', observation: 'Synthetic' },
    }),
    memory,
  ];
  expect(
    visitQuestionReads({
      ...{ appointmentId: 'visit', items },
      retainedSource: () => ({
        records: [{ kind: 'reviewed_memory', id: 'm', revision: 'r' }],
      }),
    }).records,
  ).toEqual([
    ['appointment', 'visit'],
    ['visit_meal_record', 'lunch'],
    ['visit_conversation_photo', reply],
    ['reviewed_memory', 'm'],
  ]);
});
