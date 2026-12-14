/** Ephemeral owner of a named app quick send; text or restored intent cannot issue it. */
interface ExplicitSummaryOwner {
  readonly current: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

const owners = new WeakMap<object, ExplicitSummaryOwner>();

export function bindExplicitRecentHealthSummary(
  observer: object,
  owner: ExplicitSummaryOwner,
) {
  owners.set(observer, owner);
}

export function takeExplicitRecentHealthSummary(observer?: object) {
  if (!observer) return;
  const owner = owners.get(observer);
  owners.delete(observer);
  return owner;
}
