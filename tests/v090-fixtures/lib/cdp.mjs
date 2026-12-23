// Minimal Chrome DevTools Protocol client using Node's built-in WebSocket (Node >= 22).
// No third-party dependencies.
export class CdpConnection {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Set()
    this.recentEvents = []
    this.closed = false
    ws.addEventListener('message', (event) => this.#onMessage(event.data))
    ws.addEventListener('close', () => {
      this.closed = true
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer)
        reject(new Error('CDP connection closed'))
      }
      this.pending.clear()
    })
    ws.addEventListener('error', () => { /* close/message handlers surface the failure */ })
  }

  static connect(url, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let settled = false
      const ws = new WebSocket(url)
      const timer = setTimeout(() => { if (!settled) { settled = true; try { ws.close() } catch {} ; reject(new Error('CDP WebSocket open timed out')) } }, timeoutMs)
      ws.addEventListener('open', () => { if (settled) return; settled = true; clearTimeout(timer); resolve(new CdpConnection(ws)) })
      ws.addEventListener('error', () => { if (settled) return; settled = true; clearTimeout(timer); reject(new Error('CDP WebSocket connection failed')) })
    })
  }

  #onMessage(data) {
    let text
    if (typeof data === 'string') text = data
    else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString('utf8')
    else text = Buffer.from(data).toString('utf8')
    let message
    try { message = JSON.parse(text) } catch { return }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message || JSON.stringify(message.error)}`))
      else pending.resolve(message.result)
      return
    }
    this.recentEvents.push(message)
    if (this.recentEvents.length > 500) this.recentEvents.shift()
    for (const listener of this.listeners) {
      try { listener(message) } catch (error) { /* listener errors must not break the dispatcher */ }
    }
  }

  onEvent(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  send(method, params = {}, sessionId, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error(`CDP closed; cannot send ${method}`))
    const id = this.nextId++
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} timed out after ${timeoutMs} ms`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      try { this.ws.send(JSON.stringify(payload)) }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error) }
    })
  }

  close() {
    try { this.ws.close() } catch {}
    this.closed = true
  }
}
