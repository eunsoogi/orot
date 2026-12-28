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
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { answer as structuredAnswer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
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
const providerInternalFailure =
  getRagConversationFailureCopy('provider_internal');

describe('Disease Possibility error ownership and inline alert behavior', () => {
  const originalAppState = AppState.currentState;
  beforeEach(() => {
    AppState.currentState = 'active';
  });
  afterEach(() => {
    AppState.currentState = originalAppState;
  });

  test.each([
    ['provider_internal', providerInternalFailure],
    ['unavailable', genericGenerationFailure],
  ] as const)(
    'keeps visible prior report uncovered, distinguishes %s copy, and renders a dismissible inline alert',
    async (failureKind, expectedCopy) => {
      installProtection(true);
      const f = await healthContextFixture();
      const api = await openFixture(f);
      const { send: baseSend } = stockSender(f);
      let callCount = 0;
      const send: PossibilitySurfaceSend = jest.fn(async (...args) => {
        callCount += 1;
        if (callCount === 1) return baseSend(...args);
        return { status: 'failure', kind: failureKind } as const;
      });
      const store = api.newStore(false);
      const optionalNotice =
        '새로 가져온 문서가 아직 이 보고서에 반영되지 않았어요.';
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
            documentNotices={[optionalNotice]}
          />,
        );
        await fireEvent.press(
          await screen.findByTestId('overview-create-possibility'),
        );
        expect(
          await screen.findByText(structuredAnswer.observations),
        ).toBeVisible();

        await fireEvent.press(
          screen.getByTestId('overview-create-possibility'),
        );
        await waitFor(() => {
          const row = store.getSnapshot().sessions.find(s => s.id === id);
          expect(row?.busy).toBe(false);
          expect(row?.error).toBe(expectedCopy);
        });

        expect(providerInternalFailure).not.toBe(genericGenerationFailure);
        expect(screen.getByText(structuredAnswer.observations)).toBeVisible();
        expect(
          screen.getByTestId('overview-possibility-document-notice-0'),
        ).toHaveTextContent(optionalNotice);
        expect(
          screen.queryByTestId('overview-assistant-reply-bubble'),
        ).toBeNull();
        expect(
          screen.getByTestId('overview-possibility-inline-error'),
        ).toBeVisible();
        expect(screen.getAllByTestId('rag-conversation-error')).toHaveLength(1);
        expect(screen.getByTestId('rag-conversation-error')).toHaveTextContent(
          expectedCopy,
        );
        await fireEvent.press(
          screen.getByTestId('overview-possibility-error-dismiss'),
        );
        expect(screen.queryByTestId('rag-conversation-error')).toBeNull();
        expect(screen.getByText(structuredAnswer.observations)).toBeVisible();
      } finally {
        await view?.unmount();
        store.dispose();
        f.close();
      }
    },
  );

  test('isolates unrelated ordinary chat failures from visible Disease Possibility reports and supports retry', async () => {
    installProtection(true);
    const f = await healthContextFixture();
    const api = await openFixture(f);
    const { send: baseSend } = stockSender(f);
    let attempt = 0;
    const send: PossibilitySurfaceSend = jest.fn(async (...args) => {
      attempt += 1;
      if (attempt === 2)
        return { status: 'failure', kind: 'provider_internal' } as const;
      return baseSend(...args);
    });
    const store = api.newStore(false);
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
      await waitFor(() =>
        expect(screen.getByTestId('rag-conversation-error')).toHaveTextContent(
          providerInternalFailure,
        ),
      );

      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await waitFor(() => {
        const row = store.getSnapshot().sessions.find(s => s.id === id);
        expect(row?.busy).toBe(false);
        expect(row?.error).toBe('');
      });
      expect(screen.queryByTestId('rag-conversation-error')).toBeNull();

      await act(async () => {
        store.setDraft(id, 'Synthetic ordinary chat question');
        await store.send(id, async () => ({
          status: 'failure',
          kind: 'unavailable',
        }));
      });
      // Ordinary chat failures never bleed into the Possibility inline error slot,
      // yet still render once as a dismissible floating alert on Overview.
      expect(screen.getByText(structuredAnswer.observations)).toBeVisible();
      expect(
        screen.queryByTestId('overview-possibility-inline-error'),
      ).toBeNull();
      const floatingAlerts = screen.getAllByTestId('rag-conversation-error');
      expect(floatingAlerts).toHaveLength(1);
      expect(floatingAlerts[0]?.props.accessibilityRole).toBe('alert');
      expect(floatingAlerts[0]?.props.accessible).not.toBe(false);
      await fireEvent.press(
        screen.getByTestId('overview-floating-error-dismiss'),
      );
      expect(screen.queryByTestId('rag-conversation-error')).toBeNull();
    } finally {
      await view?.unmount();
      store.dispose();
      f.close();
    }
  });
});
