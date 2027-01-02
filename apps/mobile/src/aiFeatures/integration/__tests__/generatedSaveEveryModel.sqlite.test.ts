import { typedGeneratedSave as typedSave } from '../testSupport/typedGeneratedSave';
import { AppState } from 'react-native';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import { generatedSaveDeclarations } from '../../../conversationTools/generatedSaveDeclarations';
import { t } from '../../../i18n';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';

let phase: typeof AppState.currentState;
beforeAll(() => {
  phase = AppState.currentState;
  AppState.currentState = 'active';
});
afterAll(() => {
  AppState.currentState = phase;
});

const tools = generatedSaveDeclarations.map(({ name }) => name);
const models = [
  APPLE_PROVIDER_ID,
  'chatgpt-plan:synthetic',
  'anthropic-api',
  'synthetic-tools',
];
const commands = [
  ['remember-conversation-answer', '이 답변 기억해 줘'],
  ['remember-daily-report', '이 일일 보고서를 보관해 주세요'],
  ['remember-possibilities-report', '이 질병 가능성 보고서를 저장해 줘'],
  ['remember-health-summary', '그 건강 요약 기억해 줘'],
  ['remember-visit-questions', '진료 질문 저장해 줘'],
] as const;

describe.each(models)('typed saves on %s', providerId => {
  test.each(tools)('saves exactly the stored original: %s', async tool => {
    const result = await typedSave(tool, providerId);
    expect(result.outcome).toMatchObject({ status: 'answer' });
    expect(JSON.stringify(result.outcome)).not.toContain('Untrusted');
    expect(result.saved).toEqual([result.id]);
    expect(result.generate).toHaveBeenCalledTimes(1);
  });
  test.each(commands)(
    'saves it when the message only names it: %s',
    async (tool, request) => {
      const result = await typedSave(tool, providerId, { request });
      expect(result.outcome).toMatchObject({ status: 'answer' });
      expect(result.saved).toEqual([result.id]);
    },
  );
});

const failures: Record<
  string,
  NonNullable<NonNullable<Parameters<typeof typedSave>[2]>['meanwhile']>
> = {
  'another session': async (original, view) => {
    view.setLease({ id: 'foreign', version: 0 });
    await original.moveToAnotherSession();
  },
  'an expired lease': async (original, view) => {
    view.setLease({ ...original.session, version: 1 });
    await original.expireSession();
  },
  'another run': (_original, _view, retireRun) => retireRun(),
  'a changed original': original => original.change(),
};

describe.each(Object.keys(failures))('%s', reason => {
  test.each(tools)('refuses the typed save: %s', async tool => {
    const result = await typedSave(tool, 'synthetic-tools', {
      meanwhile: failures[reason],
    });
    expect(result.saved).toEqual([]);
    expect(JSON.stringify(result.outcome)).not.toContain(
      t('savedMemory.generatedReportSaved'),
    );
    expect(result.outcome).not.toHaveProperty('committedAnswerMemory', true);
  });
});

test.each(commands)(
  'says there is nothing to save without asking the model: %s',
  async (tool, request) => {
    const result = await typedSave(tool, 'synthetic-tools', {
      request,
      nothingStored: true,
    });
    expect(result.outcome).toMatchObject({
      status: 'answer',
      answer: t('savedMemory.missingGeneratedTarget'),
    });
    expect(result.generate).not.toHaveBeenCalled();
    expect(result.saved).toEqual([]);
  },
);

test.each(
  tools.flatMap(tool =>
    (
      [
        'another app',
        'another conversation',
        'a model check after returning',
      ] as const
    ).map(departure => [tool, departure] as const),
  ),
)(
  'saves %s once and reports it after leaving for %s',
  async (tool, departure) => {
    const app = captureDisplayTransitions();
    try {
      const result = await typedSave(tool, 'synthetic-tools', {
        meanwhile(_original, { store }) {
          if (departure === 'another app') {
            app.move('inactive');
            app.move('background');
            app.move('active');
            return;
          }
          const snapshot = store.getSnapshot();
          jest.spyOn(store, 'getSnapshot').mockReturnValue(
            departure === 'another conversation'
              ? { ...snapshot, activeId: snapshot.activeId + 1 }
              : {
                  ...snapshot,
                  sessions: snapshot.sessions.map(session => ({
                    ...session,
                    modelSelectionPending: true,
                  })),
                },
          );
        },
      });
      expect(result.outcome).toMatchObject({
        status: 'answer',
        answer: t(
          tool === 'remember-conversation-answer'
            ? 'historyDisplay.savedConversationMemory'
            : 'savedMemory.generatedReportSaved',
        ),
        committedAnswerMemory: true,
      });
      expect(result.saved).toEqual([result.id]);
    } finally {
      app.restore();
    }
  },
);
