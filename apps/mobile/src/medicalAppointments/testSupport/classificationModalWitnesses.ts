import { View, type HostInstance } from 'react-native';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import type { NavigationGeometryRect } from '../../navigation/navigationGeometry';

type Witness = (x: number, y: number, width: number, height: number) => void;
type Receiver = { readonly props?: { readonly testID?: string } };
type Geometry = {
  windowBounds?: NavigationGeometryRect;
  viewportBounds?: NavigationGeometryRect;
  safeAreaInsets?: Readonly<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  }>;
};

export const readerModalHost = 'measured-modal-action-surface';
export const readerModalBody = 'measured-modal-action-body';
export const readerDirectClose = 'modal-direct-bottom-dock';

/** Native-boundary callbacks from the actual padded reader host and child. */
export function installClassificationModalWitnesses() {
  let host = { x: 16, y: 47, width: 358, height: 763 };
  let body = { x: 0, y: 0, width: 358, height: 719 };
  let held = false;
  const delayed: Array<() => void> = [];
  function deliver(rect: NavigationGeometryRect, read: Witness) {
    const invoke = () => read(rect.x, rect.y, rect.width, rect.height);
    if (held) delayed.push(invoke);
    else invoke();
  }
  const root = mockMeasureInWindow(function (this: Receiver, receive) {
    if (this.props?.testID === readerModalHost) deliver(host, receive);
  });
  const prototype = (
    View as unknown as {
      prototype: {
        measureLayout: (ancestor: HostInstance, read: Witness) => void;
      };
    }
  ).prototype;
  const measure = jest
    .spyOn(prototype, 'measureLayout')
    .mockImplementation(function (this: Receiver, _ancestor, read) {
      if (this.props?.testID === readerModalBody) deliver(body, read);
    });
  return {
    hold() {
      held = true;
    },
    release() {
      held = false;
      delayed.splice(0).forEach(invoke => invoke());
    },
    geometry(packet: Geometry) {
      const window = packet.windowBounds;
      const viewport = packet.viewportBounds ?? window;
      const insets = packet.safeAreaInsets;
      if (!window || !viewport || !insets) return;
      const x = Math.max(viewport.x, window.x + insets.left) + 16;
      const y = Math.max(viewport.y, window.y + insets.top);
      const right =
        Math.min(
          viewport.x + viewport.width,
          window.x + window.width - insets.right,
        ) - 16;
      const bottom = Math.min(
        viewport.y + viewport.height,
        window.y + window.height - insets.bottom,
      );
      host = { x, y, width: right - x, height: bottom - y };
      body = {
        x: 0,
        y: 0,
        width: host.width,
        height: Math.max(0, host.height - 44),
      };
    },
    bodyHeight(height: number) {
      body = { ...body, height };
    },
    restore() {
      measure.mockRestore();
      root.mockRestore();
    },
  };
}
