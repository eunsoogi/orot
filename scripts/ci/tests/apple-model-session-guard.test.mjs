import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  unguardedModelSessions,
  unguardedModelSessionUses,
} from '../apple-model-session-guard.mjs';

const app = 'apps/mobile/ios/OrotMobile';
const guard = '!(OROT_TESTS && targetEnvironment(simulator))';
const use = 'let session: LanguageModelSession';

test('the app target names the real model session only outside Simulator test products', () => {
  assert.deepEqual(unguardedModelSessionUses(app), []);
});

test('the scan reads the files that hold the real session', () => {
  const source = readFileSync(`${app}/AppleFoundationModelsCodec.swift`, 'utf8');
  assert.match(source, /static func outputTokens\(_ session: LanguageModelSession\)/);
  // The state that stopped every hosted UI test build (#4675).
  assert.equal(unguardedModelSessions(source.replace(`#if ${guard}`, '#if true')).length, 1);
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
    `#if ${guard}\n#elseif canImport(FoundationModels)\n${use}\n#endif`,
    `#if swift(>=6.0)\n${use}\n#endif`,
  ])
    assert.deepEqual(unguardedModelSessions(source), [source.split('\n').indexOf(use) + 1], source);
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
