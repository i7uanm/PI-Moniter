# Install with an agent · Agent 安装提示词

Use one prompt with a desktop agent that can run local PowerShell. The default selects **Dashboard**. Substitute **BridgeOnly** for the recorder-only edition. The owner unlocks signing in PixInsight. No password belongs in the chat.

## English

```text
Install PI Moniter Dashboard for my local Windows PixInsight installation. Use only the release at https://github.com/i7uanm/PI-Moniter/releases/tag/v1.2.0.1. Check that PI 1.9.6 x64 is installed at the default path and PowerShell 7 x64 is available. Download SHA256SUMS.txt and PI-Moniter-1.2.0.1-Dashboard-win-x64.zip from that release. If I requested BridgeOnly, substitute BridgeOnly for Dashboard in the filename. Compare the exact SHA-256, inspect the scripts, extract to a new local folder without commas and run bridge/install-local.ps1 -Mode Check from the extracted package. Stop on a mismatch. Preserve my jobs and backups. If PI is open, let me save and close it. Do not close my work. Help me set up a persistent local signing identity only if needed. Run the bundled installer with PowerShell 7 in STA mode and -Mode Install. Let me select my .xssk and unlock it in the official dialog. Never ask for, store, copy or upload my password or signing files. Keep all signature checks enabled. Wait for both isolated verification runs and report the edition, signature result, panel registration, project save and normal restart result. For Dashboard check the local dashboard using its configured port. For BridgeOnly show the recorder path and the read-only session command. If verification fails, preserve the diagnostics locally and tell me whether the previous installation was restored.
```

## 中文

可直接复制以下整段。要纯采集版时，把包名与版本中的 Dashboard 换成 BridgeOnly。私钥解锁由用户在 PI 本机完成。

```text
请在我本机的 Windows PixInsight 安装 PI Moniter Dashboard。只从 https://github.com/i7uanm/PI-Moniter/releases/tag/v1.2.0.1 获取发行文件。先检查默认目录的 PI 1.9.6 x64 和 PowerShell 7 x64。从该版本下载 SHA256SUMS.txt 和 PI-Moniter-1.2.0.1-Dashboard-win-x64.zip。如果我选纯版，就把文件名里的 Dashboard 替换为 BridgeOnly。核对准确文件名对应的 SHA-256，审阅脚本，解压到不含逗号的全新本机目录，执行解压包的 bridge/install-local.ps1 -Mode Check。校验不符立即停止。保留我原有的任务和备份。PI 若正在运行，等我保存并退出，不要替我关闭工程。需要时指导我设置持久化的本地签名身份。用 PowerShell 7 STA 模式执行包内安装器 -Mode Install。由我在本机选 .xssk 并在官方窗口解锁，不要索取、保存、复制或上传任何密码和签名文件。保留全部安全验证。等待两次隔离验证结束，报告版本、验签、面板注册、空工程保存和正常重启结果。完整版检查本地端口的工作台，纯版说明会话目录与只读查看命令。若验证失败，保留本机诊断文件并说明旧版是否恢复。
```

[Signing guide / 签名教程](INSTALL.md)
