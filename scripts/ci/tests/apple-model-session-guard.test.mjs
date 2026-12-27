import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  unguardedModelSessions,
  unguardedModelSessionUses,
} from '../apple-model-session-guard.mjs';

const appRoots = ['apps/mobile/ios/Navigation', 'apps/mobile/ios/OrotMobile'];
const guard = '!(OROT_TESTS && targetEnvironment(simulator))';
const use = 'let session: LanguageModelSession';

test('the app target names the real model session only outside Simulator test products', () => {
  assert.deepEqual(unguardedModelSessionUses(appRoots), []);
});

test('the scan reads both OrotMobile and Navigation app-target sources', () => {
  const codec = readFileSync('apps/mobile/ios/OrotMobile/AppleFoundationModelsCodec.swift', 'utf8');
  assert.match(codec, /static func outputTokens\(_ session: LanguageModelSession\)/);
  // The state that stopped every hosted UI test build (#4675).
  assert.equal(unguardedModelSessions(codec.replace(`#if ${guard}`, '#if true')).length, 1);

  const navSource = readFileSync('apps/mobile/ios/Navigation/ComposerGlassView.swift', 'utf8');
  assert.equal(unguardedModelSessions(`${navSource}\n${use}\n`).length, 1);
});

test('unguardedModelSessionUses scans nested subdirectories across multiple roots', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apple-model-session-guard-'));
  try {
    const nested = join(dir, 'Navigation', 'Sub');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, 'Leak.swift'), `${use}\n`);
    assert.deepEqual(unguardedModelSessionUses([join(dir, 'Navigation')]), [
      `${join(dir, 'Navigation', 'Sub', 'Leak.swift')}:1`,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a use that the Simulator test product can compile is found with its line', () => {
  for (const source of [
    use,
    `#if canImport(FoundationModels)\n${use}\n#endif`,
    `#if OROT_TESTS && targetEnvironment(simulator)\n${use}\n#endif`,
    `#if ${guard}\n#else\n${use}\n#endif`,
    `#if ${guard}\n#endif\n${use}`,
    `#if !OROT_TESTS || canImport(FoundationModels)\n${use}\n#endif`,
    `#if !(OROT_TESTS && OROT_PCC_ENABLED)\n${use}\n#endif`,
    `#if !(OROT_TESTS && targetEnvironment(macCatalyst))\n${use}\n#endif`,
    `#if OROT_TESTS unexpectedToken\n${use}\n#endif`,
    `#if ${guard}\n#elseif canImport(FoundationModels)\n${use}\n#endif`,
    `#if swift(>=6.0)\n${use}\n#endif`,
    'let text = "\\(LanguageModelSession.self)"',
  ]) {
    const targetLine = source
      .split('\n')
      .findIndex((line) => line.includes('LanguageModelSession'));
    assert.deepEqual(unguardedModelSessions(source), [targetLine + 1], source);
  }
});

test('a guarded use, a comment and a string are not found', () => {
  for (const source of [
    `#if ${guard}\n${use}\n#endif`,
    `#if canImport(FoundationModels) && ${guard}\n${use}\n#endif`,
    `#if OROT_PCC_ENABLED && ${guard} // real session\n${use}\n#endif`,
    `#if canImport(FoundationModels)\n#if ${guard}\n${use}\n#endif\n#endif`,
    `#if OROT_TESTS && targetEnvironment(simulator)\n#else\n${use}\n#endif`,
    `#if OROT_TESTS\n#elseif canImport(FoundationModels)\n${use}\n#endif`,
    `#if !OROT_TESTS\n${use}\n#endif`,
    '// LanguageModelSession\n/* LanguageModelSession */',
    'let domain = "FoundationModels.LanguageModelSession.Error"',
  ])
    assert.deepEqual(unguardedModelSessions(source), [], source);
});
