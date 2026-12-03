# Verification scope

The compatibility manifests pin the official Apple Silicon packages for **26.1111.21308 (27194)** and **26.1120.50957 (30866)**. The official 30866 signature was checked. The repository contains the integration code, pins and authored tests. Locally generated native factories and app bundles stay in ignored build directories.

Build **33106** (26.1123.101703) ships the interface in a separate `webview.asar`. Both official archives, their header digests, the renderer entry, the sidebar, the composer and the four submission handlers are pinned. The local build checks both staged archives and their integrity records. Source-based tests cover explicit and queued submission, other accounts and threads, and progress placement with the existing editor controls.

## Evidence behind the indicator

| Display | Evidence and limits |
| --- | --- |
| Running or waiting | The ready native transcript supplies a concrete turn ID and execution status. Turn-scoped requests and host waiting flags identify approval or reply waits. A queued placeholder leaves the executing turn in place. |
| Estimated percentage | Completed turns qualify when continuously observed in the same account, host and chat, with matching requested model, effort, service tier and an observed sequence of work types and plan states. The percentage estimates the share of typical active time elapsed. Native success supplies the final 100%. |
| ETA during work | At least eight comparable successful samples are required. The estimator uses up to 20 recent samples and suppresses the estimate if the longest duration exceeds three times the shortest. It subtracts the current active time from the observed duration range. |
| ETA during the final answer | An explicitly identified final-answer message can use earlier final-answer-start to turn-completion intervals from the same chat and requested configuration. Historical turn-end and item-end timestamps must agree within the allowed rounding window. If the whole current turn was continuously observed, its active time and estimated remaining time can also support a whole-turn percentage. |
| Unknown, suspended or expired | Insufficient history, missing timestamps and ambiguous scope can leave either value unknown. A wait suspends the ETA. A past upper bound expires. Some ordinary requests will show **Estimating…** throughout. |

Neither host exposes an authoritative whole-request percentage, a declared total of equal work units or an ETA in the traced frontend path. Per-tool progress describes one operation. Plan status helps classify comparable requests and does not directly set the fill. The separate equal-unit estimator has controlled-fixture coverage.

Whole-turn samples use renderer memory. Final-answer comparisons inspect existing timing and type metadata. Inferred settings on restored history are excluded from comparisons. No new model calls, extra history fetches or storage of prompts, responses, tool arguments or plan text are needed.

## Controlled and source-based checks

- **Controlled clock and estimator.** Four equal work units with two complete gave **Estimated 50%**. Tests also exercise unequal or expanded scope, percentage-only and ETA-only evidence, expired estimates, waits, cancellation and confirmed success.
- **Browser fixture.** The displayed 50% bar measured **0.50 of the track width** above the editor. Typing retained the draft and focus. The reduced-motion setting suppressed the indeterminate animation.
- **Timed fixture.** The estimator predicted **6–10 seconds**, displayed as **about 5–10 sec left**. The fixture completed **14 seconds** later, four seconds beyond the upper bound. The bar returned to **Estimating…** when the range expired.
- **Native-source probes.** Locally generated factories and composer wrappers exercise the pinned row/menu, accepted and queued submission paths and progress-selector bindings with inert services. Tests cover changing scope, unavailable transcripts, late events and alternative submission paths. Review the output for source probes skipped because a matching package is unavailable.
- **Packaging and recovery.** macOS tests exercise archive integrity, enabled native validation, version/profile guards, acceptance drift, create-only installation and recoverable removal. Launcher fixtures execute an inert test engine.

Run the portable and macOS suites from the checkout root.

```sh
npm test
npm run test:macos
```

For each locally available pinned official app, generate its fixtures once, then run the corresponding source integration script. The generator preserves existing fixture directories.

```sh
python3 scripts/local_fixtures.py --app /Applications/ChatGPT.app
npm run test:integration:30866
```

Use `npm run test:integration:27194` with 27194 fixtures. The combined `npm run test:integration` expects both sets. Source probes run against packaged code with inert dependencies.

## Native observations

**Build 33106 opened from Applications on macOS 27.2.1 (Apple Silicon).** The signed candidate passed the 38-object check. As with build 30866, Gatekeeper rejected it for distribution; normal local launch succeeded. Seven files in the closed bookmark store and its isolation receipt matched across the installation. On a chat in the usual sidebar, the menu changed from **Come back later** to **Remove Come back later** and back when toggled. A new local chat had an editable composer. During a live test, that chat displayed the **Request progress** indicator with the value **Estimating…** beside the native Stop control. It reached **100% · Complete** and cleared when the composer returned to idle. The amber bookmark was also visible beside the test chat title in the sidebar. The temporary mark was removed after verification.

The earlier **27194 bookmark release** passed human checks for normal launch and sign-in, the native menu and amber bookmark, retaining markers while opening, drafting, switching and finishing an answer, manual removal, clearing on an accepted direct or queued prompt, rename/move/restart, independent chats, unread status, keyboard access and both themes. The installed alongside app also passed recoverable removal and fresh-plan reinstallation. Alternative composer paths, account transitions and failed submissions have offline coverage with incomplete native observations.

**Build 30866 opened normally on the build Mac.** The candidate passed the 38-object signature check. All eight packaged runtime files matched the reviewed source. The native window showed existing chats, a saved amber bookmark and an idle composer. Gatekeeper's distribution assessment rejected the locally signed app.

**The indicator appeared above the native composer in build 30866.** In a new local chat the user saw **Estimating…** while Codex worked and saw the bar clear when the response finished.

**The signed build 30866 candidate displayed a numeric estimate during a live request.** Eight successful requests in one editable local chat each ran one 15-second local command. During the ninth request the bar showed **Estimated 12% · about 15–25 sec left** 2.98 seconds after observation began. It later showed **Estimated 33% · about 10–20 sec left**, then **100% · Complete** at 19.27 seconds. Observation placed the remaining time from the first estimate at **15.85–16.29 seconds**, within the displayed range.

**The alongside upgrade installed signed build 30866.** All seven files in the closed bookmark store matched byte for byte before and after installation. The installed app opened normally to a usable new-chat window, and the original profile receipt still matched after launch. Visual readback of individual sidebar bookmarks remains pending.

Remaining live checks include timing a multi-step request, editing a draft and switching away and back during execution, and observing wait and resume. A forwarded chat whose manager and conversation host differ can suppress the indicator. [Candidate checks and installation](../README.md#build-and-try-the-alongside-app)

## Signing and recovery

The earlier signed bookmark candidate passed native signature and entitlement/payload checks. The package's active native ASAR integrity digest and enabled flag were retained during patching. Gatekeeper distribution assessment rejected the development build, while Finder launches succeeded without security changes. Each new candidate requires its own signing and native acceptance.

An installation plan binds its checkout and candidate. Removal verifies the installed copy and moves it into the transaction's recovery directory. A narrowly recognized system-added root MACL is compared in memory. Preserve the full bundle and journal when a transaction stops with an uncertain result.
