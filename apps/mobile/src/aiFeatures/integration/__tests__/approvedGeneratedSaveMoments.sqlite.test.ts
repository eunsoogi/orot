import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import {
  generatedSaveDeclarations,
  type GeneratedSaveToolId,
} from '../../../conversationTools/generatedSaveDeclarations';
import { t } from '../../../i18n';
import { departingApp } from '../../../ragConversation/testSupport/departingApp';
import { mockDevice } from '../../../storage/testSupport/mockStoredSaveServices';
import { runApprovedGeneratedSaveMoment } from '../testSupport/approvedSaveMomentFixture';
import { pairRows } from '../../../../test-support/pairRows';

const installExecution = mockNativeModulePerTest('ConversationExecutionModule');
const models = [
  'com.apple.foundation-models',
  'chatgpt-plan:synthetic',
] as const;
const tools = generatedSaveDeclarations.map(d => d.name);

function expectedSavedText(tool: GeneratedSaveToolId) {
  return tool === 'remember-conversation-answer'
    ? t('historyDisplay.savedConversationMemory')
    : t('savedMemory.generatedReportSaved');
}

let screen: ReturnType<typeof captureDisplayTransitions> | undefined;

function makeApp() {
  screen = captureDisplayTransitions();
  const app = departingApp(phase => screen?.move(phase));
  mockDevice.execution = app.execution;
  installExecution({
    encounterProtectedDataGeneration: app.encounterProtectedDataGeneration,
  });
  return app;
}

afterEach(() => {
  mockDevice.execution = undefined;
  screen?.restore();
  screen = undefined;
});

describe('approved generated saves across departure and lock moments', () => {
  const matrix = pairRows(
    tools.flatMap(tool =>
      (
        [
          ['asked', 'leave'],
          ['in-write', 'leave'],
          ['in-write', 'lock'],
          ['after-commit', 'leave'],
          ['after-commit', 'lock'],
        ] as const
      )
        .filter(
          ([moment, event]) =>
            !(
              tool === 'remember-conversation-answer' &&
              moment === 'in-write' &&
              event === 'lock'
            ),
        )
        .map(row => [tool, ...row] as const),
    ),
    models,
  ).map(([row, providerId]) => [...row, providerId] as const);

  it.each(matrix)(
    '%s stores once and reports saved on %s %s (%s)',
    async (tool, moment, interruption, providerId) => {
      const app = makeApp();
      const result = await runApprovedGeneratedSaveMoment({
        tool,
        providerId,
        app,
        moment,
        interruption,
        repeat: true,
      });
      expect(result.triggered).toBe(1);
      expect(result.writesWhileAway).toBe(0);
      expect(result.modelCallsWhileAway).toBe(0);
      expect(result.saved).toHaveLength(1);
      expect(result.first).toMatchObject({
        status: 'answer',
        answer: expect.stringContaining(expectedSavedText(tool)),
      });
      expect(result.second?.status).toBe('answer');
    },
    30000,
  );

  it.each(models)(
    'an explicitly requested answer save rolls back on lock and only a new request writes (%s)',
    async providerId => {
      const result = await runApprovedGeneratedSaveMoment({
        tool: 'remember-conversation-answer',
        providerId,
        app: makeApp(),
        moment: 'in-write',
        interruption: 'lock',
        repeat: true,
      });
      expect(result.triggered).toBe(1);
      expect(result.savedBeforeRepeat).toHaveLength(0);
      expect(result.first).toMatchObject({ status: 'failure' });
      expect(result.second).toMatchObject({ status: 'answer' });
      expect(result.saved).toHaveLength(1);
      expect(result.writesWhileAway).toBe(0);
    },
    30000,
  );

  it('refuses a held save when the request owner is replaced while away', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-daily-report',
      providerId: models[0],
      app,
      moment: 'in-write',
      interruption: 'leave',
      onHeld: ({ retireOwner }) => retireOwner(),
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(0);
    expect(result.first.status).not.toBe('answer');
  });

  it('refuses a held save when the selected model changes while away', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-health-summary',
      providerId: models[1],
      app,
      moment: 'in-write',
      interruption: 'leave',
      onHeld: ({ changeModel }) => changeModel(),
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(0);
    expect(result.first.status).not.toBe('answer');
  });

  it('refuses held visit questions when other content is shown while away', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-visit-questions',
      providerId: models[0],
      app,
      moment: 'in-write',
      interruption: 'leave',
      onHeld: ({ changeShown }) => changeShown(),
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(0);
    expect(result.first).toMatchObject({
      status: 'answer',
      unsavedAnswerMemory: true,
    });
  });

  it.each(models)(
    'keeps model-selected visit questions when a photo is attached during the save (%s)',
    async providerId => {
      const result = await runApprovedGeneratedSaveMoment({
        tool: 'remember-visit-questions',
        providerId,
        app: makeApp(),
        moment: 'in-write',
        interruption: 'leave',
        onHeld: ({ attachPhoto }) => attachPhoto(),
      });
      expect(result.triggered).toBe(1);
      expect(result.saved).toHaveLength(1);
      expect(result.first).toMatchObject({
        status: 'answer',
        answer: expectedSavedText('remember-visit-questions'),
      });
    },
  );

  it('stops with nothing saved when the person stops before the write commits', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-conversation-answer',
      providerId: models[0],
      app,
      moment: 'in-write',
      interruption: 'stop',
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(0);
    expect(result.first).toMatchObject({
      status: 'failure',
      kind: 'cancelled',
    });
  });

  it('stops with nothing saved when iOS denies a renewed lease before the write', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-daily-report',
      providerId: models[0],
      app,
      moment: 'in-write',
      interruption: 'expire',
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(0);
    expect(result.first).toMatchObject({
      status: 'failure',
      kind: 'cancelled',
    });
  });

  it('keeps the entry and reports saved when the person stops right after the commit', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-conversation-answer',
      providerId: models[0],
      app,
      moment: 'after-commit',
      interruption: 'stop',
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(1);
    expect(result.first).toMatchObject({
      status: 'answer',
      answer: expectedSavedText('remember-conversation-answer'),
    });
  });

  it('keeps the entry and reports saved when iOS denies renewal right after the commit', async () => {
    const app = makeApp();
    const result = await runApprovedGeneratedSaveMoment({
      tool: 'remember-visit-questions',
      providerId: models[1],
      app,
      moment: 'after-commit',
      interruption: 'expire',
    });
    expect(result.triggered).toBe(1);
    expect(result.saved).toHaveLength(1);
    expect(result.first).toMatchObject({
      status: 'answer',
      answer: expectedSavedText('remember-visit-questions'),
    });
  });
});
