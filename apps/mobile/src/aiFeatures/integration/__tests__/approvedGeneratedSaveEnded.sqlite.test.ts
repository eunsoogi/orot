import '../../../storage/testSupport/mockStoredSaveServices';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import {
  generatedSaveDeclarations,
  type GeneratedSaveToolId,
} from '../../../conversationTools/generatedSaveDeclarations';
import { t } from '../../../i18n';
import { getRagConversationCopy } from '../../../ragConversation/copy';
import { departingApp } from '../../../ragConversation/testSupport/departingApp';
import { mockDevice } from '../../../storage/testSupport/mockStoredSaveServices';
import {
  generatedSaveInConversation,
  type SaveEnd,
} from '../testSupport/generatedSaveInConversation';
import { pairRows } from '../../../../test-support/pairRows';

const installExecution = mockNativeModulePerTest('ConversationExecutionModule');
const models = [
  'com.apple.foundation-models',
  'chatgpt-plan:synthetic',
] as const;
type Shown = Parameters<typeof generatedSaveInConversation>[0]['shown'];
const originals = generatedSaveDeclarations.flatMap(({ name }) =>
  (['live', 'archived'] as const satisfies readonly Shown[]).flatMap(shown =>
    // A reopened list of visit questions is no target of this save.
    name === 'remember-visit-questions' && shown === 'archived'
      ? []
      : [[name, shown] as const],
  ),
);
const cases = (ends: readonly SaveEnd[], shown?: Shown) =>
  pairRows(
    originals
      .filter(original => !shown || original[1] === shown)
      .flatMap(original => ends.map(end => [...original, end] as const)),
    models,
  ).map(([row, model]) => [...row, model] as const);

const savedText = (tool: GeneratedSaveToolId) =>
  tool === 'remember-conversation-answer'
    ? t('historyDisplay.savedConversationMemory')
    : t('savedMemory.generatedReportSaved');

let screen: ReturnType<typeof captureDisplayTransitions> | undefined;

afterEach(() => {
  mockDevice.execution = undefined;
  screen?.restore();
  screen = undefined;
});

function save(
  input: Omit<Parameters<typeof generatedSaveInConversation>[0], 'app'>,
) {
  screen = captureDisplayTransitions();
  const app = departingApp(phase => screen?.move(phase));
  mockDevice.execution = app.execution;
  installExecution({
    encounterProtectedDataGeneration: app.encounterProtectedDataGeneration,
  });
  return generatedSaveInConversation({ ...input, app });
}

it.each(cases(['stop', 'expire']))(
  '%s of a %s original stores nothing when %s comes before the commit (%s)',
  async (tool, shown, end, providerId) => {
    const r = await save({ tool, shown, end, providerId, moment: 'in-write' });
    expect(r.ended).toBe(1);
    expect(r.requestRow).toBe('interrupted');
    expect(r.saved).toEqual([]);
    expect(r.busy).toBe(false);
    expect(r.last).toMatchObject({
      content: '',
      incomplete: true,
      activity:
        end === 'stop'
          ? getRagConversationCopy().progressCancelled
          : t('conversationInterruption.lease-denied'),
    });
  },
);

it.each([
  ...cases(['stop', 'expire']),
  // The tests of the save moments cover a live original for these two.
  ...cases(['leave', 'lock'], 'archived'),
])(
  '%s of a %s original says that it is saved when %s comes after the commit (%s)',
  async (tool, shown, end, providerId) => {
    const r = await save({
      tool,
      shown,
      end,
      providerId,
      moment: 'after-commit',
    });
    expect(r.ended).toBe(1);
    // A stop really ends the stored request before the save is confirmed.
    if (end === 'stop') expect(r.requestRow).toBe('interrupted');
    expect(r.saved).toHaveLength(1);
    expect(r.busy).toBe(false);
    expect(r.error).toBe('');
    expect(r.last?.content).toContain(savedText(tool));
    expect(r.last?.incomplete).toBeFalsy();
  },
);

it.each(
  cases(['leave', 'lock'], 'archived').filter(
    ([tool, , end]) =>
      tool !== 'remember-conversation-answer' || end !== 'lock',
  ),
)(
  '%s of a %s original is stored once after the return when %s comes before the commit (%s)',
  async (tool, shown, end, providerId) => {
    const r = await save({ tool, shown, end, providerId, moment: 'in-write' });
    expect(r.ended).toBe(1);
    expect(r.saved).toHaveLength(1);
    expect(r.error).toBe('');
    expect(r.last?.content).toContain(savedText(tool));
  },
);

it.each(models)(
  'an interrupted archived answer save does not write after unlock (%s)',
  async providerId => {
    const tool = 'remember-conversation-answer';
    const r = await save({
      tool,
      shown: 'archived',
      end: 'lock',
      providerId,
      moment: 'in-write',
    });
    expect(r.ended).toBe(1);
    expect(r.saved).toEqual([]);
    expect(r.busy).toBe(false);
    expect(r.last?.content ?? '').not.toContain(savedText(tool));
  },
);

it.each(cases(['none']))(
  '%s of a %s original is confirmed from the stored entry when an error follows the commit (%s, %s)',
  async (tool, shown, end, providerId) => {
    const r = await save({
      tool,
      shown,
      end,
      providerId,
      moment: 'after-commit',
      alsoAfterCommit: 'error',
    });
    expect(r.ended).toBe(1);
    expect(r.saved).toHaveLength(1);
    expect(r.error).toBe('');
    expect(r.last?.content).toContain(savedText(tool));
  },
);

it.each(cases(['stop']))(
  '%s of a %s original is not confirmed when another model is in use after the commit and the %s (%s)',
  async (tool, shown, end, providerId) => {
    const r = await save({
      tool,
      shown,
      end,
      providerId,
      moment: 'after-commit',
      alsoAfterCommit: 'other-model',
    });
    expect(r.ended).toBe(1);
    expect(r.saved).toHaveLength(1);
    expect(r.last).toMatchObject({ content: '', incomplete: true });
  },
);
