export function formatByteSize(byteCount: number): string {
  if (byteCount < 1024) return `${byteCount} B`;
  const kilobytes = byteCount / 1024;
  if (kilobytes < 1024) return `${Math.max(1, Math.round(kilobytes))} KB`;
  return `${(kilobytes / 1024).toFixed(1)} MB`;
}
