# Sign and install locally · 本机签名与安装

[English](#english) · [中文](#中文) · [Bridge Only](BRIDGE.md) · [Agent instructions](AGENT.md)

## English

### 1. Choose one edition

Use Windows x64, an AVX2/FMA processor, licensed PixInsight 1.9.6 at `C:\Program Files\PixInsight` and **PowerShell 7 x64** (`pwsh.exe`). Install the Microsoft Visual C++ 2015–2022 x64 redistributable if the runtime is missing. The Dashboard ZIP includes its own Node.js. The Bridge Only ZIP requires no Node.js. Both install the **same process ID**. Installing the other replaces the active edition and preserves the previous installation in a backup.

Download one Windows ZIP and `SHA256SUMS.txt` from the [same release](https://github.com/i7uanm/PI-Moniter/releases). Check the ZIP's SHA-256 against the exact named line. Extract to a writable local path without commas. Do not run from inside a compressed folder. Example for the full edition, from the download folder in PowerShell 7:

```powershell
$zip = 'PI-Moniter-1.2.0.1-Dashboard-win-x64.zip'
Get-FileHash -LiteralPath $zip -Algorithm SHA256
Expand-Archive -LiteralPath $zip -DestinationPath .\PI-Moniter-setup
Set-Location -LiteralPath (Join-Path '.\PI-Moniter-setup' ([IO.Path]::GetFileNameWithoutExtension($zip)))
& .\bridge\install-local.ps1 -Mode Check
```

Use `BridgeOnly` in the ZIP name for the small edition. Check verifies the payload hashes and does not load PI. Inspect the installer before running it. If Windows blocks downloaded scripts, use the file Properties **Unblock** option on the verified ZIP and extract into a fresh folder. Respect managed-device policy.

### 2. Prepare your own identity

If you already use a persistent local identity, reuse its matching keys file and skip key creation.

1. In your regular PixInsight instance, open **Script → Development → SigningKeys**. Enable **Local signing identity**, generate a password-protected `.xssk` file and store it securely outside the repository and installation folder. Keep a private backup.
2. Open **Edit → Local Signing Identity…**. Choose the same file under **Keys file**, enter its password and enable **Make the local signing identity persistent**. Confirm the dialog. Verify the identity is enabled in this instance.
3. Save your work and exit all PI instances. Settings can vary between instance slots. The installer tests the first available slot with PI closed.

Persistence stores the public verification key. A new binary still needs the private signing operation. Local signatures are tied to your PixInsight license. Do not send anyone your keys file, password or personal signature. See the official [Code Signing manual](https://pixinsight.com/doc/docs/CodeSigning/CodeSigning.html), sections 4 and 14.

### 3. Install and verify

Double-click **Install PI Moniter.cmd** in the extracted folder or run the following from PowerShell 7.

```powershell
& .\bridge\install-local.ps1 -Mode Install
```

Select the matching local `.xssk` in the file picker. Enter its password only in the official PixInsight dialog. The installer calls PixInsight's module signer. It can reuse an existing signature for a byte-identical DLL. A detached `PIMoniterBridge-pxm.xsgn` belongs next to the matching DLL. A file with the correct name alone does not prove signature validity.

The installer backs up a recognized previous edition and places the module in `%USERPROFILE%\.pi-moniter\modules\PIMoniterBridge`. It opens two new, isolated, empty PI instances in sequence. The first specifies the module. The second checks ordinary startup without a module argument. Each checks signature validity, Utilities registration, panel launch, edition contents and an image-free project save. The installer reports success only after both runs. It tries to restore the previous edition on verification failure. It never closes an existing user instance.

Open **Process → Utilities → PIMoniterBridge**. Select a main view and click **Start**. Test on a disposable image. The Dashboard edition adds **Open Dashboard**. For the small edition use [the file interface](BRIDGE.md). The installer also creates a **PixInsight + PI Moniter** desktop shortcut.

### Manual signing and module discovery

For an interactive alternative, run `& .\bridge\install-local.ps1 -Mode Stage`. Copy the displayed **staged DLL path**. In **Script → Development → CodeSign**, choose module signing, select this exact DLL and your local identity file, then sign. Confirm that the matching `.xsgn` exists alongside the staged DLL. Exit PI and run Install to check and deploy the full edition contents. `-Mode Sign` performs just the signing stage through PI's official prompt.

To discover an already deployed, correctly signed installation manually, open **Process → Modules → Install Modules…**, choose the **installed** directory above, search and install the matching module. Do not register a temporary staging copy or multiple editions. Keep `app` and `runtime` beside the DLL in the Dashboard edition. Restart PI to confirm the Utilities entry.

### Troubleshooting and rollback

- **No signature** — Check the chosen local identity file, password and matching PI instance. A changed DLL requires a new signature. Keep signature verification enabled.
- **Verification failed** — Read `bridge/output/verify/result.json` in the extracted installer. Check first-run prompts, activation, identity persistence and the default installation path. Keep logs private. A successful staged hash check alone does not mean PI loaded it.
- **Files in use** — Save work and close PI. Allow a running dashboard helper to exit. The embedded service idles out after about 15 minutes without browser or sync activity. Retry the same installer.
- **Switch or restore** — Keep recordings separate from the module. With PI closed and helpers idle, run the desired edition's installer, or preserve the current module directory and restore a matching backup from `%USERPROFILE%\.pi-moniter\backups` to the installed path. Keep each DLL, signature and its own companion files together. The session archive and local database are outside the module folder.

## 中文

### 1. 选择版本

需要 Windows x64、支持 AVX2/FMA 的处理器、已授权的 PixInsight 1.9.6（默认安装位置 `C:\Program Files\PixInsight`）和 **PowerShell 7 x64**。缺少运行库时安装 Microsoft Visual C++ 2015–2022 x64 运行库。纯 Bridge 无需 Node.js，完整版自带。两个版本共用一个 Process ID，每次只安装一个。

在[同一次发布](https://github.com/i7uanm/PI-Moniter/releases)下载 Windows ZIP 和 `SHA256SUMS.txt`。用上方命令核对相应文件的 SHA-256，把 ZIP 解压到不含逗号、可写的本机目录。纯 Bridge 把示例文件名中的 `Dashboard` 改成 `BridgeOnly`。进入解压后的内层目录，运行 `-Mode Check` 核对文件。此步不会启动 PI。请先查看安装脚本。若系统阻止来自网络的文件，可在核对 ZIP 后通过文件属性解除阻止，再解压到新目录。遵守设备管理要求。

### 2. 准备本地签名身份

已有持久化身份时，复用与它匹配的原文件即可。

1. 打开常用 PI 实例，进入 **Script → Development → SigningKeys**，勾选 **Local signing identity**，生成有密码保护的 `.xssk`，在仓库和安装目录外安全保存并备份。
2. 在 **Edit → Local Signing Identity…** 的 **Keys file** 里选同一份文件，输入密码，勾选 **Make the local signing identity persistent** 后确认。检查该实例启用了本地身份。
3. 保存工作并退出全部 PI 实例。不同实例的身份设置可能不同。安装验证使用空闲的第一个实例。

持久化保存的是验签公钥。DLL 内容变化后还需要用私钥重新签名。本机签名与个人 PI 授权关联。请勿分享密钥、密码或个人签名。可查阅 PI 的 **Code Signing** 文档第 4、14 节。

### 3. 安装与验证

双击解压目录里的 **Install PI Moniter.cmd**，或在 PowerShell 7 运行 `& .\bridge\install-local.ps1 -Mode Install`。选择对应 `.xssk`，只在 PI 官方对话框输入密码。同一 DLL 已有签名时可复用。`PIMoniterBridge-pxm.xsgn` 需与 DLL 同目录，最终以 PI 验签为准。

安装器备份已识别的旧版本，把模块部署到 `%USERPROFILE%\.pi-moniter\modules\PIMoniterBridge`。接着依次启动两次空白隔离实例，先显式加载模块，再验证普通启动。每次都检查签名、Utilities 注册、面板、版本内容和空工程保存。失败时会尝试恢复旧版。它不会替你关闭正在使用的 PI。

在 **Process → Utilities → PIMoniterBridge** 打开面板，选测试图并点 **Start**。完整版可点 **Open Dashboard**，纯版请看[文件接口](BRIDGE.md#中文)。桌面也会生成 **PixInsight + PI Moniter** 快捷方式。

### 手动签名、导入与恢复

- 运行 `& .\bridge\install-local.ps1 -Mode Stage` 获取暂存 DLL 路径。在 PI 的 **Script → Development → CodeSign** 选择模块签名，指定该 DLL 和本机签名文件。确认同目录生成匹配的 `.xsgn` 后退出 PI，再运行 Install 完成部署和测试。也可用 `-Mode Sign` 单独执行官方签名步骤。
- 对已部署且签名有效的目录，在 **Process → Modules → Install Modules…** 选择上述安装目录，搜索并安装。不要注册暂存目录或重复安装两种版本。完整版须保留 DLL 旁的 `app` 和 `runtime`。重启确认 Utilities 条目。
- 无签名时先核对身份文件、密码和实例。验证未通过时检查解压目录的 `bridge/output/verify/result.json`、授权、首次启动提示和默认安装位置。不要关闭验签。文件占用时先保存并退出 PI，等待同步服务退出。内置服务在约 15 分钟无浏览和同步活动后退出。
- 切换版本可重新安装另一版。恢复时关闭 PI 并等服务退出，保留当前模块目录，从 `%USERPROFILE%\.pi-moniter\backups` 恢复完整备份。DLL、签名和配套组件需保持一致。采集会话和任务数据库在模块目录外。
