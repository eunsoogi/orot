import './testSupport/mockOverviewFirstUse';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { t } from '../../i18n';
import { createMedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import type { StagedMedicalDocument } from '../../medicalDocuments/medicalDocumentNativeBridge';
import { setupOverviewFirstUse } from './testSupport/overviewFirstUseFixture';

test.each([
  ['files', 'medicalDocument.import.title', 'synthetic-visit.pdf'],
  ['photos', 'medicalDocument.import.photos', 'synthetic-visit.jpg'],
] as const)(
  'first use can cancel %s, then review and save through the shared import service',
  async (source, label, displayName) => {
    const f = await setupOverviewFirstUse();
    const repository = createRecordRepository(f.sqlite.database);
    const selected: StagedMedicalDocument = {
      id: '11111111-1111-4111-8111-111111111111',
      displayName,
      contentHash: `sha256:${'a'.repeat(64)}`,
      sections: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          text: 'Synthetic note',
          startOffset: 0,
          endOffset: 14,
        },
      ],
    };
    const pick = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(selected);
    const service = createMedicalDocumentImportService({
      loadRepository: async () => repository,
      retainedConversationSourceIds: async () => [],
      fileDeletion: {
        reconcile: jest.fn(),
        stage: jest.fn(),
        restore: jest.fn(),
        commit: jest.fn(),
        ensureOriginal: jest.fn(),
        discard: jest.fn(),
      },
      pick,
    });
    const ui = await render(f.dashboard());
    const onBack = jest.fn(async () => true);
    async function openImport() {
      await fireEvent.press(
        await screen.findByRole('button', { name: t('overview.firstUse.add') }),
      );
      await fireEvent.press(
        screen.getByRole('button', { name: t('overview.firstUse.import') }),
      );
      expect(f.push).toHaveBeenLastCalledWith('medical-document-import');
      await ui.rerender(f.dashboard(f.importRoute(service, onBack)));
      await fireEvent.press(screen.getByRole('button', { name: t(label) }));
    }
    try {
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        '합성 질문 초안',
      );
      await openImport();
      await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
      expect(pick).toHaveBeenLastCalledWith(source);
      expect(await service.listDocuments()).toEqual([]);
      await ui.rerender(f.dashboard());
      expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
        'value',
        '합성 질문 초안',
      );

      await openImport();
      const save = await screen.findByRole('button', {
        name: t('medicalDocument.review.save'),
      });
      expect(await service.listDocuments()).toEqual([]);
      await fireEvent.press(save);
      await waitFor(() => expect(onBack).toHaveBeenCalledTimes(2));
      await ui.rerender(f.dashboard());
      expect(await service.listDocuments()).toMatchObject([
        { title: displayName },
      ]);
      expect(screen.queryByTestId('overview-first-use')).toBeNull();
      expect(f.push.mock.calls).toEqual([
        ['medical-document-import'],
        ['medical-document-import'],
      ]);
    } finally {
      await ui.unmount();
      f.dispose();
    }
  },
);
