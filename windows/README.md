# Check your Windows installation

Use Windows PowerShell 5.1 or PowerShell 7. Earlier kits could report readable files as unavailable when the host failed to load `Get-FileHash`. This collector streams each file through .NET SHA-256 directly. If you saw missing files with the older kit, use a fresh report name when checking again. Keep the original report for comparison.

Extract the whole Codex Marker Windows compatibility ZIP. In the extracted folder containing the `windows` and `compatibility` folders, open **Windows PowerShell** as your ordinary user and run this command.

```powershell
.\windows\Collect-MarkerCompatibility.ps1
```

Open **codex-marker-windows.json** in the same folder, review it, and share that JSON with the person working on the port. The script writes one new file and finishes. It reads the registered Codex package and a short list of its installation files. Chat contents, account settings, local user paths and application source are excluded. You can leave Codex open.

If the output filename already exists, choose a fresh name with `-OutputPath .\codex-marker-windows-2.json`. For a standalone installation, select its **desktop** executable explicitly.

```powershell
.\windows\Collect-MarkerCompatibility.ps1 -ExecutablePath 'C:\path\to\ChatGPT.exe' -OutputPath .\codex-marker-standalone.json
```

If your Windows policy blocks the script, the following built-in command provides the initial Store package details. Paste its output into the chat. An approved script path on your machine is needed for the complete renderer comparison.

```powershell
Get-AppxPackage -Name OpenAI.Codex | Select-Object Name, PackageFamilyName, Version, Architecture, SignatureKind, Status
```

## What the report establishes

The Store lookup uses the current user's registered package family `OpenAI.Codex_2p2nqsd0c76g0`. It reports package name, version, architecture, signature kind and registration status. Standalone mode reports the explicitly selected executable. Each readable desktop executable, bundled Codex executable, manifest, block map, signature file and application archive is identified by its SHA-256 hash. Package signature kind and registration status come from Windows. They alone do not verify every installed byte.

The collector checks both combined and split `app.asar` / `webview.asar` layouts. It fingerprints the renderer index and its local entry scripts and compares actual bytes of the index, app entry and each bookmark/progress target against the reference manifests. `allTargetBytesMatch` applies only to these files in the reported archive. The Windows package and its native integration still require a separate review and a live sidebar/composer check.

An `absent`, `unreadable` or unsupported member is reported as a gap. If access is restricted, share the partial JSON. An exact package comparison can continue on an authorized copy or an already readable install. A Windows build of Marker still needs a supported host integration or an authorized source build, its own identity and normal signing, followed by direct verification on Windows.

[Microsoft package inventory](https://learn.microsoft.com/en-us/powershell/module/appx/get-appxpackage) · [Windows package signing](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview) · [Electron archive integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity)
