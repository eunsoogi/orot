type Confirm = () => Promise<boolean>;

export type DeferredStepAdmission<T> =
  | { kind: 'ready'; steps: T | null; confirm: Confirm }
  | { kind: 'unavailable' };

/** A chart-owned, nonblocking refresh cannot adopt an older writer or lock
 * receipt. Keep this runner outside the splash promise and start only after an
 * actually rendered route supplies its current owner and exact proof.
 */
export async function settleDeferredStepDisplay<T>({
  signal,
  current,
  initial,
  read,
  publish,
}: {
  signal: AbortSignal;
  current: () => boolean;
  initial: Confirm;
  read: () => Promise<DeferredStepAdmission<T>>;
  publish: (result: T | null) => void;
}): Promise<'published' | 'unavailable' | 'retired'> {
  const live = () => !signal.aborted && current();
  const verified = async (proof: Confirm) => {
    try {
      return (await proof()) === true;
    } catch {
      return false;
    }
  };
  if (!live() || !(await verified(initial)) || !live()) return 'retired';
  let attempt: DeferredStepAdmission<T>;
  try {
    attempt = await read();
  } catch {
    return live() ? 'unavailable' : 'retired';
  }
  if (!live()) return 'retired';
  if (attempt.kind !== 'ready') return 'unavailable';
  // New secure read proof cannot replace the start owner. Check both again,
  // then call the publisher in the same JS turn as the selection/lifetime check.
  if (
    !(await verified(attempt.confirm)) ||
    !(await verified(initial)) ||
    !live()
  )
    return 'retired';
  publish(attempt.steps);
  return 'published';
}
