import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { AppState } from 'react-native';
import { conversationToolIds as ids } from '../../../conversationTools/conversationToolDeclarations';
import { t } from '../../../i18n';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { modelReply } from '../testSupport/rememberingModel';
import { typedRemember } from '../testSupport/typedRememberFixture';

// Jest's host-only file reader; the app's own TypeScript target has none.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};

const cloud = ['synthetic-tools', 'chatgpt-plan:synthetic'];
const models = [APPLE_PROVIDER_ID, ...cloud];
const statement = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const routine = '저는 매일 책을 읽어요.';
const requests = [
  ['a trailing request', `${statement} 이 내용을 기억해 줘.`],
  ['a leading label', `기억해 줘: ${statement}`],
] as const;
const question = requests[0][1];

let phase: typeof AppState.currentState;
beforeAll(() => {
  phase = AppState.currentState;
  AppState.currentState = 'active';
});
afterAll(() => {
  AppState.currentState = phase;
});

describe.each(models)('a typed remember request on %s', providerId => {
  test.each(requests)(
    'is saved once after its exact text is confirmed: %s',
    async (_form, typed) => {
      const result = await typedRemember(providerId, {
        question: typed,
        statement,
      });
      expect(result.steps).toEqual(['model', `confirm: ${statement}`, 'save']);
      expect(result.saved).toEqual([statement]);
      expect(result.evidence).toEqual([]);
      expect(result.outcome).toMatchObject({
        status: 'answer',
        answer: t('historyDisplay.savedConversationMemory'),
        committedAnswerMemory: true,
      });
      expect(result.searches).toBe(0);
    },
  );

  test('is saved without asking when the automatic-save setting covers it', async () => {
    const result = await typedRemember(providerId, {
      question: `${routine} 이 내용을 기억해 줘.`,
      statement: routine,
      automaticSave: true,
    });
    expect(result.steps).toEqual(['model', 'save']);
    expect(result.saved).toEqual([routine]);
  });

  test.each([
    ['the user declines', { statement, decline: true as const }],
    ['the text is not what the user typed', { statement: `${routine}` }],
  ])('saves and claims nothing when %s', async (_case, proposal) => {
    const result = await typedRemember(providerId, { question, ...proposal });
    expect(result.saved).toEqual([]);
    expect(result.steps).not.toContain('save');
    expect(result.outcome).toMatchObject({ status: 'failure' });
    expect(JSON.stringify(result.outcome)).not.toContain(modelReply);
  });

  test('says it was not saved when the model calls no save', async () => {
    const result = await typedRemember(providerId, { question });
    expect(result.steps[0]).toBe('model');
    expect(result.saved).toEqual([]);
    expect(result.outcome).toMatchObject({
      status: 'failure',
      kind: 'authored_memory_not_saved',
    });
    expect(JSON.stringify(result.outcome)).not.toContain(modelReply);
    expect(getRagConversationFailureCopy('authored_memory_not_saved')).not.toBe(
      t('historyDisplay.protectedMemoryNotSaved'),
    );
  });
});

test.each(cloud)(
  'without consent a remember request on %s ends like any other message',
  async providerId => {
    const remember = await typedRemember(providerId, {
      question,
      statement,
      consent: false,
    });
    const ordinary = await typedRemember(providerId, {
      question: '오늘은 무엇을 하면 좋을까요?',
      consent: false,
    });
    expect(remember.steps).toEqual([]);
    expect(remember.saved).toEqual([]);
    expect(remember.outcome).toEqual(ordinary.outcome);
    expect(remember.outcome).toMatchObject({
      status: 'failure',
      kind: 'consent_required',
    });
  },
);

test.each([
  ['a remember request', { question, statement }],
  ['a labelled remember request', { question: requests[1][1], statement }],
  ['a declined request', { question, statement, decline: true as const }],
  ['a request the model does not save', { question }],
  ['a plain statement', { question: statement, statement }],
])('every model takes the same steps for %s', async (_case, options) => {
  const [first, ...rest] = await models.reduce<
    Promise<Awaited<ReturnType<typeof typedRemember>>[]>
  >(
    async (done, providerId) => [
      ...(await done),
      await typedRemember(providerId, options),
    ],
    Promise.resolve([]),
  );
  expect(first.offered[0]).toContain(ids.currentStatement);
  for (const other of rest) expect(other).toEqual(first);
});

test('no code that handles a save asks where the model runs', () => {
  const source = (file: string) =>
    readFileSync(`${__dirname}/../${file}`, 'utf8');
  const handling = [
    'conversationSaveTargets.ts',
    'conversationSaveAvailability.ts',
    'conversationAnswerMemoryProviderOwner.ts',
    'conversationAnswerMemoryAdmission.ts',
    'conversationAnswerMemoryAction.ts',
    'conversationAuthoredMemoryAction.ts',
    'conversationPriorAuthoredMemoryAction.ts',
    'conversationHistoryAction.ts',
    'conversationMutationExecution.ts',
    'prepareConversationMutation.ts',
    'finishConversationWorkflow.ts',
  ];
  for (const file of handling)
    expect([
      file,
      /isOnDeviceAppData|onDeviceSelectionWitness|remoteProcessing|privacyBoundary|localModel/u.exec(
        source(file),
      )?.[0],
    ]).toEqual([file, undefined]);
  // The typed route keeps one check, for a Daily Report save that stays here.
  const route = source('conversationSummaryIntegration.ts');
  expect(route.match(/isOnDeviceAppDataProvider\(/gu)).toHaveLength(1);
  expect(route).toMatch(
    /protectedLocalInput &&\s+!isOnDeviceAppDataProvider\(/u,
  );
});
