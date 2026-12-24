import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useState } from 'react';
import { AppState } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { PersonalSourceSheet } from '../../aiFeatures/integration/PersonalSourceSheet';
import { PersonalSourceSheetStatus } from '../../aiFeatures/integration/PersonalSourceSheetStatus';
import { createConversationReadingPositionStorage } from '../../storage/conversationReadingPositionStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { ConversationHistory } from '../ConversationHistory';
import { openConversationReadingPosition } from '../openConversationReadingPosition';
import { fixture, sessionId } from '../testSupport/savedHistoryDisplayFixture';

jest.mock('../openConversationReadingPosition');

const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source',
  sourceRevision: 'synthetic-revision',
  evidenceId: 'synthetic-evidence',
  evidenceRevision: 'synthetic-revision',
  reviewState: 'unknown',
  effectiveTime: '2026-01-01',
  locator: { title: 'Synthetic source' },
};

function SourceReturnFixture() {
  const [sourceOpen, setSourceOpen] = useState(false);
  return (
    <>
      <ConversationHistory
        messages={[
          { id: 1, role: 'user', content: 'Synthetic saved question' },
          {
            id: 2,
            role: 'assistant',
            content: 'Synthetic saved answer',
            toolMessageId: 'turn-0',
            citations: [reference],
          },
        ]}
        onOpenSource={() => setSourceOpen(true)}
        onLinkError={jest.fn()}
        sessionId={1}
        toolSourceSessionId={sessionId}
        error=""
        pendingMessage={null}
      />
      {sourceOpen ? (
        <PersonalSourceSheet close={() => setSourceOpen(false)}>
          <PersonalSourceSheetStatus unavailable={false} />
        </PersonalSourceSheet>
      ) : null}
    </>
  );
}

test('an older rejected write cannot strand a newer anchor saved after source dismissal', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const { f } = await fixture(1);
  const database = guardedNativeDatabase(f.database);
  const positions = createConversationReadingPositionStorage(database);
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  const write = jest.fn(async (...args: Parameters<typeof positions.write>) => {
    if (args[2].offset === 36) await held;
    return positions.write(...args);
  });
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await positions.read(sessionId, () => true);
    await database.execute(
      'CREATE TEMP TRIGGER reject_old_anchor BEFORE INSERT ON conversation_reading_positions ' +
        "WHEN NEW.offset = 36 BEGIN SELECT RAISE(ABORT, 'Synthetic anchor write rejected'); END",
    );
    jest.mocked(openConversationReadingPosition).mockResolvedValue({
      ...positions,
      write,
    });
    view = await render(<SourceReturnFixture />);
    const history = screen.getByTestId('rag-conversation-history');
    const position = (y: number) => ({
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { width: 300, height: 1000 },
        layoutMeasurement: { width: 300, height: 400 },
      },
    });
    const readAt = async (y: number) => {
      await fireEvent(history, 'scrollBeginDrag');
      await fireEvent.scroll(history, position(y));
      await fireEvent(history, 'scrollEndDrag');
    };
    await fireEvent(history, 'layout', {
      nativeEvent: { layout: { height: 400 } },
    });
    await fireEvent(
      screen.getByTestId('conversation-message-container'),
      'layout',
      {
        nativeEvent: { layout: { y: 20 } },
      },
    );
    await fireEvent(
      screen.getByTestId('conversation-reading-row-1'),
      'layout',
      {
        nativeEvent: { layout: { y: 100, height: 100 } },
      },
    );

    await readAt(156);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByRole('button', { name: /건강 기록/u }));
    const sheet = await screen.findByTestId(
      'conversation-personal-source-sheet',
    );
    await fireEvent(sheet, 'requestClose');
    expect(
      screen.queryByTestId('conversation-personal-source-sheet'),
    ).toBeNull();

    // Queue a settled reading position without changing scroll geometry or ownership.
    await readAt(176);
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      await expect(write.mock.results[0]!.value).rejects.toThrow(
        'Synthetic anchor write rejected',
      );
    });

    expect(write).toHaveBeenCalledTimes(2);
    await write.mock.results[1]!.value;
    expect((await positions.read(sessionId, () => true))?.position).toEqual({
      turnId: 'turn-0',
      role: 'user',
      offset: 56,
      bottom: false,
    });
  } finally {
    release();
    await view?.unmount();
    f.close();
    AppState.currentState = phase;
    jest.restoreAllMocks();
  }
});
