import assert from 'node:assert/strict';
import test from 'node:test';
import { usesRetiredConversationTab } from '../native-conversation-route-policy.mjs';

test('native Conversation route policy rejects a retired tab passed after a nested first argument', () => {
  assert.equal(
    usesRetiredConversationTab(`try NavigationUITestConditions.openTab(
      launch(),
      "conversation",
      markers: ["rag-conversation-screen"],
    )`),
    true,
  );
  assert.equal(
    usesRetiredConversationTab('try openOverflowTab(launch(reuse: true), tab: "conversation")'),
    true,
  );
});

test('current Overview calls and the shared retirement assertion remain allowed', () => {
  assert.equal(
    usesRetiredConversationTab(`try openTab(
      launch(),
      "overview",
      markers: ["rag-conversation-screen"],
    )
    // openTab(launch(), "conversation", markers: [])
    /* Outer /* nested */ let removed = "navigation-tab-conversation" */`),
    false,
  );
  const absence =
    'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)';
  assert.equal(usesRetiredConversationTab(absence, 'NavigationUITestConditions.swift'), false);
  assert.equal(usesRetiredConversationTab(absence, 'Unexpected.swift'), true);
});
