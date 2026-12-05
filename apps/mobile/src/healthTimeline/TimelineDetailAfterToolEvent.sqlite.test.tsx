import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { bridge } from '../calendar/calendarTestUtils';
import { HealthTimelineScreen } from './HealthTimelineScreen';
import { t } from '../i18n';
import { openConversationToolLoadStore } from '../storage/testSupport/conversationToolLoadFixture';
import {
  startedToolEvent,
  syntheticTurn,
} from '../storage/testSupport/toolAppendAttributionFixture';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../storage/secureDatabase';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

// A Conversation tool event in another session commits between the list read
// and the tap. The symptom is still stored, so it opens; a real deletion still
// shows as missing and a replaced database retires the page.
test.each(['none', 'tool event', 'deleted', 'replaced'] as const)(
  'a listed symptom after %s',
  async change => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const store = await openConversationToolLoadStore();
    let current = true;
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(store.database);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(owner => current && owner === store.database);
    const at = new Date().toISOString();
    const id = 'timeline-symptom';
    await store.records.put('symptom_entry', {
      id,
      description: 'Synthetic timeline symptom',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'active',
      severity: 0,
    });
    const calendar = bridge({
      listUpcomingEvents: async () => ({ access: 'fullAccess', events: [] }),
    });
    const view = await render(
      <HealthTimelineScreen active calendarBridge={calendar} />,
    );
    try {
      await fireEvent.press(
        screen.getByRole('button', {
          name: t('healthTimeline.kind.symptom_entry'),
        }),
      );
      const row = await screen.findByTestId('health-timeline-source');
      await act(async () => {
        if (change === 'tool event')
          await store.conversation.appendToolEvent({
            ...syntheticTurn,
            event: startedToolEvent,
          });
        if (change === 'deleted')
          await store.records.delete('symptom_entry', id);
        if (change === 'replaced') current = false;
      });
      await fireEvent.press(row);
      const failed = screen.queryByText(t('healthTimeline.failed')) !== null;
      const opened = screen.queryByTestId('health-timeline-detail-title');
      const missing = screen.queryByText(t('healthTimeline.missing'));
      if (change === 'replaced') {
        expect(opened).toBeNull();
        expect(screen.queryByText('Synthetic timeline symptom')).toBeNull();
      } else if (change === 'deleted') {
        expect(missing).not.toBeNull();
        expect(failed).toBe(false);
      } else {
        expect(failed).toBe(false);
        expect(opened).not.toBeNull();
      }
    } finally {
      await view.unmount();
      await store.f.close();
      AppState.currentState = prior;
    }
  },
);
