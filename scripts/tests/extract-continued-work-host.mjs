import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Compile the actual native method against platform doubles, never a copied algorithm.
// The explicit adjacent markers fail closed if production structure changes.
function sliceBetween(source, start, end) {
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  assert.ok(source.indexOf(start) < source.indexOf(end));
  return source.split(start)[1].split(end)[0];
}

const nativeRoot = 'apps/mobile/ios/OrotMobile';
const module = readFileSync(
  `${nativeRoot}/ConversationExecutionModule.swift`,
  'utf8',
);
const processing = readFileSync(
  `${nativeRoot}/ConversationContinuedProcessing.swift`,
  'utf8',
);
const method = sliceBetween(
  module,
  '    @objc(work:active:)\n',
  '    @objc(end:)\n',
);
assert.ok(method.startsWith('    func work('));
const ownershipStart = '    func ownsContinuedWork(';
const ownership =
  ownershipStart +
  sliceBetween(
    module,
    ownershipStart,
    '    /// Milestones contain no prompt, answer, provider identifiers or sensitive metadata.\n',
  );
const activity = sliceBetween(
  processing,
  '/// Observe a granted task without changing its admission, cancellation, or availability.\n',
  '\n#if OROT_TESTS && (targetEnvironment(simulator) || OROT_PHYSICAL_BACKGROUND_ROUTING_TEST)\n    extension ConversationExecutionModule {',
);
assert.ok(activity.startsWith('func conversationContinuedWorkIsActive('));

// The actual diagnostic uses Foundation only; don't pull the iOS scheduler
// class or its UIKit/BackgroundTasks imports into this host-only target.
const observer = sliceBetween(
  processing,
  '/// Opt-in native result stages carry no request IDs, content, model, or error details.\n',
  '/// A user-submitted answer may continue with CPU/network access, never background GPU.\n',
);
assert.ok(observer.startsWith('enum ConversationExecutionStage:'));
assert.ok(observer.includes('func observeConversationExecution('));

writeFileSync(
  process.argv[2],
  `import Foundation\n${observer}${activity}extension ConversationExecutionModule {\n${method}${ownership}}\n`,
);
