import { gate } from '../../../test-support/deferred';
jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (text: string) =>
    require('node:crypto').createHash('sha256').update(text).digest('hex'),
}));
import type { LanguageModelProvider } from '@orot/model-runtime';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportService } from '../../aiFeatures/integration/dailyReportService';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { dailyTestConsent } from '../../aiFeatures/integration/testSupport/dailyTestConsent';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { ConversationHistory } from '../ConversationHistory';
import { createConversationSessions } from '../conversationSessions';

test.each([
  'current',
  'calendar revoked',
  'calendar changes after proof',
  'stopped',
] as const)(
  'fresh Daily report waits for both independently started proofs before Read: %s',
  async mode => {
    const f = openSqliteTestDatabase(':memory:');
    const sessions = createConversationSessions();
    const heldHealth = gate();
    const heldCalendar = gate();
    const heldResponse = gate();
    const calendar = calendarFixture();
    const activeProvider = reportProvider();
    const generate = activeProvider.generate.bind(activeProvider);
    const providerBoundary: LanguageModelProvider = activeProvider;
    let providerStart: (() => void) | undefined;
    const dispatch = jest
      .spyOn(providerBoundary, 'generate')
      .mockImplementation(async (request, options) => {
        providerStart = options?.onResponseStarted;
        await heldResponse.wait;
        return generate(request);
      });
    let nextTransactionIsReproof = false;
    const healthEntered = jest.fn();
    const calendarEntered = jest.fn();
    const transaction = f.database.transaction.bind(f.database);
    const wrap = jest
      .spyOn(f.database, 'transaction')
      .mockImplementation(async operation => {
        if (nextTransactionIsReproof) {
          nextTransactionIsReproof = false;
          healthEntered();
          await heldHealth.wait;
        }
        return transaction(operation);
      });
    const query = calendar.bridge.listEventsInRange.bind(calendar.bridge);
    let authorizationCompleted = false;
    let calendarProofHeld = false;
    jest
      .spyOn(calendar.bridge, 'listEventsInRange')
      .mockImplementation(async (...args) => {
        if (authorizationCompleted && !calendarProofHeld) {
          calendarProofHeld = true;
          calendarEntered();
          await heldCalendar.wait;
        }
        return query(...args);
      });
    const run = createDailyReportService({
      database: f.database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'synthetic-receipt-run',
      consent: dailyTestConsent(async () => {
        // The shared graph also proves sources before asking consent. Hold the
        // two independent reproofs of the exact authorized payload.
        authorizationCompleted = true;
        nextTransactionIsReproof = true;
        return 'authorized';
      }),
      resolveSelected: async () => selectedReportProvider(activeProvider, true),
      calendarReader: calendar.read,
    });
    function History() {
      const session = useSyncExternalStore(
        sessions.subscribe,
        sessions.getSnapshot,
      ).sessions[0]!;
      return (
        <ConversationHistory
          messages={session.messages}
          pendingMessage={session.pendingMessage}
          requestSessionId={session.id}
          requestActivity={session.requestActivity}
          error=""
          onOpenSource={() => {}}
          onLinkError={() => {}}
        />
      );
    }
    const receipt = () => screen.getByTestId('conversation-message-receipt');
    let pending: Promise<unknown> | undefined;
    try {
      await prepareReportDatabase(f.database);
      const ui = await render(<History />);
      try {
        await act(() => {
          pending = sessions.sendQuickPrompt(
            1,
            conversationIntentRequests['daily-report'],
            async (_question, _history, signal, observer) => {
              const result = await run({
                ...reportRequest(signal),
                // Exercise the final provider receipt in isolation; this excludes
                // the separately tested optional contextual opening.
                observer: { onProviderReceipt: observer?.onProviderReceipt },
              });
              return result.status === 'completed'
                ? {
                    status: 'answer',
                    answer: 'Synthetic report ready',
                    citations: [],
                  }
                : { status: 'failure', kind: 'cancelled' };
            },
          );
        });
        await waitFor(() => expect(healthEntered).toHaveBeenCalledTimes(1));
        // Native calendar reproof starts while the protected SQLite reproof is
        // still independently held. Neither proof alone is a provider receipt.
        await waitFor(() => expect(calendarEntered).toHaveBeenCalledTimes(1));
        expect(dispatch).not.toHaveBeenCalled();
        expect(receipt()).toHaveTextContent(/전송 중/);
        if (mode === 'stopped') {
          await act(() => sessions.cancel(1));
        }
        if (mode === 'calendar revoked') calendar.revoke();
        await act(() => heldCalendar.release());
        if (mode === 'calendar changes after proof') calendar.change();
        expect(dispatch).not.toHaveBeenCalled();
        await act(() => heldHealth.release());
        if (mode !== 'current') {
          await act(async () => pending);
          expect(dispatch).not.toHaveBeenCalled();
          expect(receipt()).not.toHaveTextContent(/읽음/);
          return;
        }
        await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
        expect(receipt()).toHaveTextContent(/전송 중/);
        if (!providerStart)
          throw new Error('Missing real provider callback option.');
        await act(() => providerStart?.());
        expect(receipt()).toHaveTextContent(/읽음/);
        expect(screen.queryByText('Synthetic report ready')).toBeNull();
        await act(() => heldResponse.release());
        await screen.findByText('Synthetic report ready');
      } finally {
        await act(async () => {
          heldCalendar.release();
          heldHealth.release();
          heldResponse.release();
          await pending;
        });
        await ui.unmount();
      }
    } finally {
      wrap.mockRestore();
      sessions.dispose();
      f.close();
    }
  },
);
