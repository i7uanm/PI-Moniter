# Developer guide · 开发指南

## Build on Windows x64

The release targets PixInsight 1.9.6, PCL 2.17.0 and API 0x018A. Install the official Windows SDK sources shipped with your licensed PixInsight, Visual Studio 2022 Build Tools with C++ v143, CMake and the Windows SDK, PowerShell 7 x64, and Node.js 22.17 or newer. The application uses built-in Node modules. No npm install is required.

```powershell
node --test bridge/tests/*.test.mjs
& .\bridge\build.ps1 -Jobs 8
& .\bridge\package.ps1 -Edition BridgeOnly -Zip
```

To build both ZIPs download and verify the official [Node.js v24.18.0 Windows x64 distribution](https://nodejs.org/dist/v24.18.0/). Extract it outside the repo, then point the packaging script to the directory containing `node.exe` and `LICENSE`.

```powershell
& .\bridge\package.ps1 -Runtime 'C:\Tools\node-v24.18.0-win-x64' -Zip
```

The DLLs are under `bridge/output/BridgeOnly` and `bridge/output/Dashboard`. Each ZIP contains a generated installer pinned to that build. Use the extracted installer. The repository template has no DLL hash and intentionally refuses to install. Build outputs are unsigned. Sign the desired build with [your local identity](INSTALL.md). Do not commit signing material or a locally signed release.

## Architecture and testing

- `bridge/src/PIMoniterBridge.cpp` implements the native PI Process, panel, view notifications and idle-time queue. `PI_BRIDGE_ONLY` excludes the launcher and web controls. `bridge/embed.mjs` embeds the SVG and fixed collector sources at compile time.
- `bridge/src/collector.js` reads PI history and mask evidence. `snapshot.js` commits pages. [Bridge file contract](BRIDGE.md) covers integration.
- `bridge/live.mjs` consumes pages. `timeline.mjs` handles undo and branching. `companion.mjs` starts or reuses the loopback service. `local.mjs` and `store.mjs` serve the dashboard and SQLite store. `public` contains plain JS, CSS and SVG. `public/i18n.js` translates interface text only.
- Run `node local.mjs --open` during development. For an isolated temporary database set `$env:PI_MONITER_LOCAL='http://127.0.0.1:18796'` first. Use the same environment for test CLI commands. Never use test mode for private work. The deterministic test credential is for disposable sample data only.
- `node pi.mjs status` inspects a job. `node bridge/live.mjs --check SESSION` validates a local recording. Use `node bridge/live.mjs once SESSION` for a completed offline session when the dashboard is running.
- Automated tests cover recording fixtures, routing, source round trips, file validation, view reads and XISF strip conversion. The installer checks a new isolated PI instance twice. The native tests require a matching local signing identity. Long processing can delay notifications.
- Release 1.2.0.1 was built on Windows x64. Both locally signed editions passed PI signature checks, panel registration and opening, project save and ordinary restart. The browser was exercised in both languages with synthetic inputs. This verifies that environment. Users must sign and verify their own copies.

## 中文

目标为 Windows x64、PI 1.9.6、PCL 2.17.0、API 0x018A。安装 PI 附带的 SDK 源码、Visual Studio 2022 C++ v143、CMake、Windows SDK、PowerShell 7 和 Node.js 22.17 或更高版本。无需安装 npm 依赖。上方命令依次运行测试、编译两个 DLL、打包纯版。完整打包需要官方 Node.js 24.18.0 Windows x64 解压目录，脚本核对运行时及许可文件。

`bridge/output` 中的 ZIP 带有绑定本次哈希值的安装器。源目录的安装脚本是模板，请使用解压后的安装器。构建产物默认未签名，DLL 变更后要重新本机签名。禁止把私钥或个人签名放入公开发行包。

原生入口在 `bridge/src/PIMoniterBridge.cpp`，纯版在编译时排除 Dashboard 启动器和网页控件。文件契约见[纯版手册](BRIDGE.md#中文)。`bridge/live.mjs` 负责读取和续传，`timeline.mjs` 处理历史分支，`local.mjs` 提供回环服务，前端在 `public`。使用 `node local.mjs --open` 调试。上方临时端口模式仅用于可丢弃的测试数据。

本版两个安装包均已在 Windows x64 本机签名后通过 PI 验签、面板注册、打开、空工程保存和普通重启测试。网页使用合成数据验证了两种语言。其他使用者仍需使用自己的 PI 授权完成同样的签名和验证。
