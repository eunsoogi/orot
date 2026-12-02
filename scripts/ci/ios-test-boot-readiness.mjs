const migrationMarker = 'Data Migration Failed';
const readinessBudgetMs = 15_000;

/** Bootstatus progress stays verbatim; retain only a bounded suffix per stream to detect split markers. */
export function observeIosBootMigrationMarker(command, stdout, stderr) {
  let found = false;
  for (const [stream, destination] of [
    [command.stdout, stdout],
    [command.stderr, stderr],
  ]) {
    let previous = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      destination.write(chunk);
      const text = previous + chunk;
      if (text.includes(migrationMarker)) found = true;
      previous = text.slice(-(migrationMarker.length - 1));
    });
  }
  return () => found;
}

/** Only a clean bootstatus exit can be corroborated by fresh, bounded, read-only service evidence. */
export function confirmIosBootStatus(
  outcome,
  { migrationFailed, verifyOwner, run, lintInventory, diagnose, now = () => performance.now() },
) {
  if (outcome.status !== 0 || outcome.signal)
    throw Object.assign(
      new Error(`iOS bootstatus failed: ${outcome.signal ?? outcome.status}`),
      outcome,
    );
  if (!migrationFailed) return;

  const deadline = now() + readinessBudgetMs;
  function commandOptions() {
    const timeout = Math.floor(deadline - now());
    if (timeout <= 0)
      throw Object.assign(new Error('iOS boot readiness timed out'), { code: 'ETIMEDOUT' });
    return { timeout, killSignal: 'SIGKILL' };
  }

  let step = 'ownership';
  diagnose({ event: 'boot-migration-marker-observed' });
  try {
    const device = verifyOwner(commandOptions());
    if (device.state !== 'Booted' || device.isAvailable !== true)
      throw new Error('Owned integration test simulator is not booted and available');
    step = 'springboard';
    const services = run(['spawn', device.udid, 'launchctl', 'list'], commandOptions());
    const springBoard = services
      .split(/\r?\n/)
      .filter((line) => /(?:^|[\t ])com\.apple\.SpringBoard[\t ]*$/.test(line));
    if (
      springBoard.length !== 1 ||
      !/^[1-9][0-9]*[\t ]+0[\t ]+com\.apple\.SpringBoard[\t ]*$/.test(springBoard[0])
    )
      throw new Error('Owned simulator SpringBoard is not running');
    step = 'app-inventory';
    const inventory = run(['listapps', device.udid], commandOptions()).trim();
    // simctl prints an OpenStep dictionary. Its installed-app metadata must be nonempty and parseable.
    if (
      !/^\{[\s\S]*\}$/.test(inventory) ||
      !/^\s*CFBundleIdentifier\s*=\s*[^;\s]+\s*;/m.test(inventory)
    )
      throw new Error('Owned simulator app inventory is unavailable');
    lintInventory(inventory, commandOptions());
    commandOptions(); // A late response is not readiness evidence, even if its exit was clean.
    diagnose({ event: 'boot-migration-readiness-confirmed' });
  } catch (error) {
    diagnose({ event: 'boot-migration-readiness-rejected', step });
    throw error;
  }
}
