# Language model provider contracts

> Current XCTest/XCUITest commands are in [development.md](development.md); the [requirement map](ios-validation.md) links the original scenarios to their maintained tests.

`@orot/model-runtime` defines one normalized `LanguageModelProvider` interface
for the in-memory fake, Apple Foundation Models, and the ChatGPT plan adapter.
The shared conformance suite is in
[`packages/model-runtime/__tests__/providerConformance.ts`](../packages/model-runtime/__tests__/providerConformance.ts)
and uses only synthetic visit text and source IDs.

## Normalized behavior

| Behavior                       | In-memory fake                          | Apple Foundation Models                                                                              | ChatGPT plan                                                                                      |
| ------------------------------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Input                          | Text by default                         | Text only; image and audio input return `unsupported_input`                                          | Text only; unsupported input is rejected before the native request                                |
| Completion                     | `ProviderResult<LanguageModelResponse>` | Same normalized result after checking model availability                                             | Same normalized result collected from the completed stream                                        |
| Streaming                      | Text deltas and terminal response       | Cumulative native snapshots become append-only text deltas; a rewrite is an error                    | Responses events become normalized deltas and a terminal response                                 |
| Structured output              | Only when enabled in fake capabilities  | Supported through guided generation and normalized JSON output                                       | Not supported; returns `unsupported_capability` before starting a request                         |
| Tool calls                     | Only when enabled in fake capabilities  | Returns normalized calls; the provider does not execute them                                         | Supports local function tools; hosted tools are explicitly rejected                               |
| Availability and authorization | Configured deterministic result         | Preserves explicit Apple availability states as `provider_unavailable`; `modelNotReady` is retryable | Preserves authorization, usage-limit, and service-availability errors as distinct provider errors |
| Fallback                       | None                                    | Does not switch to another provider                                                                  | Does not switch to API-key billing or another endpoint                                            |

`LanguageModelCapabilities` is the contract consumers use before selecting an
operation. A `false` capability requires an explicit `unsupported_capability`
failure. Invalid input is rejected before native work. Providers return errors
as `{ ok: false, error }`; they do not silently change providers, endpoints, or
billing paths.

For ChatGPT, OAuth failures map to `authentication_required`, plan usage limits
to `rate_limited`, and transport/service failures to retryable
`provider_unavailable`. Apple reports an unavailable model without attempting
generation; only `modelNotReady` is marked retryable. These error categories
describe the adapter response and do not promise that retrying will succeed.

Streaming consumers may close an active iterator. The adapter then requests
cancellation of its native work. Apple bridge cancellation does not prove that
Foundation Models stopped underlying inference. ChatGPT Simulator cancellation
uses a synthetic account and intercepted HTTP responses, so it does not prove a
live service stopped processing a request.

## Processing location and app-data permissions

`LanguageModelCapabilities.processing` declares where an adapter processes
request content: `on-device` or `remote`. An adapter that declares nothing is
remote (`providerProcessingLocation`). Apple Foundation Models on the device
declares `on-device`; Private Cloud Compute, the ChatGPT plan, the Claude and
Gemini API adapters and Calendar Decisions are remote.

Selection derives `remoteProcessing` from an option's `privacyBoundary`, and the
on-device consent path trusts that value, so the two must agree for every option
the selection layer can build.
`apps/mobile/src/providers/__tests__/optionProcessingLocation.test.ts` builds
every such option (Apple on-device and Private Cloud Compute for every
availability status and for a failed availability read, ChatGPT plan models for
two accounts, every registered API-key vendor from its catalog and as a saved
row, Calendar Decisions available and unavailable, and the Private Cloud Compute
voice row) and checks the declared location against `privacyBoundary` and the
resolved `remoteProcessing`. It also lists every source site that writes a
`privacyBoundary` property into an object, so a new option factory fails the
test until it is enumerated or explained.

The declaration describes a processing boundary only. It never grants a local
write, an app-data read, a recipient, an account or consent. The paths that do
need such a permission compare the provider through one planning-owned
allowlist in `apps/mobile/src/agent/execution/appDataModelAllowlist.ts`, and
each keeps the rest of its gate (model id, selection witness, lease, consent)
unchanged:

| Path                                                                                   | Allowlist today                                      |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Saving memory from a conversation, including the local note and archived answer memory | Apple on-device                                      |
| Remote answer memory proven by the native plan owner                                   | ChatGPT plan                                         |
| Bookmarking Visit Questions                                                            | Apple on-device                                      |
| Remembering a Health Summary section and classifying that request                      | Apple on-device                                      |
| Generating a recording title on the device                                             | Apple on-device                                      |
| Local Daily document and its report bookmark                                           | Apple on-device, exact app instance for the document |
| Protected local input when a conversation resolves its voice selection                 | Apple on-device                                      |

A test-only adapter that declares `processing: 'on-device'` and every text
capability is refused on the on-device paths with no model dispatch, no
confirmation and no storage write (`appDataModelAllowlistPaths.test.ts`, the
`unlisted-on-device-provider` authored memory case and the `declared on-device
provider` recording title case).

The remote answer-memory list is used by `conversationAnswerMemoryProviderOwner`
only; it is not a general list of remote providers that may write app data, and
the boundary check fails if another file calls it. That gate keeps its other
conditions: remote processing, tool calling, no protected local input, no voice
selection, an owner whose provider and model match the selection, and a current
owner. A test-only remote adapter and every API-key vendor get no memory action
and no saved answer (`conversationAnswerMemoryRemoteAllowlist.sqlite.test.ts`).

Adding a provider to either list needs a planning decision.

## Feature vendor boundary check

`apps/mobile/src/providers/__tests__/featureVendorBoundary.test.ts` scans every
feature source file outside `src/providers` with
`providers/testSupport/featureVendorScan.ts`. It records each name taken from a
vendor adapter module, including hyphenated and nested adapter paths, type-only,
side-effect, re-export, `import()` and `require()` references, and a vendor name
that a neutral `src/providers` module re-exports. It also counts vendor provider
id references. Each file's dependencies must equal its entry in
`featureVendorPolicy.ts` or `featureVendorPending.ts` exactly, so a new vendor
name or id comparison in an already listed file fails, and an entry that no
longer matches fails until it is removed.
`featureVendorScan.test.ts` covers each reference form with synthetic sources.

`policy` entries are documented exceptions that stay. The check allows them only
for these named files under `agent/execution/`:

| Policy file                         | Decision it holds                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `appDataModelAllowlist.ts`          | Which providers may take part in app-data writes and protected local reads, including the answer-memory owner list. |
| `settingsConsentRecipient.ts`       | The exact consent recipient named for each existing provider.                                                       |
| `settingsConsentCredential.ts`      | The account credential that owns each existing provider's grants.                                                   |
| `InferenceDisclosureModalPanel.tsx` | How the consent disclosure presents the provider for the account that owns it.                                      |
| `directPhotoConsentScope.ts`        | Which provider and model pairs may receive photos under a photo grant.                                              |
| `prepareJointCalendarReview.ts`     | The credential owner of each party before a joint calendar consent review.                                          |
| `settingsConsentCatalog.ts`         | The permission scopes each provider would ask for; listing a scope grants nothing.                                  |
| `useModelSettingsReview.ts`         | The reviewed disclosure and credential owner before a settings consent save.                                        |

Wording, consent scope and stored grants do not change. Each consent file fails
closed for a provider it does not know, and
`agent/execution/__tests__/unregisteredProviderConsent.test.ts` pins this with
test-only providers: an unregistered remote provider gets no disclosure and no
commit, an unregistered on-device selection is saved with the external authority
suspended and no grant storage opened, a direct remote save stops before any
selection or grant, the photo permission and the credential owner are absent,
and a joint calendar review with an unregistered party is refused.

Stage 2 of [#3669](https://github.com/eunsoogi/orot/issues/3669) removes the
eight migrated photo paths and the Conversation envelope diagnostic from the
43 pending entries. All eight policy files remain. The 34 pending entries include
selection and account resolution, summary presentation and diagnostics, the
local Daily handoff, recording recap and selection, Calendar Decisions and
encounter pages. Small-context handling, including `context_limit` recovery,
waits for the one context window declaration in #3804.

## Conversation and image input

The text contract above and the dedicated image port describe different
operations. A model can expose a separate photo transport while its ordinary
`generate` and `stream` requests still accept only text.

| Selected adapter                  | Conversation text and reviewed OCR            | Original photos in Conversation                          | Other image use                                                       |
| --------------------------------- | --------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| ChatGPT plan                      | Selected account and model                    | Dedicated Plan photo transport, disclosed pair and grant | Same port with separate meal consent                                  |
| Claude and Gemini API keys        | Selected catalog model and credential         | Catalog image support, matching recipient and grant      | Same port with separate meal consent                                  |
| Apple on-device                   | Local model when available                    | No account photo permission                              | Local meal port after OS and model checks                             |
| Apple Private Cloud Compute       | Remote model when available                   | No account photo permission                              | Separate remote meal port after OS and model checks                   |
| OpenAI API for Calendar Decisions | Outside the Conversation selection            | No route                                                 | No route                                                              |
| Synthetic adapter                 | Requires text, tools and its own test consent | No permission from a binding or a meal receipt           | A separately authorized test port can serve the existing meal feature |

`createRagConversationService` and `runRagConversationTurn` keep text and OCR
on the existing multi-agent LangGraph workflow. The responder goes through
`invokeProductionRequest` and the LangChain chat model. OCR requires its own
verified sections and consent. The feature validates citations and owns
retention. The optional A2UI property-presence probe lives in
`providers/conversationEnvelopeDiagnostic.ts`. The feature checks that
diagnostics and the current conversation permit it.

For original photos, `performDirectPhotoSend` checks the selection and Settings
grant. `createConversationPhotoImageSend` runs the existing transient
`runImageAnalysisWorkflow` nodes in order. `prepare_photos` uses the frozen
selection, `admit` checks the live owner and grant, and `analyze` invokes
`ImageInputChatModel` with one human message containing text and JPEG blocks.
`captureDirectPhotoGroup` and `isBoundedInlineJPEG` in `@orot/model-runtime`
preserve order and duplicates. Reject the entire group unless it has one to
three normalized JPEGs, at most 2 MiB each and 4 MiB combined.

`providers/imageInputPort.ts` checks the exact instance and port bound by the
adapter. The catalog account separately owns the disclosed recipient. A copied
ID, a replacement binding or a claimed recipient cannot inherit it. The Plan
adapter and `apiKeyMedia.ts` own wire encoding and the last synchronous handoff
after any credential lookup. The handoff callback stays outside messages and
graph state. There is no substitution of OCR, text, account or destination.
Only a current, validated reply can commit. The current grant can retain the
authored caption. Older grants keep it out of history. The composer publishes
protected photo files only after the reply write succeeds.

### Synthetic checks

- `conversationProviderRoute.sqlite.test.ts` and `conversationPhotoWorkflow.test.ts`
  observe the existing responder nodes and real chat model. A new test provider
  can answer and save a valid turn. Missing capabilities, unavailable selection,
  denied consent, cancellation, refusal and invalid citations leave no answer.
- `conversationPhotoRoute.sqlite.test.ts` previously observed a direct sender
  with no graph. It now observes each image node, the real LangChain invocation,
  one transport call, the SQLite reply and then the file callback. Injected
  unavailable and rebound selections now stop before dispatch. Cancellation,
  refusal, a revoked owner or an echoed image cannot produce a saved reply.
- `sendConversationPhotoImage.test.ts` and `apiKeyMedia.test.ts` check wire
  shape, owner changes and cancellation. `providerImageCapability.sqlite.test.ts`
  distinguishes an absent or unsupported port from an unavailable route, checks
  separate consent and proves that a meal grant gives no Conversation access.
  These checks use synthetic transports and in-memory data only.

## Visit-question workflow boundaries

The app's visit-question route enters `runVisitQuestionWorkflow`, which invokes
the shared `runMultiAgentWorkflow`. Model calls use the LangChain chat-model
adapter from `createProductionChatModel` and `invokeProductionRequest`. The
adapter converts the provider-neutral messages and tool calls at the native
provider boundary; the graph remains responsible for consent, budgets, allowed
evidence, citation validation, and result policy. Keep these boundaries:

1. Put only the intended visit evidence in the request and retain its existing
   source identifiers. Do not treat model-generated text as a source record.
2. Validate the normalized success result against the requested output schema.
   For each returned source identifier, verify that it belongs to the supplied
   evidence before presenting the question.
3. Require a patient-directed question grounded in the supplied visit evidence.
   The question may help the patient ask their clinician what to discuss or
   check; it must not turn into a diagnosis or a medication-change instruction.
4. Preserve normalized provider failures, including unavailable and unsupported
   states. Do not retry by silently selecting a different provider or payment
   path.
5. Treat a normalized tool call as a request. Only the application graph may
   execute an explicitly allowed local function, and its result must return
   with the same tool-call ID. A provider does not perform a tool's side effect.

These are workflow and product requirements, not guarantees made by a language
model adapter. The package graph test verifies direct LangGraph composition
with the standard chat-model interface; app task and citation tests establish
their own validation behavior.

## What each verification surface proves

The shared Jest suite runs against the fake provider and the Apple and ChatGPT
TypeScript adapters with deterministic native-boundary fixtures. It checks
capabilities, normalized completion, streaming, structured output and tools,
unsupported input/capabilities, mapped availability or authorization failures,
and stream-consumer cancellation. It proves adapter conformance to those
fixtures; it does not prove that Apple or ChatGPT generated a result.

The `provider-data` integration profile invokes the Apple bridge with deterministic model-call responses compiled only into test Simulator products. It verifies availability mapping, structured generation, source identifiers, streaming, cancellation and workflow behavior, and reports `modelExecution=mock` and `actualModel=not-run`. Production keeps the real SDK. The separately recorded real-model run in [apple-intelligence.md](apple-intelligence.md) does not establish current CI inference or underlying inference termination.

`ProviderIntegrationTests` exercises the ChatGPT provider and local-tool paths with a separate synthetic Keychain account and intercepted HTTP routes. It covers model discovery, a completed stream, a plan usage error, consumer cancellation, local tool-call normalization and a local tool-result round trip. Its `realAccount=unverified` report does not prove real OAuth account access or remote inference. Keep any live-account result tied to its own device, environment, request and revision.

Use the `provider-data` profile and exact integration selection described in [development.md](development.md). The provider behavior is documented in [chatgpt-streaming-inference.md](chatgpt-streaming-inference.md) and [openai-tool-calling.md](openai-tool-calling.md).
