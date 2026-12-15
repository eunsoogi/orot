type Entry = (() => boolean) & { routeOwnsDraft?: () => boolean };

/** Foreground access gates actions, while the same route keeps its existing preview. */
export function ownsAttachment(
  owner: { paused(): boolean },
  entry?: Entry,
  purpose?: 'display',
) {
  if (purpose === 'display')
    return (entry?.routeOwnsDraft ?? entry)?.() !== false;
  return !owner.paused() && entry?.() !== false;
}
