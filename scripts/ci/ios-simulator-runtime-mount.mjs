// Read how the runtime of a Simulator is mounted, because a remount can shut its devices down.
import { execFileSync } from 'node:child_process';

/** Every registration of the configured runtime. The same build can be registered more than once. */
export function matchingRuntimeImages(images, { runtime, runtimeBuild }) {
  return Object.values(images ?? {}).filter(
    (image) =>
      image.runtimeIdentifier === runtime && (!runtimeBuild || image.build === runtimeBuild),
  );
}

/**
 * Describe how a runtime is mounted. A cryptex runtime can start on a plain disk image mount, and macOS can
 * shut its devices down when it mounts the runtime as a cryptex later (Apple known issue 191574717).
 */
export function describeRuntimeMount(images, config) {
  return matchingRuntimeImages(images, config).map(({ kind, state, mountPath = '' }) => ({
    kind: kind ?? null,
    state: state ?? null,
    mount: mountPath.includes('/com.apple.security.cryptexd/mnt/')
      ? 'cryptex'
      : mountPath.startsWith('/Library/Developer/CoreSimulator/Volumes/')
        ? 'disk-image'
        : mountPath
          ? 'other'
          : 'none',
  }));
}

/** Read the mounts for a diagnostic. A missing answer is recorded as null and never decides a result. */
export function readRuntimeMount(config) {
  try {
    const images = execFileSync('xcrun', ['simctl', 'runtime', 'list', '-j'], {
      encoding: 'utf8',
      timeout: 20_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return describeRuntimeMount(JSON.parse(images), config);
  } catch {
    return null;
  }
}
