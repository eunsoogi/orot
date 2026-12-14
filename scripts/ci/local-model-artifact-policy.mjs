import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Locally downloaded model payloads are not app resources or checked-in build inputs.
const LOCAL_MODEL_PAYLOAD =
  /\.(?:litertlm|safetensors|gguf)(?:\.(?:part|partial|download|tmp|zip|gz|xz))?$/iu;

export function findTrackedLocalModelPath(paths) {
  return paths.find((path) => LOCAL_MODEL_PAYLOAD.test(path));
}

export function hasBundledLocalModelPayload(bundlePath) {
  // Never cross a symlinked app boundary or inspect resource contents.
  if (!lstatSync(bundlePath).isDirectory()) throw new Error('Expected an app bundle directory');
  const pending = [bundlePath];
  while (pending.length) {
    const directory = pending.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (LOCAL_MODEL_PAYLOAD.test(entry.name)) return true;
      if (entry.isSymbolicLink() && LOCAL_MODEL_PAYLOAD.test(readlinkSync(path))) return true;
      if (entry.isDirectory()) pending.push(path);
    }
  }
  return false;
}

export function assertAppHasNoLocalModelPayload(bundlePath) {
  if (hasBundledLocalModelPayload(bundlePath)) {
    throw new Error(
      'Local model payload bundled; models must be downloaded by users after install',
    );
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
    if (findTrackedLocalModelPath(tracked)) {
      throw new Error(
        'Local model payload tracked in this build; models must be downloaded by users after install',
      );
    }
  } else if (args.length === 2 && args[0] === '--app-bundle' && args[1]) {
    assertAppHasNoLocalModelPayload(args[1]);
  } else {
    throw new Error('Usage: local-model-artifact-policy.mjs [--app-bundle <app>]');
  }
}
