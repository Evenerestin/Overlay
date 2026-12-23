import { type ChildProcessWithoutNullStreams, spawn } from 'child_process'
import { app, BrowserWindow } from 'electron'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import log from './logger'

// Injected once from index.ts at startup — avoids a circular import between
// index.ts (which owns the overlay BrowserWindow) and this module (which
// both index.ts and ipcHandlers.ts need to depend on one-way).
let getOverlayWindow: (() => BrowserWindow | null) | null = null

export function setOverlayWindowGetter(getter: () => BrowserWindow | null): void {
  getOverlayWindow = getter
}

// Returns the decimal HWND strings of our own app windows (dashboard +
// overlay). Auto-paste must never treat one of these as the "previously
// focused" window — restoring focus to ourselves and pasting there does
// nothing useful (and is exactly what happens when the overlay is opened
// while the dashboard, rather than the real target app, is focused).
let getOwnWindowHandles: (() => string[]) | null = null

export function setOwnWindowHandlesGetter(getter: () => string[]): void {
  getOwnWindowHandles = getter
}

// Decimal HWND of whatever window was focused right before the overlay was
// shown, captured by captureForegroundWindow(). Only ever interpolated into
// a PowerShell command after being validated as digits-only.
let lastFocusedHandle: string | null = null

const WIN32_TYPE_DEF = `
using System;
using System.Runtime.InteropServices;
public class OverlayWin32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, UIntPtr pvParam, uint fWinIni);

  // SPI_SETFOREGROUNDLOCKTIMEOUT = 0x2001. Windows normally refuses
  // SetForegroundWindow from a process that hasn't just received user
  // input (the "foreground lock"), which is exactly why the very first
  // auto-paste after launch failed for a full second while later ones
  // worked. Setting the lock timeout to 0 removes that refusal so even the
  // cold first focus-restore is honored.
  public static void DisableForegroundLock() {
    SystemParametersInfo(0x2001, 0, UIntPtr.Zero, 0);
  }
}
`

// SendKeys posts messages to a window's message queue, which Chromium-based
// apps (Discord included) frequently don't treat as genuine input for
// security-sensitive operations like paste, even when correctly focused.
// SendInput injects at the hardware-input level instead — indistinguishable
// from a real keypress — which Chromium's input pipeline reliably picks up.
const INPUT_TYPE_DEF = `
using System;
using System.Runtime.InteropServices;

public class OverlayInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct HARDWAREINPUT {
    public uint uMsg;
    public ushort wParamL;
    public ushort wParamH;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [DllImport("user32.dll", SetLastError = true)]
  public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const ushort VK_CONTROL = 0x11;
  const ushort VK_V = 0x56;

  public static uint SendCtrlV() {
    INPUT[] inputs = new INPUT[4];

    inputs[0].type = INPUT_KEYBOARD;
    inputs[0].U.ki.wVk = VK_CONTROL;

    inputs[1].type = INPUT_KEYBOARD;
    inputs[1].U.ki.wVk = VK_V;

    inputs[2].type = INPUT_KEYBOARD;
    inputs[2].U.ki.wVk = VK_V;
    inputs[2].U.ki.dwFlags = KEYEVENTF_KEYUP;

    inputs[3].type = INPUT_KEYBOARD;
    inputs[3].U.ki.wVk = VK_CONTROL;
    inputs[3].U.ki.dwFlags = KEYEVENTF_KEYUP;

    return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
}
`

const OK_PREFIX = '###OK###'
const ERR_PREFIX = '###ERR###'
const INIT_ERR_PREFIX = '###INIT_ERR###'
const READY_MARKER = '###READY###'
const COMMAND_TIMEOUT_MS = 5000
const READY_TIMEOUT_MS = 10000

// The host script pre-compiles the Add-Type C# definitions once and then
// idles in a read loop, executing one line of PowerShell per stdin line and
// echoing a marker-prefixed result to stdout. This trades a small amount of
// long-lived process/IPC bookkeeping for avoiding a fresh powershell.exe
// spawn + C# JIT-compile (the actual source of the "clunky" paste delay) on
// every single send-gif call.
const HOST_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type @"${WIN32_TYPE_DEF}"@
  Add-Type @"${INPUT_TYPE_DEF}"@
  Add-Type -AssemblyName System.Windows.Forms
  [OverlayWin32]::DisableForegroundLock()
} catch {
  Write-Output "${INIT_ERR_PREFIX}$($_.Exception.Message)"
  exit 1
}

Write-Output "${READY_MARKER}"
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq '') { continue }
  try {
    $result = Invoke-Expression $line
    Write-Output "${OK_PREFIX}$result"
  } catch {
    $msg = ($_.Exception.Message -replace "\`r", ' ') -replace "\`n", ' '
    Write-Output "${ERR_PREFIX}$msg"
  }
  [Console]::Out.Flush()
}
`

interface PendingCommand {
  resolve: (value: string) => void
  reject: (error: Error) => void
  timeout: NodeJS.Timeout
}

let hostProcess: ChildProcessWithoutNullStreams | null = null
let hostStarting: Promise<ChildProcessWithoutNullStreams> | null = null
let stdoutBuffer = ''
const pendingCommands: PendingCommand[] = []

function killHost(reason: Error): void {
  const proc = hostProcess
  hostProcess = null
  stdoutBuffer = ''

  while (pendingCommands.length > 0) {
    const pending = pendingCommands.shift()
    if (pending) {
      clearTimeout(pending.timeout)
      pending.reject(reason)
    }
  }

  if (proc && !proc.killed) {
    proc.kill()
  }
}

function handleStdoutData(chunk: Buffer): void {
  stdoutBuffer += chunk.toString('utf8')
  const lines = stdoutBuffer.split('\n')
  stdoutBuffer = lines.pop() ?? ''

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '')
    if (!line.startsWith(OK_PREFIX) && !line.startsWith(ERR_PREFIX)) continue

    const pending = pendingCommands.shift()
    if (!pending) continue

    clearTimeout(pending.timeout)
    if (line.startsWith(OK_PREFIX)) {
      pending.resolve(line.slice(OK_PREFIX.length))
    } else {
      pending.reject(new Error(line.slice(ERR_PREFIX.length)))
    }
  }
}

async function startHost(): Promise<ChildProcessWithoutNullStreams> {
  const scriptPath = join(app.getPath('temp'), 'overlay-paste-host.ps1')
  await writeFile(scriptPath, HOST_SCRIPT, 'utf8')

  const proc = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-File', scriptPath],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
  )

  let stderrOutput = ''
  proc.stderr.on('data', (chunk: Buffer) => {
    stderrOutput += chunk.toString('utf8')
  })

  const ready = new Promise<void>((resolve, reject) => {
    const readyTimeout = setTimeout(() => {
      reject(new Error('PowerShell paste host did not become ready in time'))
    }, READY_TIMEOUT_MS)

    const onReadyData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8')
      if (text.includes(INIT_ERR_PREFIX)) {
        clearTimeout(readyTimeout)
        proc.stdout.off('data', onReadyData)
        const message = text.slice(text.indexOf(INIT_ERR_PREFIX) + INIT_ERR_PREFIX.length).trim()
        reject(new Error(`PowerShell paste host failed to initialize: ${message}`))
        return
      }
      if (text.includes(READY_MARKER)) {
        clearTimeout(readyTimeout)
        proc.stdout.off('data', onReadyData)
        resolve()
      }
    }

    proc.stdout.on('data', onReadyData)
    proc.once('error', (error) => {
      clearTimeout(readyTimeout)
      reject(error)
    })
    proc.once('exit', (code) => {
      clearTimeout(readyTimeout)
      reject(new Error(`PowerShell paste host exited early (code ${code}): ${stderrOutput}`))
    })
  })

  try {
    await ready
  } catch (error) {
    if (!proc.killed) proc.kill()
    throw error
  }

  proc.stdout.on('data', handleStdoutData)
  proc.once('exit', (code) => {
    killHost(new Error(`PowerShell paste host exited (code ${code}): ${stderrOutput}`))
  })
  proc.once('error', (error) => {
    killHost(error)
  })

  hostProcess = proc
  return proc
}

async function ensureHost(): Promise<ChildProcessWithoutNullStreams> {
  if (hostProcess) return hostProcess
  if (!hostStarting) {
    hostStarting = startHost().finally(() => {
      hostStarting = null
    })
  }
  return hostStarting
}

async function sendCommand(script: string): Promise<string> {
  const proc = await ensureHost()

  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      killHost(new Error('PowerShell paste host command timed out'))
    }, COMMAND_TIMEOUT_MS)

    pendingCommands.push({ resolve, reject, timeout })
    proc.stdin.write(script + '\n', (error) => {
      if (error) {
        const index = pendingCommands.findIndex((p) => p.timeout === timeout)
        if (index !== -1) pendingCommands.splice(index, 1)
        clearTimeout(timeout)
        reject(error)
      }
    })
  })
}

/** Kills the persistent PowerShell host, if running. Call on app quit. */
export function stopPowerShellHost(): void {
  killHost(new Error('PowerShell paste host was stopped'))
}

/**
 * Records the OS foreground window so a later pasteToLastFocusedWindow() can
 * restore focus to it. Must be awaited by the caller *before* the overlay
 * window shows/focuses itself, otherwise the overlay's own window would be
 * captured instead of whatever was focused before it opened. Now that the
 * PowerShell host is persistent (types already compiled), this resolves in
 * low single-digit milliseconds instead of racing a fresh process spawn.
 */
export async function captureForegroundWindow(): Promise<void> {
  if (process.platform !== 'win32') return

  try {
    const handle = (await sendCommand('[OverlayWin32]::GetForegroundWindow().ToInt64()')).trim()
    if (!/^\d+$/.test(handle)) {
      log.warn('[pasteAutomation] Foreground window handle was not numeric:', handle)
      return
    }

    const ownHandles = getOwnWindowHandles?.() ?? []
    if (ownHandles.includes(handle)) {
      // The overlay was opened while one of our own windows was focused —
      // keep whatever real external target we last captured instead of
      // clobbering it with our own window (which auto-paste can't paste into).
      log.warn(
        `[pasteAutomation] Foreground window ${handle} is one of our own app windows (${ownHandles.join(', ')}); keeping previous target ${lastFocusedHandle ?? 'none'}`
      )
      return
    }

    lastFocusedHandle = handle
    log.info('[pasteAutomation] Captured foreground window handle:', handle)
  } catch (error) {
    log.error('[pasteAutomation] Failed to capture foreground window:', error)
  }
}

/**
 * Hides the overlay, restores focus to the window captured by
 * captureForegroundWindow(), and simulates Ctrl+V. Best-effort: any failure
 * just means the GIF stays on the clipboard for the user to paste manually,
 * which is the app's existing baseline behavior.
 */
export async function pasteToLastFocusedWindow(): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Auto-paste is only supported on Windows' }
  }

  const overlayWindow = getOverlayWindow?.()
  if (!overlayWindow || !overlayWindow.isVisible()) {
    log.warn('[pasteAutomation] Skipping auto-paste: overlay is not the active sender')
    return { ok: false, error: 'Overlay is not the active sender' }
  }

  if (!lastFocusedHandle) {
    log.warn('[pasteAutomation] Skipping auto-paste: no previously-focused window was captured')
    return { ok: false, error: 'No previously-focused window was captured' }
  }

  log.info('[pasteAutomation] Restoring focus to handle:', lastFocusedHandle)

  // Crucially we do NOT hide the overlay before restoring focus. Windows only
  // lets a process change the foreground window if it (or a thread it is
  // attached to) currently owns the foreground — and right now the overlay,
  // owned by our main process, IS the foreground window. The PowerShell host
  // attaches to the overlay's input thread to inherit that privilege, then
  // SetForegroundWindow(target) succeeds. If we hid the overlay first, our
  // process would no longer own the foreground and the (idle, startup-spawned)
  // host would be refused — which is exactly why paste silently failed after
  // the move to a persistent host. The overlay is hidden afterward instead.
  //
  // We poll GetForegroundWindow until it actually equals the target (or a cap
  // elapses) before sending Ctrl+V, so the cold first switch after launch (which
  // takes longer than later warm ones) isn't missed by a too-short fixed sleep.
  const overlayHandle = overlayWindow.getNativeWindowHandle().readBigUInt64LE(0).toString()
  const targetPtr = `[IntPtr]${lastFocusedHandle}`
  const script = [
    '$curThread = [OverlayWin32]::GetCurrentThreadId()',
    // Attach to the overlay's own thread (the current foreground owner) to
    // inherit foreground-change rights, not to whatever GetForegroundWindow
    // happens to report.
    '$procId = 0',
    `$fgThread = [OverlayWin32]::GetWindowThreadProcessId([IntPtr]${overlayHandle}, [ref]$procId)`,
    'if ($fgThread -ne $curThread) { [OverlayWin32]::AttachThreadInput($curThread, $fgThread, $true) | Out-Null }',
    `[OverlayWin32]::SetForegroundWindow(${targetPtr}) | Out-Null`,
    'if ($fgThread -ne $curThread) { [OverlayWin32]::AttachThreadInput($curThread, $fgThread, $false) | Out-Null }',
    '$deadline = [DateTime]::Now.AddMilliseconds(1000)',
    '$landed = $false',
    `while ([DateTime]::Now -lt $deadline) { if ([OverlayWin32]::GetForegroundWindow() -eq ${targetPtr}) { $landed = $true; break }; Start-Sleep -Milliseconds 20 }`,
    // Small settle even after focus is confirmed — the window is foreground
    // but its input queue may need a beat before it accepts injected keys.
    'Start-Sleep -Milliseconds 40',
    '[OverlayInput]::SendCtrlV() | Out-Null',
    // Report both whether the target landed and what actually ended up
    // foreground, so a failure log pinpoints where focus really went.
    '$actual = [OverlayWin32]::GetForegroundWindow().ToInt64()',
    '"landed=$landed actual=$actual"'
  ].join('; ')

  try {
    const result = await sendCommand(script)
    if (!result.trim().startsWith('landed=True')) {
      log.warn('[pasteAutomation] Target never confirmed foreground before paste:', result.trim())
    }
    // Hide only now that focus has moved to the target (or we've given up),
    // so the overlay's foreground ownership was available for the switch above.
    overlayWindow.hide()
    return { ok: true }
  } catch (error) {
    // Ensure the overlay doesn't stay stuck visible if the paste command threw.
    overlayWindow.hide()
    const message = error instanceof Error ? error.message : String(error)
    log.error('[pasteAutomation] Failed to paste to previous window:', message)
    return { ok: false, error: message }
  }
}

/**
 * Puts an actual file (not a decoded bitmap) on the clipboard, the same way
 * copying a file in Explorer does — so pasting into Discord (or anywhere
 * else) attaches/uploads the original file, preserving GIF animation.
 *
 * Electron's `nativeImage`/`clipboard.writeImage()` cannot be used for this:
 * nativeImage only reliably decodes PNG/JPEG, so it returns an empty image
 * for GIFs, and even when it doesn't, writeImage() copies a static decoded
 * bitmap rather than the source file — animation would be lost either way.
 * .NET's Clipboard.SetFileDropList is the correct API for a real file-drop
 * clipboard entry, which requires an STA apartment — the persistent host is
 * started with -STA for exactly this reason.
 */
export async function copyFileToClipboard(
  filePath: string
): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Not supported on this platform' }
  }

  if (/[\r\n\0]/.test(filePath)) {
    return { ok: false, error: 'Invalid file path' }
  }

  // Never interpolate the raw path into PowerShell source: pass it as base64
  // (only [A-Za-z0-9+/=], so it can't break out of the string literal) and
  // decode it inside the script.
  const b64Path = Buffer.from(filePath, 'utf8').toString('base64')

  const script = [
    '$files = New-Object System.Collections.Specialized.StringCollection',
    `$p = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Path}'))`,
    '$files.Add($p) | Out-Null',
    '[System.Windows.Forms.Clipboard]::SetFileDropList($files)'
  ].join('; ')

  try {
    await sendCommand(script)
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log.error('[pasteAutomation] Failed to copy file to clipboard:', message)
    return { ok: false, error: message }
  }
}
