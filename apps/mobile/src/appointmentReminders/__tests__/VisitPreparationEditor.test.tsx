import {
  openLocalStorage,
  isCurrentLocalRecordRepository,
} from '../../storage/secureDatabase';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import type { Appointment } from '@orot/storage';
import { readVisitPreparation, saveVisitPreparation } from '@orot/storage';
import type { RestoredSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { VisitPreparationEditor } from '../VisitPreparationEditor';

jest.mock('@orot/storage', () => ({
  readVisitPreparation: jest.fn(),
  saveVisitPreparation: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
}));
jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));

const when = '2027-06-02T12:00:00.000Z';
const appointment = { id: 'visit', effectiveAt: when } as Appointment;
const saved: RestoredSavedVisitQuestions = {
  appointmentId: 'visit',
  caveats: [],
  restorationNotice: '',
  savedAppointmentDates: new Map([
    ['a', when],
    ['b', when],
  ]),
  questions: ['a', 'b'].map(id => ({
    identity: { id, expectedRevision: 'r1' },
    questionText: 'Question ' + id,
    rationale: 'Fixture rationale',
    priority: 'routine',
    position: 0,
    citations: [],
  })),
};

const records = {} as Awaited<ReturnType<typeof openLocalStorage>>;
const token = {
  records,
  appointmentId: 'visit',
  generation: 'fixture-owner',
  payload: null,
};
const initialAppState = AppState.currentState;

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(openLocalStorage).mockReset().mockResolvedValue(records);
  jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(true);
  jest.mocked(saveVisitPreparation).mockClear();
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
  jest.mocked(readVisitPreparation).mockResolvedValue({
    token,
    preparation: null,
    references: [],
    recent: [
      {
        id: 'report',
        title: 'Synthetic report',
        kind: 'medical_document',
        createdAt: when,
      },
    ],
  });
  jest
    .mocked(saveVisitPreparation)
    .mockResolvedValue({ ...token, payload: 'updated' });
});

afterEach(() => {
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
});

test('edits, filters and reorders reviewed questions and saves the selected reference and note', async () => {
  await render(
    <VisitPreparationEditor appointment={appointment} saved={saved} />,
  );
  await fireEvent.press(await screen.findByTestId('visit-preparation-edit'));
  await fireEvent.changeText(
    screen.getByLabelText('질문 1'),
    'Edited question',
  );
  expect(
    screen.getByRole('button', { name: '질문 1번을 진료 질문에서 제외' }),
  ).toBeEnabled();
  await fireEvent.press(
    screen.getByRole('button', { name: '질문 2번을 진료 질문에서 제외' }),
  );
  expect(
    screen.getByRole('button', { name: '질문 2번을 진료 질문에 포함' }),
  ).toBeEnabled();
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  const firstUp = screen.getByRole('button', { name: '질문 1 위로 이동' });
  const secondUp = screen.getByRole('button', { name: '질문 2 위로 이동' });
  expect(firstUp).toBeDisabled();
  expect(secondUp).toBeEnabled();
  expect(
    screen.getByRole('button', { name: '질문 1 아래로 이동' }),
  ).toBeEnabled();
  expect(
    screen.getByRole('button', { name: '질문 2 아래로 이동' }),
  ).toBeDisabled();
  await fireEvent.press(secondUp);
  expect(screen.getByLabelText('질문 1')).toHaveDisplayValue('Question b');
  expect(screen.getByLabelText('질문 2')).toHaveDisplayValue('Edited question');
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith('질문 2번을 1번 위치로 옮겼어요.');
  await fireEvent.press(
    screen.getByRole('button', { name: 'Synthetic report' }),
  );
  await fireEvent.changeText(
    screen.getByTestId('visit-preparation-note'),
    'Local note',
  );
  await fireEvent.press(screen.getByTestId('visit-preparation-save'));
  await waitFor(() =>
    expect(saveVisitPreparation).toHaveBeenCalledWith(
      records,
      'visit',
      when,
      token,
      {
        appointmentDate: when,
        note: 'Local note',
        sourceIds: ['report'],
        questions: [
          { id: 'b', revision: 'r1', text: 'Question b', included: false },
          { id: 'a', revision: 'r1', text: 'Edited question', included: true },
        ],
      },
      expect.any(Function),
    ),
  );
  expect(await screen.findByText('Edited question')).toBeTruthy();
  expect(screen.queryByText('Question b')).toBeNull();
  expect(screen.getByText('Local note')).toBeTruthy();
});

test('withholds the preparation and saved question text without a positive protection witness', async () => {
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => false);
  jest.mocked(readVisitPreparation).mockClear();
  const restorationNotice = '보호된 복원 안내';
  await render(
    <VisitPreparationEditor
      appointment={appointment}
      saved={{ ...saved, restorationNotice }}
    />,
  );
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Question a')).toBeNull();
  expect(screen.queryByText(restorationNotice)).toBeNull();
  expect(readVisitPreparation).not.toHaveBeenCalled();
});

test('shows the title of an older selected reference and retires a draft when its repository changes', async () => {
  jest.mocked(readVisitPreparation).mockResolvedValue({
    token,
    recent: [],
    references: [{ id: 'older', title: 'Older report', available: true }],
    preparation: {
      appointmentDate: when,
      questions: [],
      sourceIds: ['older'],
      note: 'Original',
    },
  });
  await render(
    <VisitPreparationEditor appointment={appointment} saved={saved} />,
  );
  expect(await screen.findByText('Older report')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('visit-preparation-edit'));
  await fireEvent.changeText(
    screen.getByTestId('visit-preparation-note'),
    'Retired draft',
  );
  jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(false);
  await fireEvent.press(screen.getByTestId('visit-preparation-save'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByDisplayValue('Retired draft')).toBeNull();
  expect(saveVisitPreparation).not.toHaveBeenCalled();
  expect(openLocalStorage).toHaveBeenCalledTimes(1);
});
