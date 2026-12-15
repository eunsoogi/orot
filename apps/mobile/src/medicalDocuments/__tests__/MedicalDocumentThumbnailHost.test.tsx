import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { NativeModules, UIManager } from 'react-native';
import { MedicalDocumentOriginalFile } from '../MedicalDocumentOriginalFile';
import { savedSourceDocument } from '../testSupport/medicalDocumentSourceViewFixtures';
import { prepareMedicalDocumentThumbnailScope } from '../medicalDocumentThumbnailOwnership';
import { MedicalDocumentThumbnailHost } from '../MedicalDocumentThumbnailHost';

jest.mock('react-native', () => {
  const native = jest.requireActual('react-native');
  const mocked = Object.create(native);
  Object.defineProperty(mocked, 'requireNativeComponent', {
    value: () => 'MedicalDocumentThumbnailView',
  });
  Object.defineProperty(mocked, 'Platform', {
    value: { ...native.Platform, OS: 'ios' },
  });
  Object.defineProperty(mocked, 'NativeModules', {
    value: {
      ...native.NativeModules,
      MedicalDocumentThumbnailView: {
        beginViewerLifetime: jest.fn(() => true),
        endViewerLifetime: jest.fn(() => true),
      },
    },
  });
  return mocked;
});

const props = {
  sourceId: '4d423ece-b821-4f05-8510-419fcf1baacd',
  expectedContentHash: `sha256:${'a'.repeat(64)}`,
  ownerRevision: 8,
};

afterEach(() => jest.restoreAllMocks());

test('mounts only a configured iOS view, passing one atomic identity and no pixel callback', async () => {
  const configured = jest
    .spyOn(UIManager, 'getViewManagerConfig')
    // React Native returns null for an unknown manager despite its Object declaration.
    .mockReturnValue(
      null as unknown as ReturnType<typeof UIManager.getViewManagerConfig>,
    );
  const tree = await render(<MedicalDocumentThumbnailHost {...props} />);
  expect(tree.toJSON()).toBeNull();
  configured.mockReturnValue({});
  await tree.rerender(<MedicalDocumentThumbnailHost {...props} />);
  expect(tree.toJSON()).toMatchObject({
    type: 'MedicalDocumentThumbnailView',
    props: {
      source: { ...props, ownerRevision: '8' },
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
    },
    children: [],
  });
  await tree.rerender(
    <MedicalDocumentThumbnailHost {...props} ownerRevision={0} />,
  );
  expect(tree.toJSON()).toBeNull();
  await tree.rerender(
    <MedicalDocumentThumbnailHost {...props} expectedContentHash="" />,
  );
  expect(tree.toJSON()).toBeNull();
});

test('a protected PDF detail opens the exact admitted viewer only after native preview readiness', async () => {
  jest.spyOn(UIManager, 'getViewManagerConfig').mockReturnValue({});
  const doc = {
    ...savedSourceDocument(),
    id: props.sourceId,
    contentHash: props.expectedContentHash,
  };
  let retained = true;
  const current = () => retained;
  const subscriptions = new Set<() => void>();
  const subscribe = (callback: () => void) => {
    subscriptions.add(callback);
    return () => {
      subscriptions.delete(callback);
    };
  };
  const lifetime = NativeModules.MedicalDocumentThumbnailView;
  const page = await render(
    <MedicalDocumentOriginalFile
      document={doc}
      currentOwner={current}
      subscribeOwner={subscribe}
    />,
  );
  try {
    const action = () => screen.getByTestId('medical-document-file-open');
    const native = () =>
      screen.getByTestId('medical-document-native-file-preview', {
        includeHiddenElements: true,
      });
    expect(native().props.source).toMatchObject({
      sourceId: doc.id,
      expectedContentHash: doc.contentHash,
    });
    expect(action()).toBeDisabled();
    expect(native().props.viewerRequest).toBeUndefined();
    expect(native().props.accessibilityElementsHidden).toBe(true);
    await act(() =>
      native().props.onPreviewState({ nativeEvent: { available: true } }),
    );
    expect(action()).toBeEnabled();
    await fireEvent.press(action());
    expect(native().props.viewerRequest).toBe(1);
    const { ownerRevision } = native().props.source;
    expect(lifetime.beginViewerLifetime).toHaveBeenCalledWith(
      ownerRevision,
      doc.id,
      doc.contentHash,
    );
    for (const change of subscriptions) change();
    expect(lifetime.endViewerLifetime).not.toHaveBeenCalled();
    retained = false;
    for (const change of subscriptions) change();
    expect(lifetime.endViewerLifetime).toHaveBeenCalledWith(ownerRevision);
    expect(native().props.viewerRequest).toBe(1); // bridge withdrawal precedes React detach
    await page.rerender(
      <MedicalDocumentOriginalFile document={doc} currentOwner={current} />,
    );
    expect(
      screen.queryByTestId('medical-document-native-file-preview', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    expect(action()).toBeDisabled();
  } finally {
    await page.unmount();
  }
});

test('the existing catalog scope admits the exact owned PDF/TXT row, never a clone or unsupported file', async () => {
  const base = {
    ...savedSourceDocument(),
    id: props.sourceId,
    contentHash: props.expectedContentHash,
  };
  const pdf = { ...base, title: 'Synthetic.pdf' };
  const txt = { ...base, title: 'Synthetic.txt' };
  const unsupported = { ...base, title: 'Synthetic.zip' };
  let retained = true;
  const scope = await prepareMedicalDocumentThumbnailScope(
    [pdf, txt, unsupported],
    () => retained,
  );
  expect(scope?.admits(pdf)).toBe(true);
  expect(scope?.admits(txt)).toBe(true);
  expect(scope?.admits({ ...pdf })).toBe(false);
  expect(scope?.admits(unsupported)).toBe(false);
  retained = false;
  expect(scope?.admits(pdf)).toBe(false);
});
