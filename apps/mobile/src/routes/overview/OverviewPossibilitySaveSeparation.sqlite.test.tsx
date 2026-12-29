import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { RetainedSourceInvalidError } from '../../aiFeatures/integration/retainedSourceError';
import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { answer as structuredAnswer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import {
  MountedPossibilitySurface,
  type PossibilitySurfaceSend,
} from './testSupport/possibilityErrorSurfaceFixture';

registerOverviewNativeSceneFixture();

const genericGenerationFailure = getRagConversationFailureCopy('unavailable');
const saveFailedCopy = t('ragConversation.conversation.answerSaveFailed');
const saveSourceUnavailableCopy = t(
  'ragConversation.conversation.answerSaveSourceUnavailable',
);

function interceptNextArtifactInsert(
  physical: Awaited<ReturnType<typeof healthContextFixture>>['database'],
  shouldFail: () => boolean,
  onFailed: () => void,
) {
  const origTx = physical.transaction.bind(physical);
  return jest.spyOn(physical, 'transaction').mockImplementation(work =>
    origTx(tx =>
      work({
        ...tx,
        execute: (query, params) => {
          if (
            shouldFail() &&
            /INSERT INTO conversation_artifacts\b/u.test(query)
          ) {
            onFailed();
            throw new Error('Synthetic retryable write failure');
          }
          return tx.execute(query, params);
        },
      }),
    ),
  );
}

describe('Disease Possibility save separation and AppState retention', () => {
  const originalAppState = AppState.currentState;
  beforeEach(() => {
    AppState.currentState = 'active';
  });
  afterEach(() => {
    AppState.currentState = originalAppState;
  });

  test('preserves non-retryable save failure copy without overwriting it with a false generation failure', async () => {
    installProtection(true);
    const f = await healthContextFixture();
    const api = await openFixture(f);
    const { send: baseSend } = stockSender(f);
    let firstDone = false;
    const appendSpy = jest.spyOn(api.storage, 'append');
    const interruptSpy = jest.spyOn(api.storage, 'interruptRequest');
    const store = createConversationSessions({
      ...api.sessionOptions(false),
      retention: createConversationSessionRetention({
        openStorage: async () => api.storage,
        createId: () => `synthetic-save-sep-${firstDone ? '2' : '1'}`,
        now: () => now,
      }),
    });
    const send: PossibilitySurfaceSend = jest.fn(
      async (q, h, signal, observer, entry) => {
        if (!firstDone) {
          const res = await baseSend(q, h, signal, observer, entry);
          firstDone = true;
          return res;
        }
        appendSpy.mockRejectedValueOnce(
          new RetainedSourceInvalidError(
            'Synthetic source invalid during save',
          ),
        );
        interruptSpy.mockRejectedValueOnce(
          new Error('Synthetic DB unavailable during interruption fence'),
        );
        return baseSend(q, h, signal, observer, entry);
      },
    );
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session');
      view = await render(
        <MountedPossibilitySurface
          store={store}
          send={send}
          openDatabase={api.openDatabase}
          database={api.database}
        />,
      );
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      expect(
        await screen.findByText(structuredAnswer.observations),
      ).toBeVisible();

      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => {
        const row = store.getSnapshot().sessions.find(s => s.id === id);
        expect(row?.busy).toBe(false);
        expect(row?.error).toBe(saveSourceUnavailableCopy);
      });

      const row = store.getSnapshot().sessions.find(s => s.id === id)!;
      expect(row.errorKind).toBe('save');
      expect(row.error).not.toBe(genericGenerationFailure);
      expect(screen.getAllByTestId('rag-conversation-error')).toHaveLength(1);
      expect(interruptSpy).not.toHaveBeenCalled();
    } finally {
      await view?.unmount();
      appendSpy.mockRestore();
      interruptSpy.mockRestore();
      store.dispose();
      f.close();
    }
  });

  test('renders a single retryable save failure alert, recovers on retry, blocks mutated retry, and preserves AppState', async () => {
    const protection = installProtection(true);
    const f = await healthContextFixture();
    const api = await openFixture(f);
    const { send, generate } = stockSender(f);
    let failNextInsert = false;
    const txSpy = interceptNextArtifactInsert(
      f.database,
      () => failNextInsert,
      () => {
        failNextInsert = false;
      },
    );
    const store = api.newStore(false);
    const ownership = { isCurrent: () => true, subscribe: () => () => {} };
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session');
      view = await render(
        <MountedPossibilitySurface
          store={store}
          send={send}
          ownership={ownership}
          openDatabase={api.openDatabase}
          database={api.database}
        />,
      );
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      expect(
        await screen.findByText(structuredAnswer.observations),
      ).toBeVisible();

      await act(async () => {
        AppState.currentState = 'inactive';
        protection.phase();
        AppState.currentState = 'background';
        protection.phase();
        AppState.currentState = 'active';
        protection.phase();
      });
      expect(screen.getByText(structuredAnswer.observations)).toBeVisible();

      failNextInsert = true;
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => {
        const row = store.getSnapshot().sessions.find(s => s.id === id);
        expect(row?.unsavedCount).toBe(1);
      });
      expect(screen.getAllByTestId('rag-conversation-error')).toHaveLength(1);
      expect(screen.getByTestId('rag-conversation-error')).toHaveTextContent(
        saveFailedCopy,
      );
      await act(async () => {
        await fireEvent.press(
          screen.getByRole('button', {
            name: t('ragConversation.conversation.retrySave'),
          }),
        );
      });
      await waitFor(() => {
        const row = store.getSnapshot().sessions.find(s => s.id === id);
        expect(row?.unsavedCount).toBe(0);
        expect(row?.error).toBe('');
      });
      expect(generate).toHaveBeenCalledTimes(2);

      failNextInsert = true;
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => {
        expect(
          store.getSnapshot().sessions.find(s => s.id === id)?.unsavedCount,
        ).toBe(1);
      });
      await f.repository.put('health_observation', {
        ...healthObservation(
          'synthetic-mutated-before-retry',
          'heart_rate',
          '2026-10-03T12:00:00Z',
        ),
        ingestedAt: '2026-10-04T00:00:00Z',
      });
      await act(async () => {
        await fireEvent.press(
          screen.getByRole('button', {
            name: t('ragConversation.conversation.retrySave'),
          }),
        );
      });
      await waitFor(() => {
        expect(store.getSnapshot().sessions.find(s => s.id === id)?.error).toBe(
          t('ragConversation.conversation.answerSaveSourceChanged'),
        );
      });
    } finally {
      await view?.unmount();
      txSpy.mockRestore();
      store.dispose();
      f.close();
    }
  });
});
