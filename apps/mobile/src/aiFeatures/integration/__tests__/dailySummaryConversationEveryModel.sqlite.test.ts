import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { AppState } from 'react-native';
import { modelReply } from '../testSupport/rememberingModel';
import { typedRemember } from '../testSupport/typedRememberFixture';

const cloud = ['synthetic-tools', 'chatgpt-plan:synthetic'];
const dailySummary = true as const;

let phase: typeof AppState.currentState;
beforeAll(() => {
  phase = AppState.currentState;
  AppState.currentState = 'active';
});
afterAll(() => {
  AppState.currentState = phase;
});

test.each([
  '이 요약에서 어젯밤 잠은 어땠어?',
  'What should I look at first in this summary?',
])(
  'every model answers what is typed in a conversation opened from a Daily Summary: %s',
  async question => {
    const onDevice = await typedRemember(APPLE_PROVIDER_ID, {
      question,
      dailySummary,
    });
    expect(onDevice.steps).toEqual(['model']);
    expect(onDevice.outcome).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining(modelReply),
    });
    for (const providerId of cloud)
      expect(
        await typedRemember(providerId, { question, dailySummary }),
      ).toEqual(onDevice);
  },
);

test.each(cloud)(
  'without consent %s receives nothing from that conversation',
  async providerId => {
    const result = await typedRemember(providerId, {
      question: '이 요약에서 어젯밤 잠은 어땠어?',
      dailySummary,
      consent: false,
    });
    expect(result.steps).toEqual([]);
    expect(result.outcome).toMatchObject({
      status: 'failure',
      kind: 'consent_required',
    });
  },
);
