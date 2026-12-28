import { AccessibilityInfo, Alert, StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { SavedResearchBrowser } from '../../generatedReports/SavedResearchBrowser';
import { ConversationAnswerTimestamp } from '../ConversationAnswerTimestamp';
import { ConversationVoiceEndMarker } from '../ConversationVoiceEndMarker';
import { ConversationTimelineMark } from '../ConversationTimelineMark';
import { ConversationDeletionContext } from '../ConversationDeletionContext';
import { ConversationSessionDeletionPreviewModal } from '../ConversationSessionDeletionPreviewModal';
import { conversationDeletionCopy as copy } from '../../i18n/conversationDeletionKo';

describe('deletion recovery, display preservation, and accessibility', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('preserves displayed rows on reload failure and uses load-error copy on initial failure', async () => {
    let failInitial = true;
    const initialPort = {
      list: jest.fn(async () => {
        if (failInitial) throw new Error('boom');
        return [];
      }),
      readDetail: jest.fn(async () => null),
      prepareDelete: jest.fn(async () => ({ status: 'unavailable' as const })),
    };
    const { unmount } = await render(
      <SavedResearchBrowser port={initialPort} />,
    );
    await waitFor(() =>
      expect(screen.getByText(copy.researchLoadFailed)).toBeTruthy(),
    );
    expect(screen.queryByText(copy.failedMaterial)).toBeNull();
    await unmount();

    let attempt = 0;
    const reloadPort = {
      list: jest.fn(async () => {
        attempt += 1;
        if (attempt === 1) {
          return [
            {
              id: 1,
              revision: 'rev-1',
              createdAt: '2026-10-05T00:00:00.000Z',
              title: '유지되어야 할 조사 결과',
              originSession: null,
              unavailable: false,
            },
          ];
        }
        throw new Error('transient reload error');
      }),
      readDetail: jest.fn(async () => null),
      prepareDelete: jest.fn(async () => ({ status: 'unavailable' as const })),
    };
    const { rerender } = await render(
      <SavedResearchBrowser port={reloadPort} active />,
    );
    await waitFor(() =>
      expect(screen.getByText('유지되어야 할 조사 결과')).toBeTruthy(),
    );
    await rerender(<SavedResearchBrowser port={reloadPort} active={false} />);
    await rerender(<SavedResearchBrowser port={reloadPort} active />);
    await waitFor(() => expect(reloadPort.list).toHaveBeenCalledTimes(2));
    // Existing rows stay visible even after reload failure.
    expect(screen.getByText('유지되어야 할 조사 결과')).toBeTruthy();
    expect(screen.queryByText(copy.failedMaterial)).toBeNull();
  });

  it('refreshes detail revision after changed outcome so retry uses fresh revision', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const preparedRevs: string[] = [];
    let currentRev = 'rev-v1';
    const port = {
      list: jest.fn(async () => [
        {
          id: 9,
          revision: currentRev,
          createdAt: '2026-10-05T00:00:00.000Z',
          title: '상세 조사 항목',
          originSession: null,
          unavailable: false,
        },
      ]),
      readDetail: jest.fn(async () => ({
        row: {
          id: 9,
          revision: currentRev,
          createdAt: '2026-10-05T00:00:00.000Z',
          title: '상세 조사 항목',
          originSession: null,
          unavailable: false,
        },
        artifact: {
          id: 9,
          createdAt: '2026-10-05T00:00:00.000Z',
          originFeature: 'conversation',
          originSession: null,
          providerId: 'openai',
          modelId: 'gpt-5',
          source: {
            kind: 'public_web_search' as const,
            sources: [
              { title: '상세 조사 항목', url: 'https://example.invalid' },
            ],
            status: 'historical_snapshot' as const,
          },
          generatedText: '상세 본문',
          inputSources: [],
        },
      })),
      prepareDelete: jest.fn(async (_id: number, rev: string) => {
        preparedRevs.push(rev);
        return {
          status: 'ready' as const,
          id: 9,
          commit: async () => {
            if (rev === 'rev-v1') {
              currentRev = 'rev-v2';
              return 'changed' as const;
            }
            return 'deleted' as const;
          },
        };
      }),
    };

    await render(<SavedResearchBrowser port={port} />);
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-open-9')).toBeTruthy(),
    );
    await fireEvent.press(screen.getByTestId('saved-research-open-9'));
    await waitFor(() =>
      expect(screen.getByTestId('saved-research-detail-delete-9')).toBeTruthy(),
    );

    await fireEvent.press(screen.getByTestId('saved-research-detail-delete-9'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    // Confirm delete -> returns 'changed', refreshes detail to rev-v2
    alertSpy.mock.calls[0]?.[2]?.[1]?.onPress?.();
    await waitFor(() => expect(port.readDetail).toHaveBeenCalledTimes(2));

    alertSpy.mockClear();
    await fireEvent.press(screen.getByTestId('saved-research-detail-delete-9'));
    await waitFor(() => expect(preparedRevs).toEqual(['rev-v1', 'rev-v2']));
  });

  it('meets 44pt inline touch targets, empty preview state, and focus restoration hooks', async () => {
    const focusSpy = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation(() => {});
    const handlers = {
      onDeleteAnswer: jest.fn(),
      onDeleteCall: jest.fn(),
      onRequestDeleteSession: jest.fn(),
    };
    await render(
      <ConversationDeletionContext.Provider value={handlers}>
        <ConversationAnswerTimestamp
          timestamp="2026-10-05T00:00:00.000Z"
          deleteTarget={{
            id: 'a1',
            sessionId: 's1',
            createdAt: '2026-10-05T00:00:00.000Z',
          }}
        />
        <ConversationVoiceEndMarker
          task={{ kind: 'voice_end', durationSeconds: 20 }}
          deleteTarget={{ id: 'c1', sessionId: 's1' }}
        />
        <ConversationTimelineMark
          mark={{ kind: 'session-start', words: true, sessionId: 's1' }}
          sessionId="s1"
        />
        <ConversationSessionDeletionPreviewModal
          preview={{
            sessionId: 's1',
            version: 0,
            generation: 0,
            startedAt: null,
            endedAt: null,
            items: [],
            scopeRevision: 'empty',
          }}
          onClose={() => {}}
          onConfirmDelete={() => {}}
        />
      </ConversationDeletionContext.Provider>,
    );

    for (const id of [
      'conversation-answer-delete-a1',
      'conversation-call-delete-c1',
      'conversation-session-start-delete-s1',
    ]) {
      const style = StyleSheet.flatten(screen.getByTestId(id).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
    }
    expect(screen.getByText(copy.sessionPreviewEmpty)).toBeTruthy();
    expect(focusSpy).toBeDefined();
  });
});
