import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { modelReply } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
import { apiKeyModels } from '../testSupport/apiKeyModelSend';
import { rememberInApp, type Interruption } from '../testSupport/rememberInApp';

const models = [
  APPLE_PROVIDER_ID,
  'chatgpt-plan:owner:synthetic',
  ...apiKeyModels,
];
const question = '오늘은 어떤 이야기를 해 볼까요?';
const words = '이 답변 기억해 줘';
const answerSave = {
  name: ids.answer,
  arguments: { target: 'previous_completed_answer' },
};
const preference = '앞으로 답변은 짧게 받고 싶어요.';
const preferenceSave = {
  name: ids.ordinaryMemory,
  arguments: { statement: preference },
};
type Request = Parameters<typeof rememberInApp>[1];

/** The saves of each step; a short typed opening offers no tools at all. */
const offers = ({ offered }: Awaited<ReturnType<typeof rememberInApp>>) =>
  offered.filter(saves => saves.length);

/** The same request typed and spoken, with the same model and settings. */
async function both(providerId: string, request: Omit<Request, 'spoken'>) {
  const typed = await rememberInApp(providerId, { ...request, spoken: false });
  const spoken = await rememberInApp(providerId, { ...request, spoken: true });
  return { typed, spoken };
}

describe.each(models)('typed and spoken requests on %s', providerId => {
  test('save the stored answer just given', async () => {
    const request = { before: [question], words, call: answerSave };
    const { typed, spoken } = await both(providerId, request);
    for (const result of [typed, spoken]) {
      expect(result.heard).toContain(modelReply);
      expect(result.asked).toEqual([result.heard]);
      expect(result.savedAnswers).toHaveLength(1);
      expect(result.saved).toEqual([]);
      expect(result.shown).toBe(t('historyDisplay.savedConversationMemory'));
    }
    expect(spoken.answer).toBe(spoken.shown);
    expect(offers(spoken)).toEqual(offers(typed));
  });

  test('keep the user’s own words without asking when the setting is on', async () => {
    const request = {
      words: preference,
      call: preferenceSave,
      automatic: true as const,
    };
    const { typed, spoken } = await both(providerId, request);
    for (const result of [typed, spoken]) {
      expect(result.asked).toEqual([]);
      expect(result.saved).toEqual([preference]);
    }
    expect(offers(spoken)).toEqual(offers(typed));
  });
});

const providerId = 'anthropic-api';

test.each([
  ['the setting is off', { call: preferenceSave }],
  [
    'the model changes the words',
    {
      call: {
        ...preferenceSave,
        arguments: { statement: `${preference} 항상이요.` },
      },
      automatic: true as const,
    },
  ],
])('nothing the model offers is kept when %s', async (_, request) => {
  const { typed, spoken } = await both(providerId, {
    words: preference,
    ...request,
  });
  for (const result of [typed, spoken]) {
    expect(result.offered.flat()).toContain(ids.ordinaryMemory);
    expect(result.asked).toEqual([]);
    expect(result.saved).toEqual([]);
  }
});

test('an earlier statement can be saved in both', async () => {
  const statement = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
  const { typed, spoken } = await both(providerId, {
    before: [statement],
    words: '아까 한 이야기를 남겨 둘 수 있을까요?',
    call: { name: ids.priorStatement, arguments: { userMessage: statement } },
  });
  for (const result of [typed, spoken]) {
    expect(result.asked).toEqual([statement]);
    expect(result.saved).toEqual([statement]);
  }
  expect(spoken.answer).toBe(spoken.shown);
  expect(offers(spoken)).toEqual(offers(typed));
});

test('both say that nothing was saved when no answer is stored', async () => {
  const { typed, spoken } = await both(providerId, { words, call: answerSave });
  for (const result of [typed, spoken]) {
    expect(result.steps).toEqual([]);
    expect(result.savedAnswers).toEqual([]);
    expect(result.shown).toBe(t('savedMemory.missingGeneratedTarget'));
  }
  expect(spoken.answer).toBe(spoken.shown);
});

test('repeating the request saves nothing twice and says so in both', async () => {
  const { typed, spoken } = await both(providerId, {
    before: [question],
    words,
    call: answerSave,
    again: true,
  });
  for (const result of [typed, spoken]) {
    expect(result.savedAnswers).toHaveLength(1);
    expect(result.shown).toBe(t('savedMemory.missingGeneratedTarget'));
  }
  expect(spoken.answer).toBe(spoken.shown);
});

test('a spoken turn left in the background keeps nothing by itself', async () => {
  const result = await rememberInApp(providerId, {
    words: preference,
    call: preferenceSave,
    automatic: true,
    leaves: true,
    spoken: true,
  });
  expect(result.steps).toContain('model');
  expect(result.saved).toEqual([]);
});

test.each<[string, Partial<Request>]>([
  ['the user declines', { decline: true }],
  ...(['background', 'voice ended', 'newer utterance'] as Interruption[]).map(
    (meanwhile): [string, Partial<Request>] => [
      `interrupted: ${meanwhile}`,
      { meanwhile },
    ],
  ),
])('keeps and claims nothing when %s', async (_, change) => {
  const result = await rememberInApp(providerId, {
    before: [question],
    words,
    call: answerSave,
    spoken: true,
    ...change,
  });
  expect(result.asked).toEqual([result.heard]);
  expect(result.savedAnswers).toEqual([]);
  expect(result.answer).toBeUndefined();
  expect(result.shown).not.toBe(t('historyDisplay.savedConversationMemory'));
});
