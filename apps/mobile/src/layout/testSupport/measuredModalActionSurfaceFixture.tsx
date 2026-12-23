import { fireEvent, screen } from '@testing-library/react-native';
import { ScrollView, View, type HostInstance } from 'react-native';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { AppText } from '../AppText';
import { MeasuredModalActionSurface } from '../MeasuredModalActionSurface';
import { modalGeometry, geometryID } from './fullScreenPhotoRailFixture';

export const closeID = 'synthetic-close';
export const saveID = 'synthetic-save';
export const bodyID = 'measured-modal-action-body';
export const headingID = 'measured-modal-natural-heading';
export const dockID = 'modal-direct-bottom-dock';
export const topID = 'floating-modal-action-overlay';
export const host = { x: 12, y: 44, width: 336, height: 690 };
export const bodyFrame = { x: 0, y: 70, width: 336, height: 550 };
export const headingFrame = { x: 12, y: 0, width: 106, height: 40 };
export const ordinary = modalGeometry('compact');
type Witness = (x: number, y: number, width: number, height: number) => void;
type MeasureHost = { readonly props?: { readonly testID?: string } };

export function installWitnesses() {
  let body = bodyFrame,
    heading = headingFrame;
  let held = false;
  const delayed: (() => void)[] = [];
  const deliver = (callback: () => void) =>
    held ? delayed.push(callback) : callback();
  const root = mockMeasureInWindow(function (this: MeasureHost, receive) {
    if (this.props?.testID === 'measured-modal-action-surface')
      deliver(() => receive(host.x, host.y, host.width, host.height));
  });
  const prototype = (
    View as unknown as {
      prototype: { measureLayout: (root: HostInstance, read: Witness) => void };
    }
  ).prototype;
  const child = jest
    .spyOn(prototype, 'measureLayout')
    .mockImplementation(function (this: MeasureHost, _root, read) {
      const rect = this.props?.testID === bodyID ? body : heading;
      deliver(() => read(rect.x, rect.y, rect.width, rect.height));
    });
  return {
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      delayed.splice(0).forEach(receive => receive());
    },
    body: (value: typeof bodyFrame) => {
      body = value;
    },
    heading: (value: typeof headingFrame) => {
      heading = value;
    },
    restore: () => {
      child.mockRestore();
      root.mockRestore();
    },
  };
}

export function stage(close: () => void, save: () => void, title = true) {
  return (
    <NavigationGeometryProvider>
      <MeasuredModalActionSurface
        close={{
          label: 'Close',
          onPress: close,
          testID: closeID,
          companion: {
            action: {
              id: 'commit',
              label: 'Save',
              accessibilityLabel: 'Save',
              disabled: true,
              testID: saveID,
              systemImageName: 'checkmark',
            },
            onPress: save,
          },
        }}
        heading={
          title ? (
            <AppText accessibilityRole="header">Actual title</AppText>
          ) : undefined
        }
      >
        <ScrollView testID="synthetic-scroll">
          <AppText>Actual content</AppText>
        </ScrollView>
      </MeasuredModalActionSurface>
    </NavigationGeometryProvider>
  );
}

export async function signal(payload: object = ordinary) {
  await fireEvent(
    screen.getByTestId(geometryID, { includeHiddenElements: true }),
    'geometryChange',
    { nativeEvent: payload },
  );
}
export async function frame(testID: string, layout: typeof host) {
  await fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout },
  });
}
