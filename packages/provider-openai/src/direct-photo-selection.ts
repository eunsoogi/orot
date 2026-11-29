const tokenShape = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const selected = new WeakMap<readonly string[], readonly string[]>();

/** Picker tokens are transient correlation, not permission. Native independently
 * re-proves exact picker owner, request, ordered bytes and local enrollment. */
export function associateDirectPhotoSelection(images: readonly string[], value: unknown) {
  if (
    !Object.isFrozen(images) ||
    !Array.isArray(value) ||
    value.length !== images.length ||
    !value.every((token) => typeof token === 'string' && tokenShape.test(token)) ||
    new Set(value).size !== value.length
  )
    return false;
  selected.set(images, Object.freeze([...value]));
  return true;
}

export function directPhotoSelectionTokens(images: readonly string[]) {
  return selected.get(images);
}

export function removeDirectPhotoGroupImage(images: readonly string[], index: number) {
  const kept = Object.freeze(images.filter((_, item) => item !== index));
  const tokens = selected.get(images);
  if (kept.length && tokens)
    selected.set(kept, Object.freeze(tokens.filter((_, item) => item !== index)));
  return kept.length ? kept : undefined;
}
