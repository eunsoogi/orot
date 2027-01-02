import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { iosTestBuildSpec, iosXcodeDeveloperDirectory } from './ios-test-config.mjs';

// Keep repository identity reads independent of the selected Apple developer directory.
function repositoryEnvironment(env) {
  const result = { ...env };
  delete result.DEVELOPER_DIR;
  return result;
}

export function buildInputDigest(root, env = process.env) {
  // Hash app, package, and dependency-patch inputs including the Swift package lock before generated setup rewrites metadata.
  const gitEnv = repositoryEnvironment(env);
  const files = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
    encoding: 'utf8',
    env: gitEnv,
  })
    .split('\0')
    .filter(Boolean);
  const hash = createHash('sha256');
  const selected = files
    .filter(
      (file) =>
        file.startsWith('apps/mobile/') ||
        file.startsWith('packages/') ||
        file.startsWith('vendor/patches/') ||
        ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json', '.nvmrc'].includes(file),
    )
    .sort();
  // Resolve names from HEAD, while retaining the index's selection and JavaScript sort order.
  const entries = execFileSync('git', ['-C', root, 'ls-tree', '-rz', '-l', '--full-tree', 'HEAD'], {
    env: gitEnv,
    maxBuffer: 64 * 1024 * 1024,
  })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const objects = new Map();
  for (const entry of entries) {
    const tab = entry.indexOf('\t');
    const fields = entry.slice(0, tab).trim().split(/\s+/u);
    objects.set(entry.slice(tab + 1), { type: fields[1], id: fields[2], size: Number(fields[3]) });
  }
  const limit = 32 * 1024 * 1024;
  for (let index = 0; index < selected.length;) {
    const batch = [];
    let size = 0;
    while (index < selected.length) {
      const file = selected[index];
      const object = objects.get(file);
      if (!object) throw new Error('Invalid or missing HEAD blob: ' + file);
      if (object.type !== 'blob') {
        if (batch.length) break;
        const bytes = execFileSync('git', ['-C', root, 'show', 'HEAD:' + file], {
          env: gitEnv,
          maxBuffer: limit,
        });
        hash.update(JSON.stringify([file, bytes.length]));
        hash.update(bytes);
        index += 1;
        break;
      }
      if (!Number.isSafeInteger(object.size) || object.size > limit)
        throw new Error('Invalid or oversized HEAD blob: ' + file);
      if (batch.length && size + object.size > limit) break;
      batch.push({ file, ...object });
      size += object.size;
      index += 1;
    }
    if (!batch.length) continue;
    // Object IDs avoid Git's line-oriented batch protocol interpreting unusual path names.
    const output = execFileSync('git', ['-C', root, 'cat-file', '--batch'], {
      env: gitEnv,
      input: batch.map((item) => item.id).join('\n') + '\n',
      maxBuffer: limit + batch.length * 128 + 1024,
    });
    let offset = 0;
    for (const item of batch) {
      const end = output.indexOf(10, offset);
      const header = output.subarray(offset, end).toString('ascii');
      if (end < 0 || header !== `${item.id} blob ${item.size}`)
        throw new Error('Unexpected Git object response for ' + item.file);
      const begin = end + 1;
      const next = begin + item.size;
      if (next >= output.length || output[next] !== 10)
        throw new Error('Truncated Git object response for ' + item.file);
      hash.update(JSON.stringify([item.file, item.size]));
      hash.update(output.subarray(begin, next));
      offset = next + 1;
    }
    if (offset !== output.length) throw new Error('Unexpected trailing Git object data');
  }
  return hash.digest('hex');
}

export function productContext(root, profile, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true')
    throw new Error('Run-bound integration products require GitHub Actions');
  const gitEnv = repositoryEnvironment(env);
  // A HEAD digest cannot describe modified build inputs. Generated dependency outputs
  // live outside these tracked sources; producers and consumers must preserve checkout bytes.
  const changes = execFileSync(
    'git',
    [
      '-C',
      root,
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      'apps/mobile',
      'packages',
      'vendor/patches',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'package.json',
      '.nvmrc',
    ],
    { encoding: 'utf8', env: gitEnv },
  ).trim();
  if (changes)
    throw new Error('iOS product source inputs differ from the committed head:\n' + changes);
  const runId = Number(env.GITHUB_RUN_ID);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  const sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    env: gitEnv,
  }).trim();
  if (
    !Number.isSafeInteger(runId) ||
    runId <= 0 ||
    !Number.isSafeInteger(attempt) ||
    attempt <= 0 ||
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ||
    sha !== env.GITHUB_SHA
  )
    throw new Error('iOS product source/run identity mismatch');
  const spec = iosTestBuildSpec(profile);
  const xcode = execFileSync('xcodebuild', ['-version'], { encoding: 'utf8', env }).trim();
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version'], {
    encoding: 'utf8',
    env,
  }).trim();
  const platform = execFileSync('uname', ['-s'], { encoding: 'utf8', env }).trim();
  const architecture = execFileSync('uname', ['-m'], { encoding: 'utf8', env }).trim();
  // Keep the requested versioned path in provenance; xcode-select may resolve its symlink differently across image releases.
  const developerDirectory = env.DEVELOPER_DIR ?? '';
  if (
    xcode.split('\n')[0] !== 'Xcode ' + spec.xcode ||
    sdk !== spec.sdk ||
    platform !== 'Darwin' ||
    architecture !== spec.architecture ||
    developerDirectory !== iosXcodeDeveloperDirectory
  ) {
    throw new Error(
      'iOS product toolchain mismatch: expected Xcode ' +
        spec.xcode +
        ', iOS Simulator SDK ' +
        spec.sdk +
        ', platform Darwin, architecture ' +
        spec.architecture +
        ', developer directory ' +
        iosXcodeDeveloperDirectory +
        '; actual ' +
        xcode.split('\n')[0] +
        ', iOS Simulator SDK ' +
        sdk +
        ', platform ' +
        platform +
        ', architecture ' +
        architecture +
        ', developer directory ' +
        (developerDirectory || '(unset)'),
    );
  }
  return {
    runId,
    attempt,
    sourceSha: sha,
    profile: spec.productProfile,
    spec,
    inputDigest: buildInputDigest(root, env),
    configurationDigest: createHash('sha256').update(JSON.stringify(spec)).digest('hex'),
    toolchain: {
      xcode,
      sdk,
      platform,
      architecture,
      macOS: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8', env }).trim(),
      developerDirectory,
      node: env.EXPECTED_NODE_VERSION ?? process.version,
      swiftPackageLockDigest: createHash('sha256')
        .update(
          readFileSync(
            join(
              root,
              'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
            ),
          ),
        )
        .digest('hex'),
    },
  };
}
