import { render } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import type { MedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import type { StagedMedicalDocument } from '../../medicalDocuments/medicalDocumentNativeBridge';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { RecordsRoute } from '../RecordsRoute';
import type { AppNavigationRoute } from '../appNavigationRoute';

export const stagedMedicalDocument: StagedMedicalDocument = {
  id: 'synthetic-document',
  displayName: 'Synthetic source.pdf',
  contentHash: `sha256:${'a'.repeat(64)}`,
  sections: Array.from({ length: 24 }, (_, index) => ({
    id: `synthetic-page-${index}`,
    text: `Synthetic source page ${index + 1}`,
    pageNumber: index + 1,
    startOffset: index * 24,
    endOffset: (index + 1) * 24,
  })),
};

export function createMedicalDocumentImportTestService(
  overrides: Partial<MedicalDocumentImportService> = {},
): MedicalDocumentImportService {
  return {
    listDocuments: jest.fn().mockResolvedValue([]),
    getDocument: jest.fn().mockResolvedValue(null),
    selectDocument: jest.fn().mockResolvedValue(stagedMedicalDocument),
    saveDocument: jest.fn().mockResolvedValue('saved'),
    discardDocument: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

export async function renderMedicalDocumentRecords(
  documentImportService: MedicalDocumentImportService,
  fontScale: number,
  geometry?: { readonly width: number; readonly height: number },
) {
  const viewport = {
    ...Dimensions.get('window'),
    width: 390,
    height: 700,
    ...geometry,
    fontScale,
  };
  Dimensions.set({ window: viewport, screen: viewport });
  await render(
    <NavigationRouteAdapter
      controller={createNavigationController<AppNavigationRoute>('root')}
      compactChrome={geometry !== undefined}
      contentLayoutOwner={appContentLayoutOwner}
      rootTabs={{ activeTab: 'records', onSelect: jest.fn() }}
      scrollable={route => route.name === 'root'}
    >
      {() => (
        <RecordsRoute
          recordings={[]}
          recordingState="ready"
          onRetryRecordings={jest.fn()}
          onOpenSavedRecordings={jest.fn()}
          onOpenRecording={jest.fn()}
          onOpenHealthLibrary={jest.fn()}
          onOpenManualHistory={jest.fn()}
          documentImportService={documentImportService}
        />
      )}
    </NavigationRouteAdapter>,
  );
}
