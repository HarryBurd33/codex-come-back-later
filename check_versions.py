"""Compare macOS version metadata without changing the app, chat home or install plan."""
import argparse
import json
from pathlib import Path
import plistlib
import re
import sys
from xml.parsers.expat import ExpatError

# Use the builder's allowlist. Only read pinned metadata. Never prepare an app.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent / "scripts"))
import build_marker as builder


def metadata(path, *, marker=False):
    """Return only validated version fields suitable for a support report."""
    plist = path / "Contents" / "Info.plist"
    try:
        if not plist.is_file() or plist.is_symlink():
            raise ValueError
        with plist.open("rb") as source:
            raw = source.read(2_097_153)
        if len(raw) > 2_097_152:
            raise ValueError
        values = plistlib.loads(raw)
        if not isinstance(values, dict):
            raise ValueError
        package = values["CFBundleIdentifier"]
        version = values["CFBundleShortVersionString"]
        build = values["CFBundleVersion"]
        if not all(isinstance(x, str) for x in (package, build, version)):
            raise ValueError
        if not re.fullmatch(r"[1-9][0-9]{0,11}", build) or not re.fullmatch(
                r"[0-9]{1,10}(?:\.[0-9]{1,10}){1,3}", version):
            raise ValueError
        if marker:
            if (values.get("CFBundleName") != builder.DISPLAY
                    or values.get("CFBundleExecutable") != "MarkerLauncher"
                    or package.startswith("com.openai.")
                    or not re.fullmatch(r"[a-z][a-z0-9]*(?:\.[a-z0-9-]+){2,}", package)):
                raise ValueError
        elif package != "com.openai.codex":
            raise ValueError
    except (OSError, ValueError, KeyError, TypeError, OverflowError, plistlib.InvalidFileException,
            ExpatError, RecursionError, IndexError, AttributeError):
        return {"state": "unrecognized"}
    result = {"build": build, "version": version}
    if build not in builder.SUPPORTED_BUILDS:
        return dict(result, state="unlisted")
    try:
        pin = builder.pins(build)
        if (pin["build"], pin["bundle_id"]) != (build, "com.openai.codex"):
            raise ValueError
        listed = pin["version"] == version
    except (OSError, KeyError, TypeError, ValueError):
        return dict(result, state="invalid-reference")
    return dict(result, state="listed" if listed else "version-conflict")


def report(original, marker):
    host = metadata(original)
    candidate = metadata(marker, marker=True) if marker is not None else None
    states = {p["state"] for p in [host, candidate] if p}
    same = None
    if candidate and "build" in host and "build" in candidate:
        same = all(host[key] == candidate[key] for key in ("build", "version"))
    if states & {"unrecognized", "invalid-reference"}:
        status = 2
        action = "Check the selected app folders and checkout. Leave any existing installation in place."
    elif states != {"listed"} or same is False:
        status = 1
        action = ("Preserve the installed copy and its recovery checkout. "
                  "The versions do not support reusing this build. Check for a reviewed port.")
    else:
        status = 0
        action = ("Version metadata agrees with the build list. Run the original app inspection "
                  "before considering a new candidate.")
    return status, {
        "original": host,
        "marker": candidate,
        "same_version": same,
        "listed_builds": list(builder.SUPPORTED_BUILDS),
        "scope": "Version metadata only. Code signatures, app contents and live behavior are unverified.",
        "next": action,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=Path("/Applications/ChatGPT.app"))
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--marker", type=Path, default=Path("/Applications/Codex Marker.app"))
    group.add_argument("--original-only", action="store_true", help="For a first installation.")
    args = parser.parse_args()
    code, data = report(args.app, None if args.original_only else args.marker)
    print(json.dumps(data, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
