import { offerHealthSummarySections } from '../../aiFeatures/integration/offerHealthSummarySections';
import { t } from '../../i18n';
import {
  fixture,
  requestSection,
} from '../testSupport/requestHealthSummarySection';

const saved = t('savedMemory.generatedReportHealthSummarySectionSaved');

test('one part of a saved summary takes the same steps typed or spoken, on every model', async () => {
  const typed = await requestSection('on-device', 'typed');
  expect(typed.steps.map(({ tools }) => tools?.[0]?.name)).toEqual([
    'classify-memory-request',
    'remember-health-summary-section',
  ]);
  expect(typed).toMatchObject({
    outcome: { status: 'answer', answer: saved },
    questions: 0,
    kept: ['health_summary_section'],
  });
  expect(await requestSection('cloud', 'typed')).toEqual(typed);
  // Speaking adds only the confirmation and the spoken reply.
  const spoken = { ...typed, questions: 1, spoken: saved };
  expect(await requestSection('on-device', 'spoken')).toEqual(spoken);
  expect(await requestSection('cloud', 'spoken')).toEqual(spoken);
});

test('the second request holds only the typed words and the parts of that summary', async () => {
  const { steps } = await requestSection('cloud', 'typed');
  const [instruction] = offerHealthSummarySections('', []).payload.messages;
  expect(steps).toHaveLength(2);
  const { messages, tools, ...rest } = steps[1]!;
  expect(rest).toEqual({});
  expect(tools?.map(({ name }) => name)).toEqual([
    'remember-health-summary-section',
  ]);
  // The instruction is the same without any question or summary.
  expect(messages).toEqual([
    instruction,
    { role: 'user', content: expect.any(String) },
  ]);
  const [, sent] = messages;
  if (sent?.role !== 'user') throw new Error('No request was sent');
  expect(JSON.parse(String(sent.content))).toEqual({
    question: fixture.question,
    sections: [
      {
        slot: 'section_1',
        title: '심박 기록',
        excerpt: '심박수 128 count/min 기록이 있어요.',
        uncertainty: '',
        missingData: [],
      },
      {
        slot: 'section_2',
        title: 'Synthetic chosen section',
        excerpt: 'Synthetic chosen content',
        uncertainty: '',
        missingData: [],
      },
    ],
  });
});

test.each(['typed', 'spoken'] as const)(
  'a permission withdrawn before the summary is sent keeps its text on the device: %s',
  async entry => {
    const stopped = await requestSection('cloud', entry, { withdrawn: true });
    expect(stopped).toMatchObject({
      outcome: { status: 'failure', kind: 'consent_required' },
      questions: 0,
      steps: [{ tools: [{ name: 'classify-memory-request' }] }],
      kept: [],
    });
    expect(JSON.stringify(stopped.steps)).not.toContain('Synthetic chosen');
    expect(stopped.spoken).toBeUndefined();
  },
);

test.each(['on-device', 'cloud'] as const)(
  'a declined spoken part keeps nothing and claims nothing: %s',
  async where => {
    const declined = await requestSection(where, 'spoken', { decline: true });
    expect(declined).toMatchObject({
      outcome: { status: 'failure', kind: 'health_summary_section_unverified' },
      questions: 1,
      kept: [],
    });
    expect(declined.spoken).toBeUndefined();
  },
);

test.each(['typed', 'spoken'] as const)(
  'a cloud model without permission for saved AI results receives nothing: %s',
  async entry => {
    const refused = await requestSection('cloud', entry, {
      covers: 'records-only',
    });
    expect(refused).toMatchObject({
      outcome: { status: 'failure', kind: 'consent_required' },
      questions: 0,
      steps: [],
      kept: [],
    });
    expect(refused.spoken).toBeUndefined();
  },
);
