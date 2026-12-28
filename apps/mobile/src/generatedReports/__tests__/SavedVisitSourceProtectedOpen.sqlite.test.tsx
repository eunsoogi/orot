import '../testSupport/mockReportReader';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { seedEditedVisitRecordsSource } from '../testSupport/editedVisitRecordsSourceFixture';
import type { GeneratedReportCitationSelection } from '../types';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

test.each(['resumes', 'retires', 'loses its original owner'] as const)(
  'a backgrounded Visit source waits for protection, then %s',
  outcome =>
    withReopenableDatabase(async ({ database }) => {
      const app = captureDisplayTransitions();
      const native = installOverviewNativeSceneFixture({
        protectedDataAvailable: jest.fn(async () => true),
        encounterProtectedDataGeneration: async () =>
          '00000000-0000-4000-8000-000000000000',
      });
      const records = createRecordRepository(database);
      let owned = true;
      jest
        .mocked(currentCanonicalEvidenceOwner)
        .mockImplementation(() => (owned ? database : undefined));
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(candidate => owned && candidate === records);
      try {
        const { question, updatedText } = await seedEditedVisitRecordsSource(
          database,
          records,
          'meal',
        );
        const openData = jest.fn(async () => {
          throw new Error('No feature store or model');
        });
        const reader = createGeneratedReportReader(
          database,
          { data: openData, records: async () => records },
          candidate => owned && candidate === database,
        );
        const resolveSource = jest.spyOn(reader, 'savedVisitSource');
        const openReader = jest
          .mocked(openGeneratedReportReader)
          .mockResolvedValue(reader);
        const row = (await reader.list()).find(
          item => item.kind === 'visit_questions',
        );
        if (!row) throw new Error('Missing synthetic saved question');
        const taps = jest.fn(
          (_selection: GeneratedReportCitationSelection) => true,
        );
        const visit = await render(
          <GeneratedReportDetailDestination
            active
            row={row}
            openReportSource={taps}
          />,
        );
        expect(await screen.findByText(question.questionText)).toBeVisible();
        await fireEvent.press(screen.getByTestId('next-visit-source-0-0'));
        const selection = taps.mock.calls[0]?.[0];
        if (!selection) throw new Error('Missing exact source receipt');
        await visit.unmount();

        let release!: (value: typeof reader) => void;
        openReader.mockClear().mockImplementationOnce(
          () =>
            new Promise(resolve => {
              release = resolve;
            }),
        );
        app.move('background');
        const child = await render(
          <GeneratedReportSourceDestination
            active
            selection={selection}
            routeKey="protected-visit-source"
            onBack={jest.fn()}
          />,
        );
        expect(openReader).not.toHaveBeenCalled();
        await act(() => app.move('active'));
        expect(openReader).toHaveBeenCalledTimes(1);
        expect(resolveSource).not.toHaveBeenCalled();
        if (outcome === 'loses its original owner') owned = false;
        else await act(() => app.lock());
        if (outcome === 'retires') await child.unmount();
        await act(() => release(reader));
        expect(resolveSource).not.toHaveBeenCalled();

        await act(() => app.unlock());
        if (outcome === 'resumes') {
          expect(await screen.findByText(updatedText)).toBeVisible();
          expect(openReader).toHaveBeenCalledTimes(2);
          expect(resolveSource).toHaveBeenCalledTimes(1);
          await exerciseDisplayTransitions(app, () => {
            expect(screen.getByText(updatedText)).toBeVisible();
            expect(openReader).toHaveBeenCalledTimes(2);
            expect(resolveSource).toHaveBeenCalledTimes(1);
          });
          await child.unmount();
        } else {
          expect(openReader).toHaveBeenCalledTimes(1);
          expect(resolveSource).not.toHaveBeenCalled();
          expect(screen.queryByText(updatedText)).toBeNull();
          if (outcome === 'loses its original owner') {
            expect(
              await screen.findByTestId('generated-report-source-unavailable'),
            ).toBeVisible();
            await child.unmount();
          }
        }
        expect(openData).not.toHaveBeenCalled();
      } finally {
        jest.mocked(openGeneratedReportReader).mockReset();
        jest.mocked(currentCanonicalEvidenceOwner).mockReset();
        jest.mocked(isCurrentLocalRecordRepository).mockReset();
        app.restore();
        native.restore();
      }
    }),
);
