// Launch Microsoft Edge headless with an isolated temporary profile and remote debugging.
// This is test tooling: only the synthetic harness uses it. No system input / no existing profile.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CdpConnection } from './cdp.mjs'

export const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

export async function waitFor(predicate, { timeoutMs = 10000, intervalMs = 100, label = 'condition' } = {}) {
  const started = Date.now()
  let lastError = null
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await predicate()
      if (value) return value
    } catch (error) { lastError = error }
    await sleep(intervalMs)
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? ' (' + lastError.message + ')' : ''}`)
}

export function findEdge(explicit) {
  const candidates = [
    explicit,
    process.env.EDGE_PATH,
    process.env.CHROME_PATH,
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return candidate } catch {}
  }
  throw new Error('找不到 Edge/Chrome 可执行文件；可用环境变量 EDGE_PATH 指定 msedge.exe 的完整路径。')
}

function killTree(pid) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 })
    else try { process.kill(pid, 'SIGKILL') } catch {}
  } catch {}
}

export async function launchEdge({ executablePath, profileDir, width = 1440, height = 1000, headless = true } = {}) {
  const exe = findEdge(executablePath)
  const profile = profileDir || fs.mkdtempSync(path.join(os.tmpdir(), 'classroom-v090-edge-'))
  fs.mkdirSync(profile, { recursive: true })
  const args = [
    headless ? '--headless=new' : '--headless',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    '--disable-features=msEdgeFirstRunExperience,msEdgeSidebar,msEdgeCopilot,Translate',
    '--disable-popup-blocking',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    'about:blank',
  ]
  const child = spawn(exe, args, { stdio: 'ignore', windowsHide: true, detached: false })
  let exit = null
  child.on('exit', (code, signal) => { exit = { code, signal } })
  let cdp = null
  try {
    const port = await waitFor(() => {
      if (exit) throw new Error(`Edge exited before DevTools was ready (code ${exit.code}, signal ${exit.signal})`)
      const active = path.join(profile, 'DevToolsActivePort')
      if (!fs.existsSync(active)) return false
      const first = fs.readFileSync(active, 'utf8').split(/\r?\n/)[0].trim()
      return first && /^\d+$/.test(first) ? Number(first) : false
    }, { timeoutMs: 20000, intervalMs: 150, label: 'Edge DevToolsActivePort' })
    let version = null
    await waitFor(async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`)
        if (!response.ok) return false
        version = await response.json()
        return Boolean(version.webSocketDebuggerUrl)
      } catch { return false }
    }, { timeoutMs: 10000, intervalMs: 120, label: 'Edge /json/version' })
    cdp = await CdpConnection.connect(version.webSocketDebuggerUrl)
    return {
      executablePath: exe,
      profileDir: profile,
      port,
      pid: child.pid,
      child,
      cdp,
      isStartingProfile: true,
      async close() {
        let closed = false
        try {
          if (cdp && !cdp.closed) { await Promise.race([cdp.send('Browser.close', {}, null, 4000).catch(() => {}), sleep(4200)]) }
          closed = true
        } catch {}
        try { cdp && cdp.close() } catch {}
        const deadline = Date.now() + 3000
        while (!exit && Date.now() < deadline) await sleep(80)
        if (!exit) killTree(child.pid)
        // A second wait so taskkill can reap the process tree before removing the profile.
        await sleep(200)
        try { if (process.platform === 'win32' || process.platform === 'linux') fs.rmSync(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }) } catch {}
      },
    }
  } catch (error) {
    try { cdp && cdp.close() } catch {}
    if (!exit) killTree(child.pid)
    await sleep(150)
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }) } catch {}
    throw error
  }
}
