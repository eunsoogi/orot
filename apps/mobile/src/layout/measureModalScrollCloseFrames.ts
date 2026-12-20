import type { ComponentRef } from 'react';
import type { ScrollView, View } from 'react-native';
import type { NavigationGeometryRect as Rect } from '../navigation/navigationGeometry';

interface ModalScrollCloseFrames {
  readonly rootSize: Pick<Rect, 'width' | 'height'>;
  readonly clip: Rect;
  readonly content: Rect;
  readonly leading?: Rect;
}

/** Request three frame witnesses from the same committed modal body. */
export function measureModalScrollCloseFrames(
  root: ComponentRef<typeof View>,
  scroll: ComponentRef<typeof ScrollView>,
  publish: (frames: ModalScrollCloseFrames) => void,
  heading?: ComponentRef<typeof View>,
) {
  const viewport = scroll.getNativeScrollRef();
  const inner = scroll.getInnerViewRef();
  if (!viewport || !inner) return;
  measureCloseFrames(root, viewport, inner, publish, heading);
}

/** An owned, non-scrolling status can prove its actual body without wrapping
 * the rest of the modal in another ScrollView. */
export function measureModalInlineCloseFrames(
  root: ComponentRef<typeof View>,
  body: ComponentRef<typeof View>,
  heading: ComponentRef<typeof View>,
  publish: (frames: ModalScrollCloseFrames) => void,
) {
  measureCloseFrames(root, body, body, publish, heading);
}

type RelativeHost = Pick<ComponentRef<typeof View>, 'measureLayout'>;

function measureCloseFrames(
  root: ComponentRef<typeof View>,
  viewport: RelativeHost,
  inner: RelativeHost,
  publish: (frames: ModalScrollCloseFrames) => void,
  heading?: ComponentRef<typeof View>,
) {
  let rootSize: ModalScrollCloseFrames['rootSize'] | undefined;
  let clip: Rect | undefined;
  let content: Rect | undefined;
  let leading: Rect | undefined;
  const ready = () => {
    if (rootSize && clip && content && (!heading || leading))
      publish(
        leading
          ? { rootSize, clip, content, leading }
          : { rootSize, clip, content },
      );
  };
  root.measure((_x, _y, width, height) => {
    rootSize = { width, height };
    ready();
  });
  viewport.measureLayout(root, (x, y, width, height) => {
    clip = { x, y, width, height };
    if (viewport === inner) content = clip;
    ready();
  });
  if (viewport !== inner)
    inner.measureLayout(root, (x, y, width, height) => {
      content = { x, y, width, height };
      ready();
    });
  heading?.measureLayout(root, (x, y, width, height) => {
    leading = { x, y, width, height };
    ready();
  });
}
