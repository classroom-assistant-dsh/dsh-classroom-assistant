// A tiny page driver over the project-local CDP connection. No dependencies beyond Node built-ins.
import fs from 'node:fs'
import path from 'node:path'
import { waitFor, sleep } from './browser.mjs'

export class PageSession {
  constructor(cdp, { sessionId, targetId, origin, outputDir, width = 1440, height = 1000 } = {}) {
    this.cdp = cdp
    this.sessionId = sessionId
    this.targetId = targetId
    this.origin = origin
    this.outputDir = outputDir
    this.width = width
    this.height = height
    this.consoleEvents = []
    this.pageErrors = []
    this.logEntries = []
    this.requests = []
    this.failedRequests = []
    this.blockedRequests = []
    this._unsubscribe = null
    this.dialogs = []
  }

  send(method, params = {}, timeoutMs = 30000) {
    return this.cdp.send(method, params, this.sessionId, timeoutMs)
  }

  static async open(cdp, { url, width = 1440, height = 1000, outputDir = null } = {}) {
    const created = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const attached = await cdp.send('Target.attachToTarget', { targetId: created.targetId, flatten: true })
    const origin = new URL(url).origin
    const page = new PageSession(cdp, { sessionId: attached.sessionId, targetId: created.targetId, origin, outputDir, width, height })
    page._unsubscribe = cdp.onEvent((message) => page.#handleEvent(message))
    await page.send('Page.enable')
    await page.send('Runtime.enable')
    await page.send('Network.enable')
    await page.send('Log.enable')
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__v090EvalErrors = [];
        window.addEventListener('error', e => window.__v090EvalErrors.push(String(e.message || e.error || 'error')));
        window.addEventListener('unhandledrejection', e => window.__v090EvalErrors.push('unhandledrejection: ' + String(e.reason && e.reason.message || e.reason || '')));
      })();`,
    })
    // Hard block the real classroom service port in case a stale/edited bundle ever used an absolute URL.
    // The mock server is on an ephemeral port; everything relative stays on that mock origin.
    await page.send('Network.setBlockedURLs', { urls: ['*://127.0.0.1:59769/*', '*://localhost:59769/*', '*://[::1]:59769/*'] })
    if (outputDir) fs.mkdirSync(outputDir, { recursive: true })
    await page.goto(url)
    return page
  }

  #handleEvent(message) {
    const { method, params } = message
    if (method === 'Runtime.consoleAPICalled') {
      const text = (params.args || []).map(arg => arg.value !== undefined ? String(arg.value) : (arg.description || arg.type || '')).join(' ')
      this.consoleEvents.push({ type: params.type, text, at: Date.now() })
    } else if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails || {}
      this.pageErrors.push({ text: details.exception?.description || details.text || 'exception', at: Date.now() })
    } else if (method === 'Log.entryAdded') {
      const entry = params.entry || {}
      this.logEntries.push({ level: entry.level, text: entry.text, url: entry.url, at: Date.now() })
    } else if (method === 'Network.requestWillBeSent') {
      const req = params.request || {}
      this.requests.push({ url: req.url, method: req.method, resourceType: params.type, at: Date.now() })
    } else if (method === 'Network.loadingFailed') {
      const failed = { errorText: params.errorText, blockedReason: params.blockedReason, type: params.type, canceled: params.canceled }
      this.failedRequests.push(failed)
    } else if (method === 'Network.requestWillBeSentExtraInfo' || method === 'Network.responseReceived') {
      // no-op: request URLs and failures are enough for isolation evidence
    } else if (method === 'Page.javascriptDialogOpening') {
      this.dialogs.push(params)
      this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
    }
  }

  async goto(url, { waitMs = 15000 } = {}) {
    const loaded = this.#waitForEvent('Page.loadEventFired', 1200).catch(() => null)
    await this.send('Page.navigate', { url })
    await loaded
    await waitFor(async () => await this.eval('document.readyState') === 'complete', { timeoutMs: waitMs, intervalMs: 100, label: 'document.readyState complete' })
  }

  #waitForEvent(method, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error(`Event ${method} timed out`)) }, timeoutMs)
      const off = this.cdp.onEvent((message) => {
        if (message.method === method && message.sessionId === this.sessionId) { clearTimeout(timer); off(); resolve(message.params) }
      })
    })
  }

  async eval(expression) {
    const response = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (response.exceptionDetails) {
      const details = response.exceptionDetails
      const description = details.exception?.description || details.text || JSON.stringify(details)
      throw new Error(`Page evaluation failed: ${description}`)
    }
    return response.result?.value
  }

  async call(fnSource, ...args) {
    const serialized = args.map(arg => JSON.stringify(arg)).join(',')
    return await this.eval(`(${fnSource})(${serialized})`)
  }

  async waitFor(expression, { timeoutMs = 8000, intervalMs = 100, label = null } = {}) {
    return await waitFor(async () => await this.eval(`Boolean(${expression})`), { timeoutMs, intervalMs, label: label || expression.slice(0, 120) })
  }

  async sleep(ms) { await sleep(ms) }

  async text(selector) {
    return await this.call(`(sel) => { const el = document.querySelector(sel); return el ? (el.innerText || el.textContent || '') : '' }`, selector)
  }

  async exists(selector) { return await this.call(`(sel) => Boolean(document.querySelector(sel))`, selector) }
  async count(selector) { return await this.call(`(sel) => document.querySelectorAll(sel).length`, selector) }

  async click(selector) {
    const ok = await this.call(`(sel) => {
      const el = document.querySelector(sel)
      if (!el) return 'missing-selector'
      if (el.disabled) return 'disabled'
      el.click()
      return 'clicked'
    }`, selector)
    if (ok !== 'clicked') throw new Error(`Cannot click ${selector}: ${ok}`)
  }

  async clickOrThrow(selector) { return await this.click(selector) }

  async clickText(text, { selector = 'button', exact = false } = {}) {
    const result = await this.call(`({ text, selector, exact }) => {
      const els = [...document.querySelectorAll(selector)].filter(el => el.offsetParent !== null || el.getClientRects().length)
      const norm = s => String(s || '').replace(/\\s+/g, ' ').trim()
      const target = els.find(el => exact ? norm(el.innerText || el.textContent) === norm(text) : norm(el.innerText || el.textContent).includes(norm(text)))
      if (!target) return 'missing'
      if (target.disabled) return 'disabled'
      target.click()
      return 'clicked'
    }`, { text, selector, exact })
    if (result !== 'clicked') throw new Error(`Cannot click text "${text}" (${selector}): ${result}`)
  }

  async setValue(selector, value) {
    const result = await this.call(`({ sel, value }) => {
      const el = document.querySelector(sel)
      if (!el) return 'missing'
      if (el.disabled || el.readOnly) return 'not-editable'
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      if (setter) setter.call(el, value); else el.value = value
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
      return 'set'
    }`, { sel: selector, value: String(value) })
    if (result !== 'set') throw new Error(`Cannot set ${selector}: ${result}`)
  }

  async check(selector) {
    const result = await this.call(`(sel) => {
      const el = document.querySelector(sel)
      if (!el) return 'missing'
      if (el.checked) return 'already-checked'
      el.click()
      return el.checked ? 'checked' : 'not-checked'
    }`, selector)
    if (!['checked', 'already-checked'].includes(result)) throw new Error(`Cannot check ${selector}: ${result}`)
  }

  async uncheck(selector) {
    const result = await this.call(`(sel) => {
      const el = document.querySelector(sel)
      if (!el) return 'missing'
      if (!el.checked) return 'already-unchecked'
      el.click()
      return el.checked ? 'still-checked' : 'unchecked'
    }`, selector)
    if (!['unchecked', 'already-unchecked'].includes(result)) throw new Error(`Cannot uncheck ${selector}: ${result}`)
  }

  async resize(width, height) {
    this.width = width
    this.height = height
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await this.sleep(180)
  }

  async screenshot(name) {
    if (!this.outputDir) return null
    const result = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
    const file = path.join(this.outputDir, `${name}.png`)
    fs.mkdirSync(this.outputDir, { recursive: true })
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
    return file
  }

  pageErrorSummary() {
    return { exceptions: this.pageErrors, evalErrors: this.pageErrors, logErrors: this.logEntries.filter(e => e.level === 'error'), consoleErrors: this.consoleEvents.filter(e => e.type === 'error') }
  }

  externalRequests() {
    const allowed = [this.origin + '/', 'about:blank', 'data:', 'blob:']
    return this.requests.filter(request => {
      const url = request.url
      return !allowed.some(prefix => {
        if (prefix === 'data:' || prefix === 'blob:') return url.startsWith(prefix)
        const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix
        return url === base || url.startsWith(base + '/') || url.startsWith(base + '?')
      })
    })
  }

  close() {
    if (this._unsubscribe) this._unsubscribe()
    return this.cdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {})
  }
}
