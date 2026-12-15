// Read the caller's current scale on every hook invocation, including rerenders.
export function a2uiWindowDimensions(width: number, readScale: () => number) {
  return {
    __esModule: true,
    default: () => ({ width, height: 844, scale: 3, fontScale: readScale() }),
  };
}
