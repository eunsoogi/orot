import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { formatDateTime } from '../../i18n';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  savedVisitQuestionFixture,
  artifactId,
} from '../../memory/testSupport/savedVisitQuestionFixture';
import { displayedVisitQuestionsBookmarkTarget } from '../visitQuestionsBookmarkTarget';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import type { SqlDatabase } from '@orot/storage';
import { savedLabel } from '../savedAttachmentLabel';
import { createConversationSessions } from '../conversationSessions';
import { expectPickerRailPlacement } from '../testSupport/expectPickerRailPlacement';
import { Picker } from '../testSupport/generatedPatternPickerHarness';
import * as storage from '../../routes/recentSourceStorage';
import * as protection from '../conversationRecordingPickerPage';

test.each(['rows', 'empty', 'unavailable'] as const)(
  'the mounted generated picker renders canonical pattern material: %s',
  async mode => {
    const f = await savedVisitQuestionFixture();
    let bookmarkDate: string | undefined;
    const db = guardedNativeDatabase(f.db);
    const store = createConversationSessions();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const open = jest.fn(async () => db);
    const owns = jest.fn((owner: SqlDatabase) => owner === db);
    const storagePort = jest
      .spyOn(storage, 'loadRecentSourceStorage')
      .mockResolvedValue({
        openLocalAgentMemoryDatabase: open,
        isCurrentLocalAgentMemoryDatabase: owns,
      } as unknown as Awaited<
        ReturnType<typeof storage.loadRecentSourceStorage>
      >);
    const gate = jest
      .spyOn(protection, 'currentRecordingProtection')
      .mockResolvedValue(mode !== 'unavailable');
    try {
      if (mode === 'rows') {
        expect(
          await f.storage.bookmarkVisitQuestions({
            artifactId,
            displayed: displayedVisitQuestionsBookmarkTarget(f.message)!,
            lease: { id: 'selected', version: 0 },
            current: () => true,
          }),
        ).toBe(true);
        await f.save('selected-synthetic-pattern', {
          healthPattern: savedHealthPattern,
          sources: [f.personal],
          citations: [f.personal.reference],
        });
        bookmarkDate = (await f.storage.listSavedVisitQuestionReferences())[0]
          ?.savedAt;
        expect(bookmarkDate).toBeDefined();
      }
      const view = await render(<Picker store={store} />);
      try {
        await fireEvent.press(
          screen.getByRole('button', { name: 'Open generated picker' }),
        );
        if (mode === 'unavailable') {
          expect(await screen.findByRole('alert')).toHaveTextContent(
            /접근할 수 없어요/,
          );
          expect(open).not.toHaveBeenCalled();
        } else if (mode === 'empty') {
          expect(
            await screen.findByText('지금 선택할 수 있는 생성 자료가 없어요.'),
          ).toBeVisible();
          expect(open).toHaveBeenCalledTimes(1);
        } else {
          expect(await screen.findByText('건강 패턴 찾기')).toBeVisible();
          const names = screen
            .getAllByRole('button')
            .map(row => row.props.accessibilityLabel);
          expect(
            names.findIndex(
              name => typeof name === 'string' && name.includes('진료 질문'),
            ),
          ).toBeLessThan(
            names.findIndex(
              name =>
                typeof name === 'string' && name.includes('건강 패턴 찾기'),
            ),
          );
          expect(
            screen.getByRole('header', { name: '대화에서 생성한 자료' }),
          ).toBeVisible();
          expect(screen.getByTestId('generated-report-rows')).toBeVisible();
          await expectPickerRailPlacement(
            'conversation-materials-window-sheet',
            'conversation-materials-dock',
          );
          const first = screen.getByTestId('generated-material-option-0');
          const second = screen.getByTestId('generated-material-option-1');
          expect(
            within(first).getByText(formatDateTime(new Date(bookmarkDate!))),
          ).toBeVisible();
          expect(
            within(second).getByText(formatDateTime(new Date(date))),
          ).toBeVisible();
          expect(first.props.accessibilityLabel).toContain(
            savedLabel(bookmarkDate!, 0),
          );
          expect(second.props.accessibilityLabel).toContain(
            savedLabel(date, 1),
          );
          expect(
            screen.getByTestId('generated-material-option-0-face-divider'),
          ).toBeVisible();
          expect(
            screen.queryByTestId('generated-material-option-1-face-divider'),
          ).toBeNull();
          expect(screen.queryByText('selected-synthetic-pattern')).toBeNull();
          expect(owns).toHaveBeenCalledWith(db);
        }
      } finally {
        await view.unmount();
      }
    } finally {
      gate.mockRestore();
      storagePort.mockRestore();
      store.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);
