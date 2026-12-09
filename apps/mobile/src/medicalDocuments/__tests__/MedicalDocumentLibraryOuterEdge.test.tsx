import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { MedicalDocumentSourceLibrary } from '../MedicalDocumentSourceView';
import type { MedicalDocumentSourceRecord } from '../medicalDocumentImportService';

// A Duo right rail: the route lane is 382pt and the 84pt rail strip follows it.
const viewport = { x: 0, y: 0, width: 466, height: 678 };
const frame: NavigationContentFrame = {
  side: 'right',
  windowFrame: viewport,
  viewportFrame: viewport,
  availableContentFrame: { ...viewport, width: 382 },
  reservedRegions: [
    {
      kind: 'occlusion',
      id: 'system-edge',
      frame: { ...viewport, x: 382, width: 84, height: 90 },
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      isActive: true,
    },
  ],
  navigationFrame: { x: 406, y: 90, width: 48, height: 270 },
};

const rows: MedicalDocumentSourceRecord[] = [
  {
    id: 'source-0',
    sourceKind: 'medical_document',
    title: 'Synthetic document',
    ingestedAt: '2035-01-01T00:00:00Z',
    contentHash: 'sha256:' + 'a'.repeat(64),
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  },
];

test('the document catalog scrolls at the outer rail edge only while the library fills the lane', async () => {
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <MedicalDocumentSourceLibrary
        documents={rows}
        loading={false}
        openingSource={false}
        message={null}
        thumbnailScope={{ admits: () => false }}
        onOpenDocument={jest.fn()}
      />
    </NavigationContentFrameContext.Provider>,
  );
  const scroll = () => screen.getByTestId('medical-document-library-scroll');
  const measure = (width: number) =>
    fireEvent(screen.getByTestId('medical-document-source-library'), 'layout', {
      nativeEvent: { layout: { width, height: 600 } },
    });
  const localBottom = scroll().props.scrollIndicatorInsets.bottom;
  const localPadding = StyleSheet.flatten(scroll().props.contentContainerStyle);

  await measure(382);
  expect(StyleSheet.flatten(scroll().props.style).marginRight).toBe(-84);
  expect(scroll().props.contentContainerStyle).toMatchObject({
    paddingTop: localPadding.paddingTop,
    paddingBottom: localPadding.paddingBottom,
    paddingRight: 84,
  });
  expect(scroll().props.automaticallyAdjustsScrollIndicatorInsets).toBe(false);
  const insets = scroll().props.scrollIndicatorInsets;
  expect(insets.right).toBe(0);
  // The indicator still clears the occluded top strip and the bottom inset.
  expect(insets.top).toBeGreaterThanOrEqual(90);
  expect(insets.bottom).toBe(localBottom);

  // A narrower measured host is a split pane: keep the local edge.
  await measure(290);
  expect(StyleSheet.flatten(scroll().props.style).marginRight).toBeUndefined();
  expect(scroll().props.contentContainerStyle.paddingRight).toBeUndefined();
  expect(scroll().props.scrollIndicatorInsets.right).toBeUndefined();
});
