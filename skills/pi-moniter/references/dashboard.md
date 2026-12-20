# Local dashboard

Read `$HOME/.pi-moniter/local/port.txt` if present, otherwise use 8796. The numeric IPv4 loopback URL is `http://127.0.0.1:PORT/`. A working `/health` endpoint identifies the local service. Get `/api/state?job=TASK` to inspect the job, version, process IDs, events, bridge and pairs. Never copy credentials from the writer configuration. Do not publish a session or use a tunnel.

```powershell
$base = Join-Path $HOME '.pi-moniter/modules/PIMoniterBridge'
$node = Join-Path $base 'runtime/node.exe'
$cli = Join-Path $base 'app/pi.mjs'
& $node $cli status
```

If stopped, use Open Dashboard or run `& $node $cli open` in a dedicated terminal. The developer checkout uses `node pi.mjs`. Start a new job only if needed. Adapt this example one event at a time to actual work.

```powershell
& $node $cli start study 'RGB study'
& $node $cli step study 20 'Inspection' 'Verified registration'
& $node $cli image study base 'Input' ./base.jpg
& $node $cli image study v1_final 'v1 final' ./result.jpg 'base=Curves'
& $node $cli compare study changes 'Before and after' base v1_final
& $node $cli finish study 'Output checked'
& $node $cli status study
```

Use `fail TASK MESSAGE` on a real interruption. After a transport failure, inspect status and use `flush` for queued events before resubmitting. Avoid reusing IDs. Link to `/?job=TASK#graph`, `/?job=TASK&call=ID#process` or `/?job=TASK#compare`.

## Evidence

- Publish reviewed JPEG or PNG previews up to 2 MiB and 2400 pixels on the long edge. Use at most 16 verified parent links per image. Prefer corresponding fields and crops for comparisons. Avoid sharing coordinates, paths or private notes.
- A final preview can be linked automatically to a matching sibling XISF. File mappings are local. Use the original only for confirmed matching versions. Imported diagrams do not include original images.
- Native Start already runs the sync helper. From a source checkout, `node bridge/live.mjs list` lists local sessions. `--check SESSION` validates pages without submitting them. Use `once SESSION TASK` or `watch SESSION TASK` only for an authorized session with no active writer.
- A controlled PJSR recording uses `bridge/src/process-log.jsh` and `node sync-processes.mjs TASK DIRECTORY --watch`. Never replay an operation to manufacture a historical entry. For documented historical calls use `process TASK FILE` with one local JSON per call.

```json
{
  "id": "call1", "process": "CurvesTransformation", "source": "archive",
  "target": "RGB", "inputs": ["base"], "output": "RGB",
  "params": "Luminance curve", "status": "done",
  "mask": {"name":"Lum","enabled":true,"inverted":false,"method":"Extracted CIE L*"},
  "preview": "result.jpg"
}
```

Replace examples with measured values. Optional `details` holds structured settings, `durationMs` is elapsed milliseconds and `at` is verified ISO time. Preview paths are relative to the record file. Set `mask` to null only for known absence. Omit it if unknown. Capture actual source only with permission. Report missing source instead of rebuilding it from a summary.
