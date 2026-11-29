/** First placement needs the measured header; zero is not a placeholder spacer. */
export function scheduleTimelineGeometryReady(
  header: number,
  bottom: number,
  trailing: number,
) {
  return (
    header > 0 &&
    bottom >= 0 &&
    trailing >= 0 &&
    [header, bottom, trailing].every(Number.isFinite)
  );
}
