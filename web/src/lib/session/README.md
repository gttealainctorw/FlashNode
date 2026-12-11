# Session layer (`lib/session`)

One browser tab can hold several ESP boards. Each board is a `Session`; the `SessionManager` owns the list and
the "active" board. Everything that talks to a board (flash, monitor, MicroPython REPL, Improv, deep flash test,
classroom queue) goes through a session so two tasks never use the same port at once.

Pure TypeScript, no DOM, no Svelte: it runs under vitest with the `SimulatedDriver`. The reactive facade used by
the UI lives in `src/state/sessions.svelte.ts` (`board`, `manager`).

```
SessionManager ──owns──▶ Session ──uses──▶ SessionDriver
  add / connect /           lock (SessionLock)    WebSerialDriver  (esptool-js, Web Serial)
  connectSimulated /        log, events           SimulatedDriver  ("Modo demostración", tests)
  setActive / remove
```

## Using a board

```ts
const session = manager.active;            // Session | undefined
session.info;                              // SessionInfo | undefined (chipName, mac, flashBytes, psramMB, simulated, ...)
session.status;                            // 'connecting' | 'connected' | 'error' | 'lost' | 'closed'
session.phase;                             // same vocabulary as the 3D stage (StagePhase)
session.busy;                              // BusyInfo | undefined: who holds the board right now
session.subscribe((e) => ...);             // SessionEvent stream: status, phase, progress, log, busy, info, lost
```

### `withLoader(fn, opts?)` – bootloader access (esptool-js)

For anything that reads or writes flash: flashing, backup, read-back, the deep flash test (Agent D).

```ts
await session.withLoader(async (loader, { signal, log }) => {
  const id = await loader.readFlashId();
  const bytes = await loader.readFlash(0, 0x10000, (f) => { if (signal.aborted) throw new Error('stop'); });
  await loader.hardReset();
}, { owner: 'flashtest' });
```

`LoaderApi`: `info`, `baud`, `flash(parts, {eraseAll, baud}, hooks)`, `readFlash`, `readFlashId`, `hardReset`, and
`esp` (the raw `ESPLoader`, real boards only, typed `unknown`; cast it where you need it).

### `withRaw(fn, opts?)` – plain serial (monitor, REPL, Improv)

`fn` receives a `RawChannel`, which **implements the shared `ByteChannel` contract exactly** (`lib/contracts.ts`):

| member | meaning |
| --- | --- |
| `write(data: Uint8Array)` | also accepts a `string` (UTF-8) as a convenience |
| `read(timeoutMs)` | next chunk or `null` on timeout. Never throws on timeout; aborting returns `null` |
| `hardReset?()` | pulses EN into normal boot |
| `signal` | aborted by `session.cancel()`, preemption, or when the board is lost |

Extras: `onData(listener)` (push API used by the monitor), `setSignals({dataTerminalReady, requestToSend})`,
`baud`, `closed` (resolves `{lost}`).

So a `lib/mpy` REPL client can take a `ByteChannel` and be tested without any session:

```ts
await session.withRaw((port) => new MicroPythonRepl(port).run('print(1)'), { owner: 'repl', baud: 115200 });
```

### Lock semantics (`SessionLock`)

* One holder per session, FIFO queue. `kind` is `loader` or `raw`.
* `wait: true` (default) queues behind the current holder; `wait: false` rejects with `BusyError` immediately.
* **Preemptible holders**: the serial monitor and an idle REPL register with `preemptible: true`. A new request
  with `preempt: true` (default) aborts their `signal` and waits for them to release. A flash therefore stops the
  monitor by itself, and the monitor controller (`state/monitor.svelte.ts`) resumes it afterwards if the user
  wants. Non-preemptible holders (flash, backup, deep test) are never interrupted; the newcomer waits or gets
  `BusyError`.
* `session.cancel()` aborts the current task's `signal`. Long loops must check `ctx.signal`, and throwing from a
  progress callback aborts the esptool-js write (that is how Stop leaves the board safe: the stub is reset).
* `session.close()` drops queued tasks (`SessionError('closed')`) and releases the port.
* A USB unplug calls `markLost()`: status `lost`, the signal aborts, queued tasks reject.

### `session.flash(parts, { eraseAll, baud, backup?, onBackup? })`

Runs the whole job under the lock (owner `flash`): connect, optional full-flash backup (`onBackup(bytes, info)`;
file name helper `backupFileName` in `lib/report.ts`), erase, write with progress, verify, reset. Returns
`FlashResult { ok, cancelled, baud, durationMs, error?, backupBytes? }`. On a failure at a fast baud it retries
at 115200 automatically (`fallbackBaud` in `lib/baud.ts`); `result.baud` tells which speed actually ran.
Cancelling resolves with `cancelled: true` (it does not throw).

## Manager

```ts
manager.connect({ baud })                 // opens the browser port chooser (user gesture needed), adds + detects
manager.connectSimulated({ chip: 'esp32s3', failure: 'midway' })   // "Modo demostración"
manager.add(driver)                       // any SessionDriver (used by tests)
manager.setActive(id); manager.remove(id); manager.dispose();
manager.watchPorts(true)                  // reacts to navigator.serial connect/disconnect
manager.sessions; manager.active; manager.subscribe((e) => ...)   // 'sessions' | 'active' | 'session'
```

### Mapping to `FlashTarget` (Agent E, `lib/fleet`)

`FlashTarget` in `lib/contracts.ts` is `{ id, label, chip, mac }`. The shell maps it from a session:

```ts
const target = (s: Session): FlashTarget => ({ id: s.id, label: s.portLabel, chip: s.info?.chipName, mac: s.info?.mac });
```

and executes a plan by calling `manager.sessions.find((s) => s.id === target.id).flash(...)` or `withLoader`.
Because every call is queued by the per-session lock, running the same recipe on N boards in parallel is safe.

## Simulated board ("Modo demostración", `?demo=esp32s3`)

`SimulatedDriver` implements the same contract with no hardware: `DEMO_CHIPS` (see `DEMO_CHIP_NAMES`),
a fake flash with `writtenRegions`, progress speeds, and failures (`'connect' | 'midway' | 'verify' | 'fast-baud'`).
Fixtures are demo data, not measured hardware values.

**Device responder hook (raw REPL emulation, Agent C).** Either pass `simulateRawExchange` in the options or call
`driver.setDeviceResponder(fn)` later:

```ts
const driver = new SimulatedDriver({
  simulateRawExchange: (input, reply) => {
    if (input.includes(0x03)) { reply('>>> '); return true; }   // handled
    return false;                                              // fall back to the built-in echo + tiny prompt
  },
});
```

`input` is every chunk written through `RawChannel.write`; `reply` pushes bytes (or text) to whoever `read`s the
channel. `driver.simulateUnplug()` triggers the lost-board path.

## Tests

`session.test.ts` covers detect, flash, the 115200 fallback, cancel, backup, lock and preemption, the
`ByteChannel` contract, the responder hook and a manager with several boards. `lock.test.ts`, `progress.test.ts`
and `rawChannel.test.ts` cover the pieces. Use `new SimulatedDriver({ speed: 50, sleep: async () => undefined })` so
nothing waits in real time.
