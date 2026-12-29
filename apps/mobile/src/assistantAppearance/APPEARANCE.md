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
active and unlocked still shows the recovery screen with Retry. A stored value
that is not text, or text that is not a valid saved appearance (for example
malformed JSON or an unknown avatar ID), counts as not configured and opens
setup, while the stored row stays unchanged until the user saves a choice. A
load never writes: without the settings table it reports not configured, and
only a save creates the table. Nothing is reset, rewritten or replaced with a
default by a load.

When the encrypted records themselves cannot be opened because of their files
or key (the database file is missing while its key survived, the key is
missing, or only SQLite sidecars remain), startup shows a stored-records
screen instead of the settings error. When the key is missing, the screen says
that an iCloud device backup does not carry the key to another iPhone, how to
move the records with an encrypted computer backup of the old iPhone, and that
only a backup made on this iPhone may be restored from iCloud; it warns not to
delete the old iPhone, Orot or the backups. For missing files, restoring the
iCloud device backup comes first: the screen explains the state, how to check the last successful backup
in Settings, that a restore erases the iPhone and returns it to the backup
(with Apple's guide), and warns not to delete Orot or the iCloud backup before
restoring. It offers Check again. Only for a missing file, and only below that
guidance, may the person start fresh after one explicit confirmation: the
device-only initialization marker returns to `pending` and the existing
first-run path creates an empty database with the key that is already stored.
The key is never replaced or removed, so a later restore still opens the
backed-up records; the file state is checked again first, so a database or
sidecar that reappeared is never replaced.

Both recovery screens show one selectable line, `오류 코드:
<stage>/<step>/<code>/<sqlite>/<kind>/<ref>`, of fixed labels: the load
stage, the encrypted storage open step (`native-open`, `generic-key`,
`migration`, `local-setup`, `publication`), the failure code, the SQLite
result, the thrown value's class (or `string` for a native refusal) and an
FNV-1a 32-bit digest of the message. No message, path, row value or
identifier is shown. With the opt-in storage diagnostics setting, the same
line is logged as `detail=`.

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
