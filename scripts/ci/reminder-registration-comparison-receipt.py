"""Normalize retained diagnostic artifacts without launching or modifying the signed test app."""

import argparse
import hashlib
import json
import plistlib
import re
from pathlib import Path


SELECTOR = (
    "OrotIntegrationTests/DailyReminderSystemCenterTests/"
    "testDailyCalendarTriggerRegistrationComparedWithOneShot"
)
APP_ID = "com.orot.mobile"
OUTCOME = r"(pending|accepted-without-pending|UNErrorDomain/-?[0-9]+|other-error)"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(path.read_text())


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def signed_bundle_digest(app):
    # Include signed resources, embedded test code and symlink targets, independent of the install path.
    entries = {}
    for path in app.rglob("*"):
        relative = path.relative_to(app).as_posix()
        if path.is_symlink():
            entries[relative] = ["link", str(path.readlink())]
        elif path.is_file():
            entries[relative] = ["file", digest(path)]
    return hashlib.sha256(json.dumps(entries, sort_keys=True).encode()).hexdigest()


def product_identity(products):
    runfile, = products.glob("*.xctestrun")
    run = plistlib.loads(runfile.read_bytes())
    host = run["OrotIntegrationTests"]
    host_path = host["TestHostPath"]
    require(host_path == "__TESTROOT__/Release-iphonesimulator/Orot.app", "Unexpected test host path")
    app = products / host_path.removeprefix("__TESTROOT__/")
    info = plistlib.loads((app / "Info.plist").read_bytes())
    require(host["TestHostBundleIdentifier"] == info["CFBundleIdentifier"] == APP_ID,
            "The selected XCTest and actual app bundle IDs must match")
    return {
        "appBundleId": APP_ID,
        "appBundleSha256": signed_bundle_digest(app),
        "xctestrunSha256": digest(runfile),
    }


def comparison_receipt(identity, artifacts):
    owner = read_json(artifacts / "owner.json")
    udid = owner["udid"]
    records = [
        json.loads(row)
        for row in (artifacts / "owner.json.preparation.jsonl").read_text().splitlines()
    ]
    inventory, = [row for row in records if row["event"] == "pre-boot-inventory"]
    runtime = inventory["runtime"]
    device = inventory["device"]
    require(runtime["identifier"] == owner["runtime"] and runtime["isAvailable"]
            and runtime["buildversion"] and device["udid"] == udid
            and device["deviceTypeIdentifier"] == owner["device"],
            "The actual runtime and device must agree with their owner")
    require((artifacts / "authorization.status").read_text().strip() == "allowed-via-system-prompt",
            "The actual system prompt was not recorded as allowed")
    attachments = artifacts / "attachments"
    case, = [case for case in read_json(attachments / "manifest.json")
             if case["testIdentifierURL"].endswith("/" + SELECTOR)]
    attachment, = [item for item in case["attachments"]
                   if item["suggestedHumanReadableName"].startswith("daily-reminder-trigger-comparison_")]
    filename = attachment["exportedFileName"]
    require(attachment["deviceId"] == udid and Path(filename).name == filename,
            "Comparison attachment must belong to the owned device")
    # The XCTest emits this attachment only after its .authorized and equal-future-date guards.
    text = (attachments / filename).read_text().strip()
    outcome = re.fullmatch(rf"repeating={OUTCOME}; one-shot={OUTCOME}", text)
    require(outcome is not None, "Expected both normalized registration results")
    cleaned = read_json(artifacts / "owner.json.cleanup.json")
    require(cleaned["udid"] == udid and cleaned["absent"] is True, "Owned Simulator deletion is unverified")
    return {
        "selector": SELECTOR,
        **identity,
        "authorization": "authorized",
        "triggerPreflight": "same-future-occurrence",
        "runtime": {"identifier": runtime["identifier"], "build": runtime["buildversion"]},
        "device": owner["device"],
        "repeating": outcome.group(1),
        "oneShot": outcome.group(2),
        "ownedSimulatorDeleted": True,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("products", type=Path)
    parser.add_argument("artifacts", type=Path, nargs="?")
    parser.add_argument("--baseline", type=Path, help="Require the exact signed product from this receipt")
    parser.add_argument("--preflight", action="store_true", help="Verify product identity before running")
    parser.add_argument("--expected-runtime-build", help="Require the owned Simulator's observed build")
    args = parser.parse_args()
    try:
        require((args.preflight and args.baseline and args.artifacts is None)
                or (not args.preflight and args.artifacts is not None),
                "Use preflight with a baseline or provide the completed run artifacts")
        require(not (args.preflight and args.expected_runtime_build),
                "Runtime build verification requires completed run artifacts")
        identity = product_identity(args.products)
        if args.baseline:
            baseline = read_json(args.baseline)
            require(baseline["selector"] == SELECTOR
                    and all(baseline.get(key) == value for key, value in identity.items()),
                    "Baseline and candidate must use the same signed app and xctestrun")
        result = identity if args.preflight else comparison_receipt(identity, args.artifacts)
        if args.expected_runtime_build:
            require(result["runtime"]["build"] == args.expected_runtime_build,
                    "Observed Simulator runtime build does not match the comparison plan")
        print(json.dumps(result, indent=2))
    except (KeyError, ValueError, OSError) as error:
        parser.exit(1, f"Comparison evidence rejected: {error}\n")
