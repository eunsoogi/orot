import { View, type HostInstance } from 'react-native';

export type WindowMeasurement = (
  x: number,
  y: number,
  width: number,
  height: number,
) => void;
type Measure = (callback: WindowMeasurement) => void;

/** Keep the real host as the receiver. Some views report different frames
 * by testID and some deliberately withhold a callback until a later turn. */
export function mockMeasureInWindow(measure: Measure = () => {}) {
  const { prototype } = View as unknown as {
    prototype: { measureInWindow: Measure };
  };
  return jest.spyOn(prototype, 'measureInWindow').mockImplementation(measure);
}

/** A hook that reads its ref directly needs a host, not a prototype spy. */
export function measuredHost(measureInWindow: Measure) {
  return { measureInWindow } as unknown as HostInstance;
}
