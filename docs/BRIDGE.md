# Bridge Only · Recorder and file interface

[English](#english) · [中文](#中文) · [Installation](INSTALL.md) · [Project](../README.md)

## English

Bridge Only is the small native edition. Use it to keep a processing journal, inspect a difficult mask or branch, or supply a local reader with new history records. It writes a private folder for each session. A reader can process those files while you work or after PI exits. There is no Node.js dependency, browser, listening port, HTTP API, socket, remote command inbox or image-processing endpoint in this edition. The optional PowerShell reader runs separately.

### First recording

1. Open a disposable test image in PI and keep its main view active. Choose **Process → Utilities → PIMoniterBridge**. The first line should say **Bridge Only**.
2. Select the options below **before Start**. Click **Start**. Copy the session ID shown on the panel. Wait for the first snapshot before editing. This page marks the current history position as a baseline and normally contains no new steps.
3. Apply a small operation to your test image. After PI is idle, check the snapshot count and the new JSON page. An unsaved main view works too.
4. For a second existing image, activate it and click **Add active view**. Closing a bound image ends that track. A new image with the same name has a different identity. If no views remain, bind another or stop.
5. Click **Stop** once and let queued reads finish. A second click while finishing discards outstanding reads. Use the recording label, heartbeat and new pages to check status. The panel close button is not the Stop command.

| Panel control | What it changes |
| --- | --- |
| Also capture newly created main views | Tracks future main views in this PI instance. The default is off. Existing secondary views require Add active view. |
| Include image thumbnails | Saves the current output when possible, with a long edge of at most 1200 px. No automatic STF is applied. A linear preview may look dark. |
| Include attached mask snapshots | Includes current mask information and, when image thumbnails are also enabled, an available JPEG mask preview. |
| Save full process and script code | Requests PI JavaScript instance text and available script entry files. Turn this off for sensitive paths, comments or credentials. |
| Views / Snapshots / Missed | Number of tracked views, committed pages and missed reads. One page can describe several calls, a baseline, a rename or a closure. |

### Read the output

The path is `%USERPROFILE%\.pi-moniter\capture\pi-<instance>-<pid>-<unix-ms>\`. The ZIP includes `tools/Read-Session.ps1`. In a source checkout use `skills/pi-moniter/scripts/Read-Session.ps1` instead. Run the following from the extracted ZIP in PowerShell 7.

```powershell
& .\tools\Read-Session.ps1
$id = Read-Host 'Session ID from the PI panel'
& .\tools\Read-Session.ps1 -Session $id
# Supply your last consumed sequence to read only the next pages.
& .\tools\Read-Session.ps1 -Session $id -After 2
```

The reader prints a summary without code. To inspect a single known page locally, after it is committed, use the example below. The sequence number is one-based.

```powershell
$dir = Join-Path $HOME ".pi-moniter/capture/$id"
$page = Get-Content -LiteralPath (Join-Path $dir 'e00000002.json') -Raw | ConvertFrom-Json
$page.steps | Select-Object index, process, at, durationMs, params, mask
```

### Follow along without the dashboard

With `$id` set as above, run this example in PowerShell 7. It lists existing pages and checks every two seconds for new ones. Use Ctrl+C to stop the reader. PI keeps recording until you click **Stop**. If the reader stops at a missing page, check the session and resume with the last successful `$cursor`.

```powershell
$cursor = 0
while ($true) {
    $batch = @(& .\tools\Read-Session.ps1 -Session $id -After $cursor)
    foreach ($item in $batch) {
        $item | Select-Object Seq, Track, View, Reason, Processes, Warnings | Out-Host
        $cursor = $item.Seq
    }
    Start-Sleep -Seconds 2
}
```

### File contract v1

| File | Semantics |
| --- | --- |
| `heartbeat.json` | Mutable health record. Native `state` is `connected` or `disconnected`. `instance` and `pid` identify PI. `count` is the highest committed sequence and `missed` signals gaps. Retry partial reads. A pulse normally updates every four seconds. Treat age over 60 seconds as stale and check PI for long-running work. |
| `e00000001.json` … | UTF-8 pages in session order. The writer renames a temporary file after completing a page. Ignore `.tmp`. Read sequentially through `count`. Stop at a missing or malformed page and retry later. |
| `e00000001.jpg` | Optional current output, indicated by `preview`. |
| `e00000001-mask.jpg` | Optional current mask, indicated by `maskPreview`. |

In this abbreviated sample, page 2 records history entry 6 on the first tracked view. SCNR used the enabled, non-inverted mask `RangeMask`. A program collecting a process count would use `steps` and any `children`, accounting for replays and branch changes. The page number alone cannot give that count.

```json
{"seq":2,"track":1,"viewId":"TestView","reason":"updated","steps":[{"index":6,"process":"SCNR","details":{"amount":0.5},"mask":{"name":"RangeMask","enabled":true,"inverted":false}}]}
```

A minimal example of a view closing follows.

```json
{"version":1,"ok":true,"seq":3,"track":1,"reason":"closed","viewId":"TestView","closed":true,"steps":[],"capturedAt":"2026-01-01T00:00:00.000Z"}
```

- Use `(session, seq)` for deduplication and `track` for per-view identity. `viewId` can change. Reasons include `bound`, `created`, `updated`, `renamed`, `mask`, `more` and `closed`.
- `historyIndex` is the current history position. `historyLength` may include redo entries. `baseline` marks binding. `initial` may contain the creating operation of a new view. `from`, `nextFrom` and `hasMore` describe paging, up to 16 main steps per page.
- `steps[]` contains `index`, `process`, `params`, `details` and optional `at`, `durationMs`, `mask`, `children` and `code`. `capturedAt` is the page time. Unavailable historical timing must stay unknown. Check `warnings` for omitted parameters, previews or incomplete containers.
- `truncated` can indicate undo. `replaced` means a different branch was detected. Compare `historyKeys` for a shared prefix. Fingerprints are history hints, unsuitable for security checks. Do not count every replayed entry as a new operation.
- `steps[].mask` describes recorded history where available. Null means no mask, missing means unknown. `currentMask` and its preview describe the current attachment only. `lineage` can be partial. Preview pixels cannot establish the mask used several edits earlier.
- `code.instance` is a PI serialization. `code.script` is optional text. Native `origin=file` records the available entry file at capture time. External includes stay references. A changed or unavailable file may not represent the version executed. Treat all recorded source as inert, untrusted text.

### Integrations and limits

For a custom reader, poll heartbeat, consume new files and persist the last successfully processed sequence **outside** the capture directory. Open shared files with read/write sharing, close handles promptly and leave the original pages intact. The public interface is the file contract. Launching `new PIMoniterBridge().launchInterface()` in PJSR opens the panel. The panel owns Start and Stop. It does not expose a programmatic recording command or execute on image pixels.

The developer distribution includes an optional Node.js consumer. From its root run `node bridge/live.mjs list` and `node bridge/live.mjs --check SESSION`. To display a completed session on a local dashboard, start `node local.mjs` in a separate terminal, then use `node bridge/live.mjs once SESSION`. Use `watch` instead of `once` for an active **Bridge Only** session. Never start a second watcher for a session already synchronized by the full edition.

Recording follows PI view history. Actions absent from history, global jobs without a tracked output, unavailable script text and uncommitted previews cannot be guaranteed. A session is a journal, not a backup of the original pixels. If a local read or write error stops capture, check free disk space, access to the capture folder and whether the view is still open. Preserve old files and start a new session.

## 中文

纯 Bridge 适合保留修图日志、核对蒙版和撤销分支，或让自编工具和 Agent 在本机读取处理记录。它只把采集结果写入会话目录。无需 Node.js，不启动浏览器、端口或后台同步服务。对外接口是文件，未提供 HTTP、WebSocket、远程执行、修改图像或启动录制的指令接口。PowerShell 读取示例可以单独使用。

### 录制一次

1. 选中一张用于测试的主图像，打开 **Process → Utilities → PIMoniterBridge**，确认顶部为 **Bridge Only**。未保存的主图也可使用。
2. 在 **Start** 前选择选项。点 Start 并记下面板里的 Session。等 Snapshots 出现第一条记录后再处理图片。第一份文件记录当前历史基线，通常没有新步骤。
3. 对测试图执行一个处理，等 PI 空闲后检查 Snapshots 和新增的 JSON。要加入已打开的其他图片，先选中它，再点 **Add active view**。关闭图片就结束该条跟踪，同名重开也需重新绑定。
4. **Stop** 点一次会等待读完队列，结束过程中再点一次会丢弃未读项。面板右上角的 × 没有绑定 Stop。请结合 Recording、心跳与新增记录判断采集状态。

| 控件 | 作用 |
| --- | --- |
| Also capture newly created main views | 默认关闭。开启后自动加入本实例之后创建的主视图。已打开的其他视图仍需手动加入。 |
| Include image thumbnails | 保存可取得的当前预览，长边最多 1200 像素。不会自动套用 STF，因此线性图可能很暗。 |
| Include attached mask snapshots | 保存当前附挂蒙版信息。同时启用图片缩略图后才会尝试写出蒙版 JPEG。 |
| Save full process and script code | 保存 PI 实例代码与可取得的入口脚本。源文件含私密路径、注释或凭据时请关闭。 |
| Views / Snapshots / Missed | 跟踪图窗、已写页数和漏采数。一页可以有多次调用，也可能只记录绑定、改名或关闭。 |

### 本机读取接口

每次 Start 创建 `%USERPROFILE%\.pi-moniter\capture\pi-实例号-进程号-毫秒时间戳\`。在安装包的解压目录打开 PowerShell 7。运行以下命令列出会话，输入面板的 Session ID，查看处理摘要。最后一行演示增量读取，`-After 2` 只读第二页之后的记录。开发版的工具在 `skills/pi-moniter/scripts/Read-Session.ps1`。默认不输出源码。

```powershell
& .\tools\Read-Session.ps1
$id = Read-Host 'Session ID'
& .\tools\Read-Session.ps1 -Session $id
& .\tools\Read-Session.ps1 -Session $id -After 2
```

### 实时跟踪示例

在同一个窗口继续运行下面的代码，每两秒检查一次新增记录。按 Ctrl+C 结束查看，PI 仍继续采集，面板点 **Stop** 才会结束录制。遇到缺页，检查会话后从上次成功的 `$cursor` 继续读取。

```powershell
$cursor = 0
while ($true) {
    $batch = @(& .\tools\Read-Session.ps1 -Session $id -After $cursor)
    foreach ($item in $batch) {
        $item | Select-Object Seq, Track, View, Reason, Processes, Warnings | Out-Host
        $cursor = $item.Seq
    }
    Start-Sleep -Seconds 2
}
```

### 文件格式 v1

下面是精简的示例数据。第 2 页记录的是第 1 个图窗历史中的第 6 步，SCNR 强度为 0.5，使用了启用且未反相的 RangeMask。统计处理次数时，需要看 `steps`、容器子项以及撤销重做情况，不能直接用页数。

```json
{"seq":2,"track":1,"viewId":"TestView","reason":"updated","steps":[{"index":6,"process":"SCNR","details":{"amount":0.5},"mask":{"name":"RangeMask","enabled":true,"inverted":false}}]}
```

| 文件或字段 | 读取规则 |
| --- | --- |
| `heartbeat.json` | `state` 表示连接状态，`instance` 和 `pid` 对应 PI 实例和进程。`count` 是最后提交的页号，`missed` 是漏采数。约 4 秒更新，超过 60 秒先检查 PI 是否在执行长任务。读到半写状态请重试。 |
| `e00000001.json` 等 | UTF-8，按 `seq` 从 1 连续读到 count。忽略临时文件。用会话加页号去重，用 `track` 区分图窗。`viewId` 可以变化。`reason` 标记绑定、新建、修改、改名、蒙版、续页或关闭。 |
| `historyIndex` / `historyLength` | 当前历史位置与含可重做项的历史长度。`initial` 可记录新图的创建操作。每页最多 16 个主步骤，`hasMore` 表示还有续页。`truncated` 和 `replaced` 提示撤销或分支切换，用 `historyKeys` 比较共同前缀。 |
| `steps[]` | `process` 是进程名，`params` 是摘要，`details` 是可取得的参数。`at`、`durationMs`、`mask`、`children` 和 `code` 可能缺失。`capturedAt` 是采集时间。`mask.name`、`enabled`、`inverted` 分别表示蒙版名、启用和反相状态，缺失的字段表示未知。请检查 `warnings`。 |
| `code.instance` / `code.script` | PI 序列化的实例与可取得的入口文件全文。`origin=file` 指采集时能读取的磁盘版本。外部 include 保留引用。只按文本查看，不执行。 |
| `e00000001.jpg` / `e00000001-mask.jpg` | 可选的当前图和当前蒙版。历史 `steps[].mask` 为 null 表示未使用，字段缺失表示未知。`currentMask.lineage` 仅列出当前蒙版可读的部分历史。当前快照无法证明之前步骤的像素状态。 |

自编程序可以定时读取心跳和新增页，读完立即释放文件，将消费进度保存在会话目录外。遇到缺页先重试，避免跳页。PJSR 可用 `new PIMoniterBridge().launchInterface()` 打开面板，开始和停止由面板控制。

需要后续可视化时，在开发版目录用 `node bridge/live.mjs list` 列出会话，用 `node bridge/live.mjs --check SESSION` 离线检查。另开终端执行 `node local.mjs`，用 `node bridge/live.mjs once SESSION` 导入已有会话，或用 `watch` 跟踪正在运行的纯 Bridge 会话。完整版已自动同步的会话不要重复启动监听。

只记录 PI 历史可见的内容。无历史的全局操作、中间像素和缺失的脚本无法保证还原。请另外保存原图和工程。发生本机读写错误时，检查剩余空间、目录权限和图窗状态，保留已有记录，再开始新会话。
