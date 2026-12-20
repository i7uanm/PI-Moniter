# PI Moniter

**从绑定主图到最终成片，在本机保留可追溯的 PixInsight 处理记录。**

[English](README.md) · [版本下载](https://github.com/i7uanm/PI-Moniter/releases/tag/v1.2.0.1) · [个人签名与安装](docs/INSTALL.md#中文) · [Agent 安装提示词](docs/AGENT.md#中文) · [纯版文件接口](docs/BRIDGE.md#中文)

PI Moniter 是 Windows 上的 PixInsight 原生 **Utilities** 进程。它监听选定主视图的变动，记录 PI 历史，还可以将处理过程展示为可交互的流程图。采集不会修改原图像素，也不会来回切换历史位置。

![双语工作台中的图像节点、蒙版连线和处理详情](docs/workflow-zh.png)

*工作台界面使用合成示例。虚线指向使用该蒙版的调用。*

## 下载哪个版本

| 下载 | 用途 | 包含内容 |
| --- | --- | --- |
| [纯 Bridge](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/PI-Moniter-1.2.0.1-BridgeOnly-win-x64.zip) | 只记录、做日志、接入自己的程序 | 原生采集器、本地 JSON 和 JPEG 输出、安装验证工具及可选只读示例。没有网页、Node.js 或监听端口。 |
| [Bridge + Dashboard](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/PI-Moniter-1.2.0.1-Dashboard-win-x64.zip) | 实时工作流、代码查看、图片对比 | 原生采集器、内置 Node.js、本机同步器和离线双语网页 |
| [开发版源码](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/PI-Moniter-1.2.0.1-Source.zip) | 编译和开发 | C++、PJSR、前端、测试、构建和打包脚本、文档与 Skill |
| [独立监控 Skill](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/pi-moniter-skill.zip) | 用 Agent 分析或同步本机记录 | 可移植技能、参考资料和本机会话读取工具 |

两个 Windows 版共用 `PIMoniterBridge` 进程名，请**二选一**。切换时安装器会备份已识别的旧版本。开发版与 Skill 需要单独下载。

## 安装到 PixInsight

1. 使用支持 AVX2/FMA 的 Windows x64 电脑，默认目录安装的 PixInsight 1.9.6，以及 PowerShell 7 x64。核对 [SHA256SUMS.txt](https://github.com/i7uanm/PI-Moniter/releases/download/v1.2.0.1/SHA256SUMS.txt) 中对应 ZIP 的哈希值，再解压。
2. 在常用 PI 实例中通过 **Edit → Local Signing Identity** 设置持久化身份。首次使用请看[签名教程](docs/INSTALL.md#中文)，包含生成密钥、手动 CodeSign、模块安装与排障。
3. 保存工作，退出所有 PI 实例，在解压目录双击 **Install PI Moniter.cmd**。选择个人签名文件，只在 PI 官方界面输入密码。等安装器完成两次检查。
4. 进入 **Process → Utilities → PIMoniterBridge**。也可把[安装提示词](docs/AGENT.md#中文)交给 Agent 处理下载、校验和安装，签名解锁由自己完成。

公开版 DLL **未附个人签名**。本机签名与 PI 授权和 DLL 内容相关。持久化公钥后，新 DLL 仍需签名。私钥、密码和个人签名都不应发送给他人。

## 首次录制

- 选中一张主图，未保存的也可以。在 **Start** 前选择缩略图、蒙版快照及源码选项。初始记录为基线。执行一次处理，等待 PI 空闲后查看 Snapshots 是否增加。
- **Add active view** 加入另一个已打开的主图。勾选 **Also capture newly created main views**，可自动跟踪本实例后续新建的主视图。唯一被跟踪的图窗关闭后，需要绑定新图才能继续记录实际操作。
- 点击一次 **Stop** 等待收尾。收尾时再点一次会放弃未读项。网页已连接仅表示本机服务可用，采集状态需看心跳和记录。

### 纯 Bridge

会话在 `%USERPROFILE%\.pi-moniter\capture\<session>`，内含心跳、按序写入的 JSON 和可选预览。没有服务端口或远程指令接口。在解压目录打开 PowerShell 7，列出会话并查看某次采集。

```powershell
& .\tools\Read-Session.ps1
& .\tools\Read-Session.ps1 -Session (Read-Host '输入面板中的 Session ID')
```

[纯版使用手册和接口说明](docs/BRIDGE.md#中文)列出了心跳、增量读取、代码、蒙版、历史分支、漏采诊断及后续接入工作台的方法。

### 带网页的完整版

点 **Open Dashboard**。默认只在 [127.0.0.1:8796](http://127.0.0.1:8796/) 监听，停止录制时可以修改端口，无需云账号。浏览器默认英文，可在顶部选择 **简体中文**。语言偏好按本机站点保存，原始代码和用户命名会保留。

| 位置 | 功能 |
| --- | --- |
| 控制台 | 查看心跳、最近活动和输出预览。AI 整理的总览进度与真实调用记录独立。 |
| 流程图 | 切换总览与逐次调用。按节点查看参数、输入、蒙版、进程实例与脚本全文。拖动节点、缩放画布、整理全图或按依赖排列。星标图片后追溯上游，其他分支可淡化或隐藏。 |
| 导入与导出 | 保存 `.piflow.json`，默认包含缩略图与已保存的完整源码，两项可分别取消。导出全部调用前请取消星标，选择「全部视图」。重新导入后可离线查看与复制所含代码。 |
| 图片对比 | 滑动分割、前后切换或并排。点百分比切到原始像素。已关联的 Float32 XISF 自动加载，只有预览时标注尺寸。PI 图窗入口还可读取未保存图窗的显示快照。 |

XISF 原图支持未压缩、小端、平面存储的 Float32 灰度或 RGB。提交 final 预览时可自动关联同目录的匹配原档。经核实的其他版本可在 `.pi-moniter/local/originals` 中建立任务索引。流程图导出不会打包全尺寸影像。

## 配合 Agent

解压独立 Skill，使 `$CODEX_HOME/skills/pi-moniter/SKILL.md` 存在。未指定 CODEX_HOME 时使用 `~/.codex`。先保留自己定制的旧版。新建会话后可发送下面的请求。

> 用 $pi-moniter 检查我当前的 PI 会话是否还在采集，列出最后三次有证据的处理和蒙版来源。

[安装提示词](docs/AGENT.md#中文)用于安装软件，[开发指南](docs/BUILD.md#中文)用于自行编译。Skill 也可以在不运行网页服务的情况下读取纯 Bridge 会话。

## 隐私、限制与验证

PI 历史之外的动作、中间步骤的独立画面及外部脚本依赖可能缺失。当前蒙版快照与历史像素可能不同。注意警告与漏采数，另行保存原图和工程。

本机数据位于 `%USERPROFILE%\.pi-moniter`。完整源码可能包含路径、坐标、注释或私密设置。处理敏感内容时关闭源码采集，分享前检查导出文件。导入代码只按文本展示。

1.2.0.1 两版均在本机签名后通过 PI 1.9.6 验签、注册、打开面板、空白工程保存和普通重启测试。测试范围为当前环境的安装与载入，第三方进程的历史可见性取决于它们自身。详见[构建验证](docs/BUILD.md)和[第三方声明](NOTICE.md)。

This product is based on software from the PixInsight project, developed by Pleiades Astrophoto and its contributors (https://pixinsight.com/).
