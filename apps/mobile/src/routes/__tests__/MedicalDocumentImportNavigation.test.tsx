import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import { t } from '../../i18n';
import type { MedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import type { StagedMedicalDocument } from '../../medicalDocuments/medicalDocumentNativeBridge';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { MedicalDocumentImportRoute } from '../MedicalDocumentImportRoute';
import {
  OverviewImportFeedback,
  OverviewImportFeedbackProvider,
} from '../overview/OverviewImportFeedback';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const document: StagedMedicalDocument = {
  id: 'synthetic-document',
  displayName: 'synthetic.pdf',
  contentHash: `sha256:${'a'.repeat(64)}`,
  sections: [],
};

async function mountImport(service: Partial<MedicalDocumentImportService>) {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const completeService: MedicalDocumentImportService = {
    listDocuments: async () => [],
    getDocument: async () => null,
    selectDocument: async () => document,
    saveDocument: async () => 'saved',
    discardDocument: async () => {},
    ...service,
  };
  await render(
    <OverviewImportFeedbackProvider>
      <NavigationRouteAdapter
        controller={controller}
        leaveState={{
          readState: () => ({
            canLeave: true,
            hasUnsavedChanges: false,
            isRecording: false,
            hasOngoingOperation: false,
            revision: 0,
            inputRevision: 0,
          }),
        }}
      >
        {actions => {
          if (actions.route.name === 'medical-document-import') {
            return (
              <MedicalDocumentImportRoute
                service={completeService}
                actions={actions}
              />
            );
          }
          return actions.route.name === 'root' ? (
            <OverviewImportFeedback />
          ) : (
            <Text>다른 화면</Text>
          );
        }}
      </NavigationRouteAdapter>
    </OverviewImportFeedbackProvider>,
  );
  let ownerKey: string | undefined;
  await act(() => {
    ownerKey = controller.push('medical-document-import')?.key;
  });
  const chooseFile = () =>
    fireEvent.press(
      screen.getByRole('button', { name: t('medicalDocument.import.title') }),
    );
  return { controller, chooseFile, ownerKey };
}

test('completion from a covered picker does not close the current route', async () => {
  let finish!: (value: null) => void;
  const selectDocument = jest.fn(
    () =>
      new Promise<null>(resolve => {
        finish = resolve;
      }),
  );
  const { controller, chooseFile, ownerKey } = await mountImport({
    selectDocument,
  });
  await act(async () => {
    const selecting = chooseFile();
    expect(selectDocument).toHaveBeenCalledWith('files');
    controller.push('appointment-preparation');
    finish(null);
    await selecting;
  });
  expect(controller.getSnapshot().currentRoute.name).toBe(
    'appointment-preparation',
  );
  await act(async () => {
    expect(await controller.requestBack()).toBe(true);
  });
  expect(controller.getSnapshot().currentRoute.key).toBe(ownerKey);
  expect(
    screen.getByRole('button', { name: t('medicalDocument.import.title') }),
  ).toBeEnabled();
});

test.each([
  ['saved', 'medicalDocument.review.saved'],
  ['duplicate', 'medicalDocument.review.duplicate'],
] as const)(
  'announces the %s result on Overview after returning',
  async (result, message) => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    try {
      const { controller, chooseFile } = await mountImport({
        saveDocument: async () => result,
      });
      await chooseFile();
      await fireEvent.press(
        await screen.findByRole('button', {
          name: t('medicalDocument.review.save'),
        }),
      );
      await waitFor(() =>
        expect(controller.getSnapshot().currentRoute.name).toBe('root'),
      );
      expect(await screen.findByText(t(message))).toBeVisible();
      expect(announce).toHaveBeenCalledWith(t(message));
      await fireEvent.press(
        screen.getByRole('button', {
          name: t('overview.firstUse.dismissImportFeedback'),
        }),
      );
      expect(screen.queryByText(t(message))).toBeNull();
    } finally {
      announce.mockRestore();
    }
  },
);

test.each(['picker', 'review'] as const)(
  '%s cancellation returns without save feedback',
  async cancellation => {
    const { controller, chooseFile } = await mountImport({
      selectDocument: async () => (cancellation === 'picker' ? null : document),
    });
    await chooseFile();
    if (cancellation === 'review')
      await fireEvent.press(
        await screen.findByRole('button', {
          name: t('medicalDocument.review.cancel'),
        }),
      );
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe('root'),
    );
    expect(screen.queryByText(t('medicalDocument.review.saved'))).toBeNull();
    expect(
      screen.queryByText(t('medicalDocument.review.duplicate')),
    ).toBeNull();
  },
);
