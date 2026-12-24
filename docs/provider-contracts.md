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
| Generating a recording title on the device                                             | Apple on-device                                      |
| Local Daily document                                                                   | Apple on-device, exact app instance for the document |

The Daily row covers the imported-document owner only. The ordinary health and
personal-record reads in Daily come from the report's own prepared snapshot, and
every selected tool-calling model is offered them, as in a conversation. A remote
model still needs a live transfer consent for each request.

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
id references. Each file's dependencies must exactly match
`featureVendorPolicy.ts`. New imports, extra ID comparisons and stale entries
fail the check. A separate assertion requires `featureVendorPending.ts` to be
empty. Adding an entry there cannot exempt a dependency from the scan.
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

## Feature and transport coverage

[The migration](https://github.com/eunsoogi/orot/issues/3669) started with 43
non-policy dependencies. Conversation and photos removed 9, Daily and shared
analysis removed 12, Calendar removed 6, and the encounter and recording
adapters plus the Voice option removed 7. The final selection change moves the
remaining 9 and the account listener introduced by #3965. The resulting
inventory contains zero pending files and the eight policy files above.

The table identifies the app entry that exercises each boundary. The tests use
synthetic inputs and the installed runtime. For model workflows the observer
wraps the actual compiled graph, its bound nodes and the LangChain chat model,
then calls the original implementations. Dedicated document and audio ports
retain their own authorization and lifecycle.

| Entry                                       | Runtime and adapter boundary                                                                                                                                                                                                                                                                                                                     | Synthetic evidence                                                                                                                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation text and reviewed OCR          | `ragConversation/service.ts` and `conversationWorkflowContinuation.ts` run the multi-agent graph with the selected chat model.                                                                                                                                                                                                                   | `conversationProviderRoute.sqlite.test.ts` and `conversationPhotoWorkflow.test.ts` check dispatch, citations and retained output.                                                                                          |
| Conversation photo attachments              | `sendConversationPhotoImage.ts` uses the image graph and the selected image port. The caption and approved bytes travel together. A port with `toolTurns` gets the typed turn's tools from `conversationMediaToolTurn.ts`.                                                                                                                       | `conversationPhotoRoute.sqlite.test.ts` and `sendConversationPhotoApprovalOwnership.test.ts` cover consent, cancellation, ownership changes and persistence. `conversationMediaToolSends.test.ts` covers a tool turn.      |
| Selected files                              | `dispatchConversationFileSend.ts` checks the live model and its Settings consent, and `runConversationFileTurn.ts` sends the question through the shared Conversation sender for every model. The file is one evidence item. `providers/directFilePort.ts` decides whether the request carries the original or the text extracted on the device. | `selectedFileModelParity.test.ts` sends the same files to an on-device model, a cloud model that takes documents and one that does not. `selectedFileConsentTurns.test.ts` checks consent before, during and after a turn. |
| Manual and opted-in automatic meal analysis | `diet/mealMenuRecognitionSend.ts` shares `runImageAnalysisWorkflow` and `ImageInputChatModel` with the bound meal route.                                                                                                                                                                                                                         | `providerImageCapability.sqlite.test.ts` and `mealPhotoAdapterSubmission.sqlite.test.ts` check the new adapter, unsupported and unbound choices, meal consent and storage.                                                 |
| Visit Questions                             | `agent/visitQuestions/workflow.ts` uses the selected graph responder and evidence tools. The adapter controls wire guidance. The app requests one local read per turn; the Anthropic adapter also sends `disable_parallel_tool_use`. Every model gets the same bounded corrections, denial tokens and failure messages.                          | `workflow.test.ts` observes two calls, renewed consent and restored citations. `workflowNativeTokenCount.test.ts` checks admission before dispatch.                                                                        |
| Daily Summary                               | `dailyReportTaskRun.ts` runs the shared evidence graph. The selected chat model owns the wire and the local document requires the exact app instance.                                                                                                                                                                                            | `dailyReportWorkflow.sqlite.test.ts` and `dailyReportHandoff.sqlite.test.ts` count reads, calls and saves.                                                                                                                 |
| Disease Possibility                         | Conversation and At a Glance both run the report as a `ragConversation/service.ts` turn on the multi-agent graph. `structuredPossibilityReport.ts` selects the report shape. A summary saved by an earlier version opens read-only.                                                                                                              | `possibilityTransportJourney.integration.test.ts` checks the calls, `generatedPossibilityParent.test.ts` checks the saved lineage and `earlierSavedSummary.sqlite.test.ts` checks that earlier results still open.         |
| Calendar classification and Decisions       | `medicalAppointments/classificationWorkflow.ts` uses the graph responder. `providers/calendarDecisions` resolves the saved pair and maps the structured request to the OpenAI API transport.                                                                                                                                                     | `calendarClassificationProviderPort.test.ts` and `calendarDecisionsAdapter.test.ts` cover a test provider, the existing adapter and renewal before dispatch.                                                               |
| Recording, titles, recap and section memory | `selectedRecordingProvider.ts` requests a native fence. `recapCompletion.ts` uses `transcriptRecapPort`. Titles and section memory retain their separate write policies.                                                                                                                                                                         | `nativeHandoffFence.test.ts`, `recordingTitleGeneration.sqlite.test.ts`, `recapProviderRoute.test.ts` and `SemanticHealthSummarySection.sqlite.test.tsx` check handoff, stale owners and saves.                            |
| Encounter review                            | `longEncounterReview.ts` resolves the local receipt, the protected Plan page wire or a selected PCC or API-key model per page through `providers/encounterPages`.                                                                                                                                                                                | `encounterPageRoutes.test.ts`, `chatGPTPlanPageDispatch.test.ts` and `longEncounterReview.sqlite.test.ts` cover route selection and transcript validation.                                                                 |
| Voice                                       | Local speech uses selected Conversation. `ConversationVoiceEntry.tsx` passes one bound Live transport to `LiveConversationVoiceEntry.tsx`.                                                                                                                                                                                                       | `boundLiveVoiceTransport.test.tsx` verifies one synthetic open and no open for missing binding, unavailable transport, denied consent or a changed selection.                                                              |

### Selection and account ownership

`providers/selection/resolveSelectedAiProvider.ts` restores the saved pair.
The ChatGPT plan resolves its own account and model catalog. Claude and Gemini
use their separate descriptors, model restrictions and API-key owners.
Calendar Decisions and Live use distinct OpenAI API ports. Neither can borrow
the Plan account. Apple on-device and Private Cloud Compute (PCC) have separate
identities and availability checks. An unavailable choice stays unavailable.
The settings rows share a read-only account snapshot. Fixed names, persisted
titles and display-only PCC options convey no authority.

`warmAccountSelection.ts` checks a current account before Conversation reuses
its existing session lease. `subscribeSelectionOwnerChanges.ts` observes
selection, account and key changes without reading credentials. Health Patterns
adds its own consent, voice-key and data-clear notifications. A normal app
return reuses a settled answer once protection is confirmed. Losing an owner
retires the answer immediately, including while a return check is pending.
Acquisition failure and teardown release the listeners. The ownership tests
also cover a replacement with the same public model ID.

Every selectable model can propose a template and its opening in one request.
`captureNativeConversationSelectionWitness` proves the saved choice, and an
API-key model also needs the key that resolved it (`selectedApiKeyCurrent`).
Replacing or removing that key ends the proof, so the turn shows no opening
and the next send resolves a new one. The opening shows only after its review,
and a review that takes longer than four seconds ends without it.
`conversationEntryScope` is the scope that the template request, the opening and
the review declare to the consent check. A saved permission names source kinds,
so a request that names none is refused for every remote model.
`ComposerOpeningAllProviders.test.tsx` and `ComposerOpeningKeyChange.test.tsx`
cover each adapter through the app's own selection, session options and saved
permission. `ComposerOpeningPermission.test.tsx` covers a missing permission.

`providers/recording/nativeHandoffFence.ts` retains the native adapter class
check for both Apple IDs. An independently constructed
`AppleFoundationModelsProvider` or its on-device subclass can supply the fence.
A plain object with a copied ID cannot. The local Daily document has a separate,
stricter instance binding.

`providers/selection/liveVoiceTransport.ts` pairs the existing audio factory
with its saved-credential reader. A missing binding returns `unsupported-model`
before native startup. A bound factory can still be unavailable. The Live
registration, permission versions, tool policy and session lifecycle remain in
their existing owners. The scanner rejects direct feature imports of the
factory or call-credential reader. No other provider gains Live access.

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

### Selected files

A PDF or UTF-8 TXT question takes the same path for every model: the shared
Conversation workflow, one attached-file read tool and one evidence item. The
answer shows the file as its source only when the model returns that evidence ID
and the app validates it. Only the capability that the adapter declares changes
what is sent. Where the model runs is not consulted.

| Adapter                                                                                  | What each request carries                                                                        | Limit                      |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------- |
| Declares documents (`DirectFilePort`): Claude and Gemini API-key models that take images | The original, inline and once per request. The evidence item only names it.                      | 10 MiB                     |
| Every other model, on the device or in the cloud                                         | The text extracted on the device, as the evidence content. The original never leaves the device. | 8 pages and 64 KiB of text |

- `DirectFilePort.withDocument` returns a provider bound to one document for one
  question. The original is never part of a message, checkpoint or stored row,
  so a later question cannot repeat it. A request with a document sets no vendor
  cache marker, and there is no vendor upload or file reference.
- The vendor APIs are stateless, so each request that answers the question
  repeats the original. The number of requests is limited by the workflow's
  round limit.
- Opening the source shows the text extracted on the device for every model. For
  an original, that text is used for display only and is not sent. If no text can
  be extracted, the original is still sent and the source says that its text
  cannot be shown.
- Settings consent is given once per recipient and model. It has one policy for
  the original and one for the extracted text, and neither covers the other or a
  photo. The previous policy described a single transfer. It stays readable in a
  stored grant but covers no request, so Settings asks again.
- The consent is checked before the file is read and again before every request.
  Withdrawing it stops the next request of a running turn. A model on the device
  needs no transfer consent.
- An answered turn is saved like a typed one, whichever model answers it. The
  saved turn holds the question as shown, the answer, the model that answered,
  the file's name and kind, and whether the answer cited the file. The original,
  its extracted text, its content hash and its receipt are never stored, and the
  name is never sent to a model.
- A question that fails, is stopped or is refused leaves no request, answer or
  retry entry. Its request row is written together with the answer.
- A later question sends the saved question and answer as history through the
  same consent check as any other saved turn. It never sends the file again.
- While the person stays in the conversation, the source opens on the extracted
  text, also when the saved rows are read again after a deletion, a failed
  deletion or Undo. `conversationLoadedFiles.ts` holds that link in memory only.
- After the person leaves the conversation and it is loaded again, or the app
  starts again, the file stays listed as the source under its name, and opening
  it says that its text cannot be shown.
- `savedFileConversation.sqlite.test.ts` and `savedFileHistory.sqlite.test.ts` check
  what is saved, reopened, sent as history and deleted with each kind of model.
  `savedFileScreen.sqlite.test.tsx` checks the source on the mounted screen.

### Tools in photo turns

A photo turn asks for the same tools as a typed turn with the same
model and consent. `conversationMediaToolTurn.ts` builds them with
`createConversationToolBundle` and runs the calls. The photo port
must offer `toolTurns` (`MediaToolTurnPort` in `@orot/model-runtime`). Its
`start` sends the original once. Its `continue` takes only tool results, so
the original cannot be sent again during the tool calls.

- Each tool result is checked with the typed turn's consent port for the
  same recipient and record kind before it is sent. Without that consent the
  tool returns `declined`.
- Only offered read tools run. A save named by text in the photo is
  declined. Model arguments cannot set the read scope.
- Cancelling, revoking the Settings grant or changing the model ends the turn
  without an answer. Sources from tool results are shown as in a typed turn.
- For new photo replies with verified tool citations, only the verified source
  references are stored bound to the reply in protected
  `conversation_direct_photo_replies.tool_sources`. No raw text, excerpts, extra
  image copies or automatic re-requests are stored. On restart the same
  citations display and revalidate on open; deleted or changed sources do not
  open, and previously stored photo replies are not retroactively populated.

A port without `toolTurns` counts as unable to call tools for that port only.
Its request stays the plain request, and the turn is not sent to another
model or provider. Zero shipped remote photo ports have `toolTurns`.
Each sends the original inline, and the vendor API keeps no turn that can be
continued without it. Continuing after a tool call would need the original
again, which the one-transfer photo grant does not cover. There is no resending,
vendor upload, separate cache or server-side storage.

| Port                   | Wire                                          | Why it has no tool turns                                                                                                                                                                  |
| ---------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude photo (API key) | Anthropic Messages, inline image blocks       | The API is stateless. A `tool_result` request repeats the earlier messages, including the original. A Files API reference would store the file with the vendor, outside the inline grant. |
| Gemini photo (API key) | Gemini `generateContent`, `inline_data` parts | The API is stateless. A `functionResponse` request repeats the earlier contents, including the original. The Files API and cached content would store it, outside the inline grant.       |
| ChatGPT plan photo     | OpenAI Responses with `store: false`          | Without a stored response there is no `previous_response_id` to continue from, so a continuation repeats the input with the photo.                                                        |

## Daily Summary, recap and section memory

The Daily service uses `runMultiAgentWorkflow` from `@orot/agent-runtime`,
the same execution graph as the other analysis features. The service selects
and prepares the admitted snapshot before entering the graph. The existing
reader re-proves the exact records, Calendar and supplements for each required
boundary. The runtime settles native calls against checked evidence and links
the final selected indexes to the app-owned original sources. The single
atomic publication runs under the live terminal authority after the existing
opening settles and the latest source reproof succeeds. There is no separate
Daily graph, checkpoint, second conversation history or provider search.

A failed preparation or analysis ends the graph. The selected provider must
still be available, match the selection and accept text. A mismatch confined
to a local document option leaves the original ordinary text operation intact
and excludes the supplemental tool. For remote operations the option must
match the selected provider and model too. No path substitutes a provider.
The existing Daily UI groups provider failures under `provider_unavailable`.
Closed diagnostics keep `unsupported_capability`, `provider_unavailable` and
`safety_refusal` separate. Cancellation and the context budget keep their own
outcomes.

| Feature entry                          | Adapter boundary                                                                                                                                                                                                                    | Controls retained by the feature                                                                                                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createDailyReportService`             | Selected text model through `invokeProductionRequest`, including a synthetic remote provider with no tools.                                                                                                                         | Snapshot, recipient, consent, deadline, output checks and atomic publication.                                                                                                                   |
| Local Daily document                   | `providers/dailyDocumentHandoff.ts` binds the original on-device instance before observers wrap it. `providers/apple/dailyHandoff.ts` attaches the one-use run and protection proof to the exact LangChain wire after availability. | Existing allowlist, selected option, foreground and database ownership, source reproof and cancellation. An ID copy cannot open the native owner.                                               |
| `createRecapCompletion`                | `providers/transcriptRecap.ts` binds the selected adapter. The original local instance uses a request-scoped, text-only transformation with opaque references. Other models retain their own selected request and consent.          | The existing `extractTranscriptRecap` calls the LangChain bridge. Visit association, current transcript, chunk validation and the downstream save owner stay in place.                          |
| `createConversationSummaryIntegration` | Health Record Summary creation was removed; saved summaries are read only. `rememberHealthSummarySection` sends its authorized tool request through `invokeProductionRequest`.                                                      | With every selected model, the section operation requires the Conversation consent for saved AI results, the current selection and source, one approved section and readback of the saved text. |

### Context and transport guidance

`LanguageModelCapabilities.contextWindowTokens` remains the sole adapter
capacity declaration from #3804. `analysisContextWindow` and
`fitsAnalysisContext` use the smaller valid adapter and selected limits,
bounded by the existing 8,192-token analysis budget. They preserve the reply
reserve, full continuation cost, the legacy device window and SDK admission
only for a verified local selection. A missing capacity alone never selects
a compact prompt. Visit Questions, Health Summary and Disease Possibility
use the existing budget or the bounded prompt for that selection. A typed
`context_limit` surfaces the on-device recovery only for the active local
Disease Possibility request.

`nativeVisitToolGuidance` describes tagged period and query fields.
`canonicalHealthPrompt` describes serialization of evidence with an issued
health witness. These settings grant no tools or access. The provider layer
keeps the existing platform diagnostic filters. Opening diagnostics still
require the feature's opt-in and a current selection.

### Stored citations and fresh evidence

The saved report, its Visit Question citation and the original source viewer
use stored values without waiting for a Calendar permission result or reading
a native range. `saved-source` is explicit at the presentation boundary.
It retains the local report identity, revision, ownership, deletion and
lineage checks. Archived links recheck the selected protected row. Normal
artifact discovery, model use, capture and evidence revalidation do not
inherit this display mode. New synchronization still requires access.

### Synthetic comparison

`dailyReportWorkflow.sqlite.test.ts` and `dailyReportHandoff.sqlite.test.ts`
count actual feature snapshot reads, selected generation calls (native sends
for the local fixture) and candidate saves. The controls ran against the
stage 2 branch after integrating #3804. The final tests also observe installed
LangGraph nodes and `BaseChatModel.invoke`. Each case enters the graph once.
No fixture uses a real provider, native model or personal record.

| Case                                                                | Before (reads / sends / saves) | After (reads / sends / saves) |
| ------------------------------------------------------------------- | ------------------------------ | ----------------------------- |
| Remote approved                                                     | 3 / 1 / 1                      | 3 / 1 / 1                     |
| Consent declined, cancelled at consent, or over budget              | 1 / 0 / 0                      | 1 / 0 / 0                     |
| Malformed result or refusal                                         | 2 / 1 / 0                      | 2 / 1 / 0                     |
| Source changed during generation                                    | 3 / 1 / 0                      | 3 / 1 / 0                     |
| Injected ready selection with unavailable option                    | 3 / 1 / 1                      | 0 / 0 / 0                     |
| Injected ready selection without text                               | 2 / 1 / 0                      | 0 / 0 / 0                     |
| Local tool and continuation                                         | 7 / 2 / 1                      | 7 / 2 / 1                     |
| Owner changed, protection changed, or cancelled during availability | 2 / 0 / 0                      | 2 / 0 / 0                     |
| Native context refusal                                              | 3 / 1 / 0                      | 3 / 1 / 0                     |

A replaced selected model also stops before the first read. The local success
now traverses the chat model twice for its two existing offers.
`recapProviderRoute.test.ts` covers the original local and synthetic remote
models, reference mismatch, copied ID, denial, stale transcript, cancellation,
unavailable selection, unsupported input, wrong model and refusal.
`SemanticHealthSummarySection.sqlite.test.tsx` verifies the selected slot
and the persisted section through the real chat model. The saved Calendar
access tests hold both permission and native readers pending and assert zero
calls while opening stored sources. Fresh use and changed revisions have
separate negative checks.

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
