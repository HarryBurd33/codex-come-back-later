# Codex Marker

Codex Marker adds two features to the macOS desktop app. Right-click a chat and choose **Come back later** to leave an amber bookmark in the sidebar. It stays when you open, switch, rename or restart the chat. Choose **Remove Come back later** to remove it, or send a prompt. The bookmark clears once Codex accepts the prompt, including a queued follow-up.

A compact **request progress bar** appears above the active chat's text box when execution starts. You can keep typing, queue another prompt or stop the request. The bar follows the running turn, shows **Waiting for approval** or **Waiting for you** when needed, and briefly shows **100% · Complete** on success. Cancellation and failure clear it. The idle composer has no bar.

## Reading the bar

The fill matches the displayed percentage. **Estimated** means a share of expected active time derived from comparable successful work in this chat. The estimate can change when tools or plan state change. A time range can appear by itself, including when the host starts streaming the final answer. **Estimating…** means there is too little evidence for either value. An expired range disappears. The pinned hosts do not expose an authoritative whole-request percentage or ETA.

Estimation runs locally. The bookmark uses a private IndexedDB store. Whole-turn duration samples live in renderer memory. Final-answer timing can also use metadata already loaded for this chat. The indicator makes no model calls and stores no conversation content. [Estimation and verification details](docs/VERIFICATION.md)

## Check versions after an update

Run `python3 -B check_versions.py` in this checkout. It reads version metadata from the default Mac applications and prints a short local report. Give `--app "/path/to/ChatGPT.app"` and `--marker "/path/to/Codex Marker.app"` if the folders differ. Use `--original-only` before a first install.

| Exit status | What to do |
| --- | --- |
| 0 | The selected version fields match the build list. Continue with `inspect` below to verify the actual original package. |
| 1 | At least one version is unlisted, conflicts with the expected version or differs between the two apps. Keep the existing files and recovery checkout intact. A newer original requires an independently reviewed port. |
| 2 | Check the selected paths, application identities and the checkout. Required metadata was missing or could not be interpreted. |

Two unlisted versions can be identical. A true `same_version` alone does not establish support. This check reads no conversations and leaves app files, bookmarks and installation records untouched. Only normal package inspection and native acceptance can verify a candidate.

## Compatible packages

| Official macOS package | Evidence |
| --- | --- |
| 26.1111.21308, build **27194** | Pinned source. Earlier bookmark release also tested in the native alongside app. |
| 26.1120.50957, build **30866** | A live request in the signed candidate showed **Estimated 12% · about 15–25 sec left** and finished about **16 seconds** after that estimate. The alongside upgrade preserved the closed bookmark store byte for byte. The installed app opened normally. |
| 26.1123.101703, build **33106** | Installed on macOS 27.2.1. The app opened normally, the amber bookmark appeared next to the chat title, and a live request went from **Estimating…** to **100% · Complete** before the bar cleared. |

The live timing check used comparable single-command requests. Multi-step timing remains pending. The builder checks the exact original package bytes. After an original-app update, the launcher requires a candidate prepared for that version. This unofficial project distributes the modification source. Each builder supplies their own installed app and Apple-issued signing identity.

You need Apple Silicon, macOS 14 or later, Python 3.11+, Node.js 22+, Xcode Command Line Tools and several GB of free disk space. Personal signing omits vendor-only Keychain, push and app-group entitlements. Sign-in or vendor integrations may differ. The previously tested development build opened normally and failed Gatekeeper's distribution assessment. If macOS blocks launch, use the original app.

## Windows

Use the [Windows compatibility check](windows/README.md) on your PC to identify the installed desktop build and check whether its sidebar and composer files match a reviewed version. The Windows installer and native UI checks are pending.

## Build and try the alongside app

Run these commands in this checkout. Supply the absolute path to the original app, which may be named `ChatGPT.app` on disk. The build takes several minutes and creates a verified original backup and a candidate under `build/candidates/my-build/`.

```sh
python3 scripts/marker.py inspect --app /Applications/ChatGPT.app
python3 scripts/marker.py identities
python3 scripts/marker.py prepare my-build --app /Applications/ChatGPT.app
python3 scripts/marker.py sign my-build --identity YOUR_40_CHARACTER_IDENTITY_SHA1
```

The default chat home is `~/.codex`. The default private UI profile, including bookmarks, is `~/Library/Application Support/local.codexmarker.app`. Choose another chat home with `prepare ... --codex-home /absolute/path`. A custom `--bundle-id` selects the corresponding UI profile.

**Upgrading an existing installation?** Use a separate checkout for the new build. Prepare it with the **same bundle ID and chat home** as the existing installation to retain its profile and bookmarks. Quit the old alongside app before opening the candidate. Keep the old checkout, candidate and install plan for recovery.

Open `build/candidates/my-build/Codex Marker.app` normally in Finder. Check that your chats appear, then complete these checks before recording acceptance.

If **This is open in another app** replaces the composer, start a new chat in Marker or close the chat in its owning window and choose **Retry**.

1. Mark a chat, open it and type a draft. Verify the bookmark stays. Check manual removal, restart retention, keyboard activation and both themes.
2. Mark a chat and send a multi-step request. Verify acceptance clears the bookmark and execution shows the bar above the editor. Keep typing, switch to a second chat, then return. Verify the draft, focus and progress belong to the expected chat.
3. Mark the running chat again. Let the response finish and verify the bookmark stays, **100% · Complete** appears briefly, and the idle bar clears. On another run, queue a follow-up. Its acceptance clears the bookmark while the current turn keeps its bar until the follow-up starts.
4. Observe several updates on a multi-step request. Record one displayed ETA range, its timestamp and the completion time. Report whether the actual remaining time fell in range. If only **Estimating…** appeared, record that and leave numeric ETA acceptance pending.

After those native checks pass, record the result, quit the candidate and install it. The acceptance command records your human attestation. Choose a fresh installation label for each plan.

```sh
python3 scripts/marker.py accept my-build --native-checks-passed
python3 scripts/marker.py plan my-install my-build --target "/Applications/Codex Marker.app"
python3 scripts/marker.py install my-install
```

The target must be absent. For an upgrade, **first run the old plan's disable command from its original checkout** to move the verified old installation out of the target. Use an existing user-owned Applications directory for the new target if needed. Open the installed icon and confirm the same chats and bookmarks appear.

## Disable or roll back

Quit the modified app. From the checkout that owns its installation plan, run the command below with that plan's label.

```sh
python3 scripts/marker.py disable my-install
```

The installer moves the verified app into the transaction's `removed.app` and retires that plan. You can open the official app immediately. The chat home and private UI profile are preserved. To reinstall an earlier **still-compatible** candidate, use its original checkout and a fresh plan after satisfying its acceptance requirements. The launcher checks the installed official version, so a 27194 candidate cannot run against an updated 30866 original. Preserve an interrupted plan, journal and staged bundle for recovery.

## Tests

```sh
npm test
npm run test:macos
python3 scripts/local_fixtures.py --app /Applications/ChatGPT.app
npm run test:integration:30866
```

Use `test:integration:27194` or `test:integration:33106` for those builds. With all three fixture sets available, `npm run test:integration` runs every group. Generated source fixtures and candidates stay in ignored `build/`. Check the test output for skipped source probes. [Verification scope](docs/VERIFICATION.md) · [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE) covers the project's original code. Codex and its application assets belong to their respective owners. This project is independent of OpenAI.
