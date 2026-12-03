import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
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
  openLocalStorage: async () => ({}),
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

const initialAppState = AppState.currentState;

beforeEach(() => {
  AppState.currentState = 'active';
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
  jest.mocked(readVisitPreparation).mockResolvedValue({
    token: null,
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
  jest.mocked(saveVisitPreparation).mockResolvedValue('new-token');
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
  await fireEvent.press(
    screen.getAllByRole('button', { name: '진료 질문에서 제외' })[1]!,
  );
  await fireEvent.press(
    screen.getAllByRole('button', { name: '위로 이동' })[1]!,
  );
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
      {},
      'visit',
      when,
      null,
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
  await render(
    <VisitPreparationEditor appointment={appointment} saved={saved} />,
  );
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Question a')).toBeNull();
  expect(readVisitPreparation).not.toHaveBeenCalled();
});
