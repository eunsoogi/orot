import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const platforms = ['iOS', 'watchOS', 'tvOS', 'visionOS'];

// Only fixed platform labels and availability counts leave this process; inventory strings may contain private data.
export function classifyInventory(runtimes, devices) {
  const counts = Object.fromEntries(
    [...platforms, 'other'].map((platform) => [
      platform,
      {
        runtimes: { available: 0, unavailable: 0, unknown: 0 },
        devices: { available: 0, unavailable: 0, unknown: 0 },
      },
    ]),
  );
  const platformFor = (identifier) =>
    platforms.find(
      (name) =>
        typeof identifier === 'string' &&
        identifier.startsWith(`com.apple.CoreSimulator.SimRuntime.${name}-`),
    ) ?? 'other';
  const availability = (item) =>
    item?.isAvailable === true
      ? 'available'
      : item?.isAvailable === false
        ? 'unavailable'
        : 'unknown';
  if (
    !Array.isArray(runtimes?.runtimes) ||
    !devices?.devices ||
    typeof devices.devices !== 'object' ||
    Array.isArray(devices.devices)
  )
    throw new Error('invalid inventory');
  for (const runtime of runtimes.runtimes)
    counts[platformFor(runtime?.identifier)].runtimes[availability(runtime)]++;
  for (const [identifier, entries] of Object.entries(devices.devices)) {
    if (!Array.isArray(entries)) throw new Error('invalid inventory');
    for (const device of entries) counts[platformFor(identifier)].devices[availability(device)]++;
  }
  return counts;
}

// Inventory failures are diagnostic only and never emit raw command output or alter the build gate.
export function captureInventory(run = execFileSync) {
  try {
    const read = (kind) =>
      JSON.parse(
        run('xcrun', ['simctl', 'list', kind, '--json'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 30000,
        }),
      );
    return { status: 'captured', counts: classifyInventory(read('runtimes'), read('devices')) };
  } catch {
    return { status: 'unavailable' };
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [phase, path] = process.argv.slice(2);
  if (!['after-cleanup', 'before-build'].includes(phase) || !path)
    throw new Error('invalid diagnostic arguments');
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ phase, ...captureInventory() })}\n`);
}
