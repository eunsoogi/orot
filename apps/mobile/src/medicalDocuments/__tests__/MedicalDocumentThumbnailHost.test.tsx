import { render } from '@testing-library/react-native';
import { UIManager } from 'react-native';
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
  return mocked;
});

const props = {
  sourceId: '4d423ece-b821-4f05-8510-419fcf1baacd',
  expectedContentHash: `sha256:${'a'.repeat(64)}`,
  protectionGeneration: '8530c523-f92c-4342-a299-7fed9dcb54ff',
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
    <MedicalDocumentThumbnailHost {...props} protectionGeneration="" />,
  );
  expect(tree.toJSON()).toBeNull();
});
