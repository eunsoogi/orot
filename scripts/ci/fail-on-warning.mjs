import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import { basename, join } from 'node:path';
import {
  createNativeWarningClassifier,
  isNativeExternalWarning,
} from './native-warning-disposition.mjs';
import {
  isHermesUndeclaredWarning,
  hermesWarningClassifier,
} from './pqueue-warning-disposition.mjs';
import { parseReactHeaderWarning } from './react-header-warning-disposition.mjs';
import { createWarningMarkerScanner } from './warning-marker-scanner.mjs';

const command = process.argv.slice(2);
if (command[0] !== '--' || !command[1])
  throw new Error('Usage: fail-on-warning.mjs -- <command> [arguments...]');

let interruptedSignal;
let spawnFailed = false;
const mapDirectory =
  basename(command[1]) === 'xcodebuild' ? mkdtempSync('/tmp/orot-metro-warning-') : null;
const mapPath = mapDirectory ? join(mapDirectory, `${basename(mapDirectory)}.map`) : null;
const scanner = createWarningMarkerScanner({
  deferWarning: (line) => isHermesUndeclaredWarning(line) || isNativeExternalWarning(line),
  deferSourceExcerpt: parseReactHeaderWarning,
});

/** Forward raw output unchanged and fail on warning markers without a documented non-defect disposition. */
function forwardAndScan(stream, destination, channel) {
  stream.on('data', (chunk) => {
    destination.write(chunk);
    scanner.scan(channel, chunk);
  });
  stream.once('end', () => scanner.flush(channel));
}

const usesProcessGroup = process.platform !== 'win32';
const child = spawn(command[1], command.slice(2), {
  detached: usesProcessGroup,
  stdio: ['inherit', 'pipe', 'pipe'],
  env: mapPath ? { ...process.env, OROT_METRO_WARNING_MAP: mapPath } : process.env,
});
forwardAndScan(child.stdout, process.stdout, 'stdout');
forwardAndScan(child.stderr, process.stderr, 'stderr');
child.once('error', (error) => {
  spawnFailed = true;
  process.stderr.write(`Failed to start ${command[1]}: ${error.message}\n`);
});
// Build tools can start descendants; signal their POSIX group so cancellation reaches the owned command tree.
function forwardSignal(signal) {
  if (child.pid === undefined) {
    child.once('spawn', () => forwardSignal(signal));
    return;
  }
  if (usesProcessGroup) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      if (error.code !== 'ESRCH') {
        process.stderr.write(
          `Could not signal build process group ${child.pid}; signaling its direct child: ${error.message}\n`,
        );
      }
    }
  }
  child.kill(signal);
}

// A group may outlive its leader while descendants hold output pipes, so signal it on every cancellation.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    interruptedSignal ??= signal;
    forwardSignal(signal);
  });
}
child.once('close', (code, signal) => {
  const exitSignal = interruptedSignal ?? signal;
  const childStatus = spawnFailed
    ? 1
    : exitSignal
      ? 128 + (osConstants.signals[exitSignal] ?? 1)
      : (code ?? 1);
  let cleanupFailed = false;
  if (mapPath) {
    try {
      if (childStatus === 0 && !interruptedSignal) {
        let acceptHermes;
        const acceptNative = createNativeWarningClassifier({
          repositoryRoot: process.cwd(),
          args: command.slice(2),
          mapPath,
          reportOrigin: (origin) =>
            process.stderr.write(`IOS_NATIVE_WARNING_ORIGIN ${JSON.stringify(origin)}\n`),
        });
        scanner.classifyDeferred((line) => {
          if (!isHermesUndeclaredWarning(line)) return acceptNative(line);
          acceptHermes ??= hermesWarningClassifier(process.cwd(), mapPath, (origin) => {
            process.stderr.write(`IOS_HERMES_WARNING_ORIGIN ${JSON.stringify(origin)}\n`);
          });
          return acceptHermes(line);
        });
      }
    } catch {
      // If build provenance cannot be established, deferred warnings remain blocking.
    } finally {
      // Only the unique invocation-owned generated map is removed; never bundle source.
      try {
        rmSync(mapPath, { force: true });
        rmdirSync(mapDirectory);
      } catch (error) {
        cleanupFailed = true;
        process.stderr.write(`Could not clean the invocation-owned Metro map: ${error.message}\n`);
      }
    }
  }
  const passed =
    childStatus === 0 && scanner.blockingOccurrences === 0 && !interruptedSignal && !cleanupFailed;
  process.stderr.write(
    `IOS_WARNING_GATE occurrences=${scanner.occurrences} accepted=${scanner.acceptedOccurrences} blocking=${scanner.blockingOccurrences} child_status=${childStatus} signal=${exitSignal ?? 'none'} result=${passed ? 'passed' : 'failed'}\n`,
  );
  process.exitCode = passed ? 0 : childStatus === 0 ? 1 : childStatus;
});
