# PI Moniter

**Keep a local record of a PixInsight session, from the first bound view to the final image.**

[简体中文](README.zh-CN.md) · [Downloads](https://github.com/i7uanm/PI-Moniter/releases/tag/v1.2.0.1) · [Signing and installation](docs/INSTALL.md) · [Agent install prompt](docs/AGENT.md) · [File interface](docs/BRIDGE.md)

PI Moniter is a native **Utilities** process for PixInsight on Windows. It observes changes to selected main views, writes a local journal and can display the session as an interactive diagram. Recording leaves your image pixels and history position untouched.

![Example workflow showing image cards, a mask connection and process details](docs/workflow.png)

*Dashboard edition with synthetic demonstration images. A dotted link identifies the mask used by the selected operation.*

## Choose a download

| Download | Use it for | Included |
| --- | --- | --- |
| [Bridge Only](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/PI-Moniter-1.2.0.1-BridgeOnly-win-x64.zip) | Journaling and custom readers | Native recorder, local JSON and JPEG output, installer and optional read-only PowerShell example. No web service or Node.js. |
| [Bridge + Dashboard](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/PI-Moniter-1.2.0.1-Dashboard-win-x64.zip) | Live workflow, code inspection and image comparisons | Native recorder, offline web app, built-in Node.js runtime and sync helper |
| [Developer source](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/PI-Moniter-1.2.0.1-Source.zip) | Building or adapting the project | C++, PJSR, dashboard, tests, packaging scripts, docs and skill |
| [PI Moniter skill](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/pi-moniter-skill.zip) | Agent-assisted monitoring | Portable instructions, references and a local session reader |

Install **one** Windows edition. Both register `PIMoniterBridge`. The installer preserves a recognized prior installation before switching. The source and skill archives are separate from the PI installer.

## Install in PixInsight

1. Use **Windows x64 with AVX2/FMA**, **PixInsight 1.9.6** in the default installation directory and **PowerShell 7 x64**. Verify the ZIP against [SHA256SUMS.txt](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/SHA256SUMS.txt) and extract it.
2. Set up a persistent **Edit → Local Signing Identity** in your normal PI instance. First time? Follow the [local signing guide](docs/INSTALL.md#english) for SigningKeys, CodeSign and manual module discovery.
3. Save your work, close PI and run **Install PI Moniter.cmd** from the extracted package. Choose your local keys file. Type the password only in PixInsight. Wait for both installation checks.
4. Open **Process → Utilities → PIMoniterBridge**. An agent can handle the mechanical steps with [this prompt](docs/AGENT.md#english). You keep control of signing.

Each public DLL is **unsigned**. The package contains no personal signature or signing identity. Local signing is specific to the license and the exact DLL bytes.

## Record your first session

- Select a main image, even an unsaved one. Choose thumbnails, mask snapshots and source capture before **Start**. The first page is a baseline. Apply a process and check the snapshot count after PI is idle.
- **Add active view** includes another existing image. Enable **Also capture newly created main views** to follow future outputs in this PI instance. Closing the only tracked image leaves nothing to record until a new view is tracked.
- Click **Stop** once to finish pending reads. A second click while finishing discards outstanding reads. A heartbeat describes the recorder. A connected browser alone cannot confirm recording.

### Bridge Only

Read `%USERPROFILE%\.pi-moniter\capture\<session>` directly. Each session has a heartbeat, ordered JSON pages and optional previews. There is no server or command endpoint. Use PowerShell 7 from the extracted package to see sessions and inspect a selected one.

```powershell
& .\tools\Read-Session.ps1
& .\tools\Read-Session.ps1 -Session (Read-Host 'Session ID')
```

See [Bridge Only and file contract v1](docs/BRIDGE.md#english) for code and mask fields, sequence cursors, branch changes, missed events and examples.

### Dashboard

Click **Open Dashboard**. The service binds to [127.0.0.1:8796](http://127.0.0.1:8796/) by default. You can change the port before recording. It requires no cloud account. The browser starts in English. Choose **简体中文** in the header to switch. The choice is stored per browser origin. Source text and user-provided names are preserved.

| View | Actions |
| --- | --- |
| Console | Check the last heartbeat, activity and output strip. AI overview progress stays independent of captured calls. |
| Workflow | Toggle the overview and individual calls. Inspect parameters, inputs, masks and available script or instance source. Drag cards, zoom, fit all or arrange by dependencies. Star an image to trace its inputs. Dim or hide other branches. |
| Import / export | Save a `.piflow.json` diagram with optional thumbnails and source text. Both are enabled initially. For a complete call graph clear the star and select **All views**. Reopen it locally to inspect or copy source without the original session. |
| Compare | Drag the divider, blink or use side-by-side display. Click the zoom percentage for native pixels. Matching local Float32 XISF originals load automatically. Unavailable originals are identified as previews. PI views can request a display snapshot from an open, unsaved image. |

Full-size XISF display currently supports uncompressed, little-endian planar Float32 gray or RGB data. A submitted final preview can bind a matching sibling XISF. A confirmed local job index under `.pi-moniter/local/originals` can map other versions. A workflow export does not contain full-size image data.

## Use an agent

Extract the skill ZIP so `$CODEX_HOME/skills/pi-moniter/SKILL.md` exists, using `~/.codex` if CODEX_HOME is unset. Preserve any customized copy. Start a new session and try:

> Use $pi-moniter to find my current PixInsight session, report whether it is recording, and summarize the last three verified calls with their mask sources.

Use [the agent installation prompt](docs/AGENT.md) for software setup and [the build guide](docs/BUILD.md) for development. The skill also reads pure Bridge captures without a dashboard.

## Privacy and limits

History visibility depends on the process. Operations absent from PI history, every intermediate image and every external script dependency may be unavailable. A current mask preview can differ from the historical version. Check warnings and the missed count. Keep separate backups of images and projects.

Capture data is under `%USERPROFILE%\.pi-moniter`. Full source can expose paths, coordinates, comments or private settings. Disable source capture before sensitive work. Inspect diagrams before sharing. The viewer treats imported code as text.

## Validation and notices

For release 1.2.0.1 both locally signed editions passed PI 1.9.6 verification, panel opening, empty project save and a second startup without an explicit module argument. These checks cover installation on the test machine. They do not guarantee compatibility with every third-party process. See [build and test details](docs/BUILD.md) and [third-party notices](NOTICE.md).

This product is based on software from the PixInsight project, developed by Pleiades Astrophoto and its contributors (https://pixinsight.com/).
