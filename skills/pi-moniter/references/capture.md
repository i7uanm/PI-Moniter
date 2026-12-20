# Local capture records

The default root is `$HOME/.pi-moniter/capture`. One Start creates one `pi-INSTANCE-PID-UNIXMS` subfolder. The reader accepts a specific `-CaptureRoot` for copied sessions. Run it once per check. The caller owns the cursor and can re-run with `-After`.

- `heartbeat.json` reports `state`, `count` (committed pages), `missed`, `instance` and `pid`. A native pulse older than 60 seconds may indicate blocking PI work or disconnection. Manual snapshots do not provide a continuous pulse.
- Read committed `e00000001.json` and later pages by sequence. Ignore temporary files. A page may contain no calls or several. Keep separate cursors for each `track` and remember renames and closures. A reused view name is not proof of continuity.
- A baseline binds existing history. For a new view, `initial` may describe its creator. `steps` lists newly observed history entries. Check `hasMore`, `truncated`, `replaced`, `historyKeys` and `warnings` before counting calls. Compare common prefixes when a branch changes. Use `bridge/live.mjs --check SESSION` from a developer checkout for the project's history reconciliation.
- `steps[].mask` is historical evidence. Null denotes known absence. Missing means unknown. `currentMask` and `-mask.jpg` only describe the capture-time attachment. Lineage can be partial. The matching JPEG represents the current output, never a substitute for intermediate steps.
- `steps[].code.instance` holds serialized settings. `code.script` holds available entry text. A disk file may have changed. An unrecorded action cannot be reconstructed from its appearance. Never ingest full code into unrelated logs.
