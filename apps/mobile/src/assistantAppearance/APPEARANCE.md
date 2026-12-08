# Assistant appearance

The assistant has one local appearance for all conversations. The Korean default
display name is “비서”; a name is optional, and whitespace alone clears it.
Custom names are trimmed when saved, may contain at most 24 grapheme clusters,
and cannot contain control characters or line separators. They are displayed as
literal text and are not sent with model requests.

The choices use bundled project mockup artwork and require no download or photo access.
The neutral choice must be explicitly saved; a missing or unknown ID is not a
selection. The encrypted local database stores avatar and name in a single row
and commits them in one transaction. A read failure stays distinct from a missing
row. The existing reminder inbox retains deferred navigation until setup allows
entry; other entry and native accessibility behavior require their own checks.

A read that starts or fails while the app is in the background, or while iOS
withholds protected data (a launch on a locked device, or a lock during
startup), is not reported as a settings failure. The loading screen stays, and
one new read starts when the app is active and iOS does not report protected
data as unavailable. When the protected-data state cannot be read, the
foreground alone decides, as on a device without that signal, so an unknown
state never holds the loading screen. A Keychain or native protection refusal
seen only in the error may resume once in a row. A failure while the app was
active and unlocked, or a stored value that is not text, still shows the
recovery screen with Retry. A stored text value that is not a valid saved
appearance (for example malformed JSON or an unknown avatar ID) keeps the
existing contract: it counts as not configured and opens setup, while the
stored row stays unchanged until the user saves a choice. Nothing is reset,
rewritten or replaced with a default by a load. With the opt-in storage
diagnostics setting, a failure logs only fixed step and code labels.

## Visual asset provenance

The owner requested the approved project mockup's appearance. The original public
AI-generated proposals are bundled unchanged as raster atlases, rather than
redrawing or generating new characters. `AvatarArtwork` displays only the circular
avatar regions. Mockup text, names, status, and controls never become runtime UI.

- `assets/onboarding-reference.png`: [approved onboarding proposal](https://github.com/user-attachments/assets/05374d69-ab6d-47a6-bd80-18c32a7bf512), 890 by 1768 pixels, from #765.
- `assets/voice-reference.png`: [approved saved-identity voice proposal](https://github.com/user-attachments/assets/794a6ba3-f13b-4f83-a5f5-7df5dbcb789d), 1040 by 1512 pixels, from #741.

These are existing project design assets described as AI-generated in their
source issues, not a newly acquired third-party character pack. This record does
not assign a third-party license or claim exclusivity over AI-generated output.
The original private device screenshots are not included.

Saved IDs remain `neutral`, `sun`, `leaf`, and `star`. Neutral uses the plain blue
face, sun uses the sun, leaf uses the sprout, and star uses the voice proposal's
star. The illustrative cloud is deliberately not substituted for an existing
star selection. Existing names and IDs are never migrated or reset.

Source avatar diameters are 347, 150, 148, and 180 pixels respectively. Rendering
scales those original pixels; it does not claim additional detail or generated
high-resolution artwork. The native visual comparison must check the enlarged
preview as well as the small choices.
