# Prepare renderer changes on Windows

The Codex Marker Windows source kit includes the compatibility collector and the bookmark and progress-bar source. Use it to prepare and inspect renderer changes when the installed Windows archive matches a reviewed renderer. This step reads the installed app and writes a separate folder containing a manifest and transformed files. Launching a native Windows Marker build remains a later step.

1. Extract the complete source kit. Open Windows PowerShell in the extracted folder containing `windows`.
2. Run the collector and review the report. You can reuse a report for the same installation. [Collector instructions](README.md)
3. With Python 3.11+ and Node.js 22+ on PATH, run the preparation command below. It rechecks the registered package identity and passes the reported archive digest to the builder. A new or unknown build requires a fresh report and may need a version-specific port.

```powershell
.\windows\Prepare-MarkerRenderer.ps1 -ReportPath .\codex-marker-windows.json
```

For a standalone install, supply the same `-ExecutablePath` used during collection. To repeat a run, choose a new output directory with `-OutputPath`.

For an exact 30866 or 33106 renderer match, inspect `marker-renderer-overlay\manifest.json`. The adjacent `overlay` folder contains locally transformed vendor files. Keep it on the PC. The compatibility report and manifest contain fingerprints suitable for review. A cross-platform renderer match establishes the source transformation only.

## Native Windows acceptance

A releasable in-app integration still needs a supported row/menu and composer extension point or a source build authorized for customization. A separate Windows package would need its own product identity, a normally trusted signing path, working authentication, isolated state and the host's archive integrity checks. The Store package’s publisher identity belongs to its publisher. The current public extension catalog exposes dedicated sidebar apps, panels and composer mentions. It does not document bindings for these per-chat rows or the area above the native editor. [Plugin extension reference](https://developers.openai.com/plugins/build/extensions) · [MSIX signing](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview) · [Electron archive integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity)

On an authorized candidate, use two test chats. Add and remove an amber bookmark via the native row menu. Verify that opening, typing, switching, renaming and restarting preserve the bookmark, while an accepted send or queued follow-up clears it. During a real turn, check that the progress bar appears above the editable composer, follows the correct chat through a switch, reflects approval and reply waits, clears on cancellation or failure, and briefly reaches completion on success. Collect timing evidence on comparable multi-step requests before claiming ETA accuracy.
