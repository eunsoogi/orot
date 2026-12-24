import {
  bindImageInputPort,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { createElement, type PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { readMeal } from '@orot/storage';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  createDietMenuAnalysisPorts,
  DietMenuAnalysisContext,
} from '../dietMenuAnalysisPorts';
import { dietClassificationModelStore } from '../dietClassificationModel';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
  subscribeMealMenuSelection,
} from '../mealMenuClassificationModel';
import {
  agreeToMealMenuAutoAnalysis,
  createMealMenuAutoAnalysisStore,
} from '../mealMenuAutoAnalysisSetting';
import { createDietSession } from '../dietSession';
import type { DietRouteActions } from '../dietRouteActions';
import { useDietMenuFind } from '../useDietMenuFind';
import { fakeDietMenuAnalysis } from '../testSupport/dietMenuAnalysisSupport';
import {
  fakePhotoInput,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../aiFeatures/integration/provider', () => ({
  ...jest.requireActual('../../aiFeatures/integration/provider'),
  resolveSelectedAiProvider: jest.fn(),
}));

const modelPair = (modelId: string) => ({
  providerId: 'synthetic-platform',
  modelId,
});
const prior = modelPair('prior');
const menu = modelPair('menu');
const day = modelPair('day');

test('the menu action uses only the saved menu photo port and retires stale approvals after selection changes', async () => {
  await providerSelectionStore.save(prior);
  await mealMenuClassificationModelStore.save(menu);
  await dietClassificationModelStore.save(day);
  const f = await lookupFixture();
  try {
    await f.addMeal('menu-run');
    const send = jest.fn(async () => '된장국');
    jest
      .mocked(resolveSelectedAiProvider)
      .mockImplementation(async ({ selectionStore } = {}) => {
        const selection = await selectionStore?.load();
        if (!selection) return { status: 'selection-required' };
        const provider: LanguageModelProvider = {
          id: selection.providerId,
          displayName: 'Synthetic local provider',
          kind: 'language-model',
          capabilities: {
            inputTypes: ['text', 'image'],
            streaming: false,
            structuredOutput: false,
            toolCalling: false,
          },
          generate: jest.fn(),
        };
        bindImageInputPort(provider, {
          model: selection.modelId,
          destination: 'on-device',
          send,
        });
        return {
          status: 'ready',
          provider,
          selection,
          modelId: selection.modelId,
          recipient: 'Synthetic destination',
          remoteProcessing: false,
          option: {
            provider,
            modelId: selection.modelId,
            displayName: selection.modelId,
            privacyBoundary: 'on-device',
            availability: { status: 'available' },
          },
        };
      });
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => ({ status: 'unavailable' }),
      captureModel: captureMealMenuModel,
      setting: f.setting,
      consent: f.consent,
      store: f.store,
      photos: f.photoSource,
      resolveCatalog: async () => new Map(),
      fence: () => () => true,
      subscribeModel: () => () => {},
    });
    const first = await ports.check('manual');
    if (first.status !== 'consent_required')
      throw new Error('Expected first exact approval.');
    expect(first.input.modelId).toBe(menu.modelId);

    await mealMenuClassificationModelStore.save(prior);
    expect(await ports.agree(first.input)).toBe(false);
    expect(f.receipts.digests.size).toBe(0);
    await mealMenuClassificationModelStore.save(menu);
    const next = await ports.check('manual');
    if (next.status !== 'consent_required')
      throw new Error('Expected fresh approval.');
    expect(await ports.agree(next.input)).toBe(true);

    const ready = await ports.check('manual');
    if (ready.status !== 'ready')
      throw new Error('Expected approved photo port.');
    await providerSelectionStore.save(day);
    await ports.run({
      mealIds: ['menu-run'],
      photoInput: ready.input,
      signal: new AbortController().signal,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (await readMeal(f.database, 'menu-run'))?.meal.menuItems[0]?.name,
    ).toBe('된장국');
    expect(await dietClassificationModelStore.loadStrict()).toEqual(day);
  } finally {
    f.close();
  }
});

test('ownership lost in held SQLite DML rolls back the automatic menu state', async () => {
  const queue = openOpSqliteFileQueue();
  const store = createMealMenuAutoAnalysisStore(queue.database);
  const submitted = deferred();
  const hold = deferred();
  let current = true;
  try {
    expect(await store.read()).toEqual({ state: 'unasked' });
    queue.delayWorker(async sql => {
      if (!sql.startsWith('INSERT INTO meal_menu_auto_analysis')) return;
      submitted.resolve();
      await hold.promise;
    });
    const agreeing = agreeToMealMenuAutoAnalysis({
      store,
      current: () => current,
      target: { ...menu, recipient: 'Synthetic destination' },
      consent: {
        grant: async () => 'a'.repeat(64),
        has: async () => false,
        hasDigest: async () => false,
        earlierQuestionOpen: async () => false,
        closeEarlierQuestion: async () => undefined,
      },
    }).catch(() => false);
    await submitted.promise;
    current = false;
    hold.resolve();
    await expect(agreeing).resolves.toBe(false);
    await expect(store.read()).resolves.toEqual({ state: 'unasked' });
  } finally {
    hold.resolve();
    await queue.close();
  }
});

test('Conversation changes recheck inherited Menu, never an explicitly selected Menu', async () => {
  await mealMenuClassificationModelStore.save(menu);
  const notify = jest.fn();
  const stop = subscribeMealMenuSelection(notify);
  try {
    await providerSelectionStore.save(prior);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(notify).not.toHaveBeenCalled();

    await mealMenuClassificationModelStore.clear();
    await waitFor(() => expect(notify).toHaveBeenCalled());
    notify.mockClear();
    await providerSelectionStore.save(day);
    await waitFor(() => expect(notify).toHaveBeenCalled());
  } finally {
    stop();
  }
});

test('an actual held menu button click is not retired by unrelated Conversation selection', async () => {
  await mealMenuClassificationModelStore.save(menu);
  const photo = fakePhotoInput(() => ({ status: 'text', text: '된장국' }));
  const offered = { status: 'ready', input: photo.input } as const;
  const ports = fakeDietMenuAnalysis({ gate: offered });
  ports.subscribeModel.mockImplementation(subscribeMealMenuSelection);
  const session = createDietSession();
  const actions: DietRouteActions = {
    push: jest.fn(() => ({
      name: 'diet-menu-analysis' as const,
      key: 'synthetic-analysis',
    })),
    replace: () => null,
    onBack: async () => true,
    onHome: async () => true,
  };
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(
      DietMenuAnalysisContext.Provider,
      { value: () => ports },
      children,
    );
  const view = await renderHook(
    () => useDietMenuFind({ mealId: 'meal', session, actions }),
    { wrapper },
  );
  const held = deferred<typeof offered>();
  await waitFor(() =>
    expect(view.result.current.state.status).toBe('available'),
  );
  ports.check.mockImplementationOnce(() => held.promise);
  let opening!: Promise<void>;
  await act(() => {
    opening = view.result.current.find();
  });
  expect(view.result.current.opening).toBe(true);
  await act(async () => {
    await providerSelectionStore.save(prior);
  });
  await act(async () => {
    held.resolve(offered);
    await opening;
  });
  expect(actions.push).toHaveBeenCalledTimes(1);
  expect(actions.push).toHaveBeenCalledWith('diet-menu-analysis');
  expect(session.getState().analysis?.gate).toBe(offered);
});
