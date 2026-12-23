// Classroom assistant v0.9 synthetic acceptance fixtures — isolated mock server.
// Zero dependencies. Loopback only. Never touches a real dataDir, credentials, recordings or user data.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url))
export const FIXTURE_DIR = path.resolve(LIB_DIR, '..')
export const ASSISTANT_DIR = path.resolve(LIB_DIR, '../../..')
// Fixed clock used by the synthetic reminders (all fixture ids/timestamps are synthetic).
export const ANCHOR_NOW = 1797991200000
const DAY = 86400000
const REVIEW_INTERVALS = [1, 2, 4, 5, 7, 15, 30]
const MAX_BODY = 1024 * 1024

const clone = (value) => structuredClone(value)

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function loadFixtureData(fixtureDir = FIXTURE_DIR) {
  const library = readJson(path.join(fixtureDir, 'public', 'library.json'))
  const states = {}
  const rawSessions = {}
  for (const item of library.items) {
    states[item.id] = readJson(path.join(fixtureDir, 'public', `${item.id}.state.json`))
    rawSessions[item.id] = readJson(path.join(fixtureDir, 'sessions', `${item.id}.json`))
  }
  return {
    library,
    states,
    rawSessions,
    reminders: readJson(path.join(fixtureDir, 'learning-reminders.json')).items,
    links: readJson(path.join(fixtureDir, 'learning-links.json')).items,
    expectations: readJson(path.join(fixtureDir, 'expectations.json')),
  }
}

function httpError(status, message, code = 'mock-error', extra = {}) {
  return Object.assign(new Error(message), { statusCode: status, code, ...extra })
}

function textOf(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    const direct = value.text ?? value.question ?? value.content ?? value.prompt ?? value.statement
    if (typeof direct === 'string') return direct
    return JSON.stringify(value)
  }
  return String(value)
}

function clipSnippet(text, tokens) {
  const input = String(text || '').replace(/\s+/g, ' ').trim()
  const lower = input.toLowerCase()
  let hit = -1
  for (const token of tokens) {
    const at = lower.indexOf(token)
    if (at >= 0 && (hit < 0 || at < hit)) hit = at
  }
  const width = 120
  const start = Math.max(0, (hit < 0 ? 0 : hit) - 36)
  let part = input.slice(start, start + width)
  if (start > 0) part = '…' + part
  if (start + width < input.length) part += '…'
  return part
}

/**
 * Create a mock server bound to 127.0.0.1 on an ephemeral port.
 * Everything (state, reminders, links, revisions) lives only in this process memory.
 */
export function createMockServer(options = {}) {
  const fixtureDir = options.fixtureDir || FIXTURE_DIR
  const workspaceHtmlPath = options.workspaceHtmlPath || path.join(ASSISTANT_DIR, 'workspace.html')
  const quiet = options.quiet !== false
  const fixture = loadFixtureData(fixtureDir)
  const libraryItems = clone(fixture.library.items)

  const store = {
    fixtureDir,
    workspaceHtmlPath,
    library: { ...clone(fixture.library), items: libraryItems },
    states: clone(fixture.states),
    versions: Object.fromEntries(Object.entries(fixture.states).map(([sid]) => [sid, clone(fixture.rawSessions[sid].learning.versions)])),
    revisions: Object.fromEntries(Object.entries(fixture.states).map(([sid]) => [sid, clone(fixture.rawSessions[sid].learning.revisions || [])])),
    reminders: clone(fixture.reminders),
    links: clone(fixture.links),
    expectations: clone(fixture.expectations),
    current: fixture.library.current || libraryItems[0].id,
    clock: 0,
    seq: 0,
    requests: [],
    unknownRequests: [],
    actions: [],
  }

  function tick() {
    store.clock += 1
    return ANCHOR_NOW + store.clock * 1000
  }

  function nextId(prefix) {
    store.seq += 1
    return `${prefix}-${store.seq}`
  }

  function sidOf(url) {
    return url.searchParams.get('sessionId') || url.searchParams.get('meetingId') || store.current
  }

  function requireSession(sid) {
    if (!store.states[sid]) throw httpError(404, `未知的合成课堂：${sid}`, 'session-not-found')
    return sid
  }

  function activeVersion(sid) {
    return store.versions[sid].find(v => v.id === store.states[sid].learning.reviewVersionId) || null
  }

  function versionMeta(sid, version) {
    const review = version.artifact.review || {}
    const counts = {
      keyPoints: (review.keyPoints || []).length,
      comparisons: (review.comparisons || []).length,
      examples: (review.examples || []).length,
      quiz: (review.quiz || []).length,
      details: (review.details || []).length,
    }
    return {
      id: version.id,
      kind: version.kind,
      at: version.at,
      parentId: version.parentId ?? null,
      model: version.model ?? null,
      title: version.artifact.title || store.states[sid].title || '',
      counts,
      active: version.id === store.states[sid].learning.reviewVersionId,
    }
  }

  function syncVersionMeta(sid) {
    const st = store.states[sid]
    st.learning.versions = store.versions[sid].map(version => versionMeta(sid, version))
  }

  function revisionMeta(record) {
    const before = String(record.before ?? '')
    const after = String(record.after ?? '')
    return {
      id: record.id,
      at: record.at,
      kind: record.kind,
      targetId: record.targetId,
      field: record.field,
      label: record.label,
      source: record.source,
      mode: record.mode || 'formal',
      versionId: record.versionId,
      beforeChars: before.length,
      afterChars: after.length,
      beforePreview: before.slice(0, 90),
      afterPreview: after.slice(0, 90),
      hasDetail: false,
    }
  }

  function appendRevision(sid, record) {
    store.revisions[sid].push(record)
    const st = store.states[sid]
    const meta = revisionMeta(record)
    if (Array.isArray(st.learning.revisions)) st.learning.revisions.push(meta)
    if (Array.isArray(st.learningRevisions)) st.learningRevisions.push(meta)
  }

  function touch(sid, now) {
    const st = store.states[sid]
    st.rev = (Number(st.rev) || 0) + 1
    st.now = ANCHOR_NOW
    st.learning.updatedAt = now
    return st
  }

  function libraryView() {
    const items = store.library.items.map(item => ({ ...item, current: item.id === store.current }))
    return { ok: true, items, current: store.current }
  }

  // ── Knowledge search over the current synthetic formal review + glossary ──────────
  function buildSearchEntries(sid) {
    const st = store.states[sid]
    const lr = st.learning || {}
    const review = lr.review || {}
    const vid = lr.reviewVersionId || lr.activeReviewId
    const entries = []
    const push = (itemId, where, kind, label, text, title = '') => {
      if (text == null || String(text).trim() === '') return
      entries.push({ sessionId: sid, reviewVersionId: vid, itemId, where, kind, label, title: String(title || ''), text: String(text) })
    }
    for (const kp of review.keyPoints || []) push(kp.id, 'keyPoints', 'keyPoint', '必会点', kp.text)
    for (const cmp of review.comparisons || []) push(cmp.id, 'comparisons', 'comparison', '易混对比', `${cmp.dimension || ''}：${cmp.left || ''} ↔ ${cmp.right || ''}。${cmp.difference || ''}`)
    for (const ex of review.examples || []) push(ex.id, 'examples', 'example', '例子与应用', ex.text)
    for (const q of review.quiz || []) push(q.id, 'quiz', 'quiz', '自测题', `${q.question || ''} ${q.answer || ''} ${q.explanation || ''}`.trim())
    for (const d of review.details || []) push(d.id, 'details', 'detail', '详解', `${d.title || ''} ${d.bodyMarkdown || ''}`.trim())
    for (let i = 0; i < (review.focusQuestions || []).length; i++) push(`focus-${i + 1}`, 'focusQuestions', 'focusQuestion', '本节问题', textOf(review.focusQuestions[i]))
    for (let i = 0; i < (review.emphasis || []).length; i++) push(`emphasis-${i + 1}`, 'emphasis', 'emphasis', '老师强调', textOf(review.emphasis[i]))
    for (let i = 0; i < (review.uncertainties || []).length; i++) push(`uncertain-${i + 1}`, 'uncertainties', 'uncertainty', '待核对', textOf(review.uncertainties[i]))
    for (const g of lr.glossary || []) push(g.id, 'glossary', 'glossaryTerm', '术语', `${g.term || ''}：${g.note || ''}`.trim(), g.term || '')
    for (const node of lr.mapNodes || []) push(node.id, 'mapNodes', 'node', '导图节点', `${node.label || ''} ${node.relation || ''}`.trim(), node.label || '')
    return entries
  }

  function search(q) {
    const query = String(q || '').trim().toLowerCase()
    const tokens = query.split(/\s+/).filter(Boolean)
    const courses = []
    let total = 0
    let indexed = 0
    if (!tokens.length) return { ok: true, items: [], skipped: 0, index: { courses: 0, entries: 0 } }
    for (const course of store.library.items) {
      const entries = buildSearchEntries(course.id)
      indexed += entries.length
      const matches = []
      for (const entry of entries) {
        const hay = `${entry.title} ${entry.label} ${entry.text}`.toLowerCase()
        if (!tokens.every(token => hay.includes(token))) continue
        matches.push({
          sessionId: entry.sessionId,
          reviewVersionId: entry.reviewVersionId,
          itemId: entry.itemId,
          where: entry.where,
          kind: entry.kind,
          label: entry.label,
          title: entry.title || entry.label,
          snippet: clipSnippet(entry.text, tokens),
          text: clipSnippet(entry.text, tokens),
          time: '',
        })
        if (matches.length >= 60) break
      }
      if (matches.length) {
        total += matches.length
        courses.push({
          sessionId: course.id,
          title: course.title,
          createdAt: course.createdAt,
          date: typeof course.createdAt === 'number' ? new Date(course.createdAt).toISOString().slice(0, 10) : '',
          matches,
        })
      }
    }
    return { ok: true, items: courses, skipped: 0, index: { courses: store.library.items.length, entries: indexed, matches: total } }
  }

  // ── Links ────────────────────────────────────────────────────────────────────────
  function reviewItemExists(review, itemId) {
    if (!itemId) return true
    for (const key of ['keyPoints', 'comparisons', 'examples', 'quiz', 'details']) {
      if ((review[key] || []).some(item => item && item.id === itemId)) return true
    }
    return false
  }

  function endpointState(endpoint) {
    if (!endpoint || !store.states[endpoint.sessionId]) return { exists: false, versionExists: false, available: false, reason: 'session-missing' }
    const sid = endpoint.sessionId
    const version = store.versions[sid].find(v => v.id === endpoint.reviewVersionId)
    if (!version) return { exists: true, versionExists: false, available: false, reason: 'version-missing' }
    const current = store.states[sid].learning.reviewVersionId === endpoint.reviewVersionId
    const nodeOk = !endpoint.nodeId || (version.artifact.mapNodes || []).some(node => node.id === endpoint.nodeId)
    const itemOk = !endpoint.itemId || reviewItemExists(version.artifact.review || {}, endpoint.itemId)
    if (!current) return { exists: true, versionExists: true, available: false, stale: true, reason: 'old-version' }
    if (!nodeOk || !itemOk) return { exists: true, versionExists: true, available: false, stale: false, reason: 'content-changed' }
    return { exists: true, versionExists: true, available: true, stale: false }
  }

  function linkView(link) {
    return { ...clone(link), fromState: endpointState(link.from), toState: endpointState(link.to) }
  }

  // ── Reminders ────────────────────────────────────────────────────────────────────
  function remindersView() {
    const items = store.reminders.map(item => ({ ...clone(item), due: Number(item.nextAt) <= ANCHOR_NOW }))
    const due = items.filter(item => Number(item.nextAt) <= ANCHOR_NOW).sort((a, b) => Number(a.nextAt) - Number(b.nextAt))
    return { ok: true, now: ANCHOR_NOW, due, items }
  }

  // ── State edits: formal review edit / restore / quiz / glossary ────────────────────
  function restoreVersion(sid, body) {
    const versionId = String(body.versionId || '')
    const st = store.states[sid]
    const target = store.versions[sid].find(version => version.id === versionId)
    if (!target) throw httpError(404, '找不到这个历史版本快照。', 'version-not-found')
    const previous = st.learning.reviewVersionId
    const now = tick()
    const newVersionId = nextId('v-mock')
    const artifact = clone(target.artifact)
    store.versions[sid].push({ id: newVersionId, kind: 'restore', at: now, parentId: previous, model: st.learning.model ?? null, artifact })
    st.learning.review = artifact.review
    st.learning.mapNodes = artifact.mapNodes
    st.learning.reviewId = artifact.review.id || st.learning.reviewId
    st.learning.activeReviewId = newVersionId
    st.learning.reviewVersionId = newVersionId
    st.learning.quizState = {}
    syncVersionMeta(sid)
    const record = {
      id: nextId('lr-mock'), at: now, kind: 'restore', targetId: versionId, field: 'version', label: '恢复历史版本',
      before: previous, after: versionId, source: 'restore', mode: 'formal', versionId: newVersionId,
    }
    appendRevision(sid, record)
    touch(sid, now)
    store.actions.push({ type: 'restore', sid, versionId, newVersionId })
    return { ok: true, restoredFrom: versionId, versionId: newVersionId, state: st }
  }

  function editReview(sid, body) {
    const st = store.states[sid]
    if (body.kind !== 'review') throw httpError(400, '这个合成 mock 只模拟 kind=review 的字段修订。', 'unsupported-edit-kind')
    if (body.expectedRev !== undefined && Number(body.expectedRev) !== Number(st.rev)) {
      const error = httpError(409, '内容已被更新（冲突），已载入最新状态；请核对草稿后重试。', 'conflict')
      error.state = st
      throw error
    }
    const currentId = st.learning.reviewVersionId
    const currentVersion = store.versions[sid].find(version => version.id === currentId)
    if (!currentVersion) throw httpError(409, '当前没有可修订的正式复习版。', 'no-formal-review')
    const targetId = String(body.targetId || '')
    const field = String(body.field || '')
    const text = String(body.text ?? '')
    if (!text.trim()) throw httpError(400, '内容不能为空。', 'empty-text')
    if (text.length > 12000) throw httpError(400, '修订内容过长。', 'text-too-long')

    const beforeReview = currentVersion.artifact.review || {}
    const review = clone(beforeReview)
    let beforeText
    let afterText = text
    let label = field
    let editedCollection = ''
    if (field === 'conclusion' && (targetId === String(review.id || 'review') || targetId === 'review')) {
      beforeText = String(review.conclusion || '')
      review.conclusion = text
      label = '结论 conclusion'
    } else {
      const collections = {
        keyPoints: [['text', 'text']],
        comparisons: [['dimension', 'dimension'], ['left', 'left'], ['right', 'right'], ['difference', 'difference']],
        examples: [['text', 'text']],
        quiz: [['question', 'question'], ['answer', 'answer'], ['explanation', 'explanation']],
        details: [['title', 'title'], ['body', 'bodyMarkdown'], ['bodyMarkdown', 'bodyMarkdown']],
      }
      let found = false
      for (const [collection, defs] of Object.entries(collections)) {
        const item = (review[collection] || []).find(candidate => candidate && candidate.id === targetId)
        if (!item) continue
        const def = defs.find(([accepted]) => accepted === field)
        if (!def) throw httpError(400, `字段 ${field} 不在 ${collection} 的可修订白名单内。`, 'field-not-allowed')
        const prop = def[1]
        beforeText = String(item[prop] ?? '')
        item[prop] = text
        label = `${collection} · ${field}`
        editedCollection = collection
        found = true
        break
      }
      if (!found) {
        const hasTarget = ['keyPoints', 'comparisons', 'examples', 'quiz', 'details'].some(key => (review[key] || []).some(item => item && item.id === targetId))
        if (hasTarget) throw httpError(400, `字段 ${field} 不在该类型的可修订白名单内。`, 'field-not-allowed')
        throw httpError(400, '找不到要修订的字段。', 'field-not-found')
      }
    }
    if (beforeText === afterText) return { ok: true, changed: false, state: st, message: '没有变化，未追加新版本。' }

    const now = tick()
    const newVersionId = nextId('v-mock')
    const artifact = { title: currentVersion.artifact.title, review, mapNodes: clone(currentVersion.artifact.mapNodes || []) }
    store.versions[sid].push({ id: newVersionId, kind: 'manual', at: now, parentId: currentId, model: st.learning.model ?? currentVersion.model ?? null, artifact })
    st.learning.review = artifact.review
    st.learning.mapNodes = artifact.mapNodes
    st.learning.reviewId = artifact.review.id || st.learning.reviewId
    st.learning.activeReviewId = newVersionId
    st.learning.reviewVersionId = newVersionId
    if (editedCollection === 'quiz') {
      if (st.learning.quizState) delete st.learning.quizState[targetId]
      for (const reminder of store.reminders) {
        if (reminder.sessionId !== sid || reminder.itemId !== targetId) continue
        reminder.needsRecheck = true
        if (field === 'question') reminder.textSnapshot = text
      }
    }
    syncVersionMeta(sid)
    const record = {
      id: nextId('lr-mock'), at: now, kind: 'review', targetId, field, label,
      before: beforeText, after: afterText, source: 'manual', mode: 'formal', versionId: newVersionId,
    }
    appendRevision(sid, record)
    touch(sid, now)
    store.actions.push({ type: 'edit', sid, targetId, field, newVersionId })
    return { ok: true, changed: true, versionId: newVersionId, revision: record, state: st }
  }

  function quizResult(sid, body) {
    const st = store.states[sid]
    const itemId = String(body.itemId || '')
    const result = String(body.result || '')
    if (!['remembered', 'forgot'].includes(result)) throw httpError(400, 'result 只能是 remembered 或 forgot。', 'bad-result')
    const review = st.learning.review || {}
    const quiz = (review.quiz || []).find(q => q.id === itemId)
    if (!quiz) throw httpError(404, '当前正式版里找不到这道自测题。', 'quiz-not-found')
    if (body.versionId && body.versionId !== st.learning.reviewVersionId) {
      const error = httpError(409, '正式版已更新，请按最新版重新作答。', 'version-conflict')
      error.state = st
      throw error
    }
    const quizState = st.learning.quizState || (st.learning.quizState = {})
    const previous = quizState[itemId] || { attempts: 0, correctStreak: 0, mastered: false, lastResult: null, updatedAt: null }
    const streak = result === 'remembered' ? Math.min(3, Number(previous.correctStreak) || 0) + 1 : 0
    const next = { ...previous, attempts: (Number(previous.attempts) || 0) + 1, correctStreak: streak, mastered: streak >= 3, lastResult: result, updatedAt: tick() }
    quizState[itemId] = next
    touch(sid, next.updatedAt)
    store.actions.push({ type: 'quiz', sid, itemId, result })
    return { ok: true, item: next, quizState: st.learning.quizState, state: st }
  }

  function glossaryAction(sid, body) {
    const st = store.states[sid]
    const action = String(body.action || '')
    if (!Array.isArray(st.learning.glossary)) st.learning.glossary = []
    const list = st.learning.glossary
    if (action === 'add') {
      const term = String(body.term ?? '').trim()
      const note = String(body.note ?? '').trim()
      if (!term) throw httpError(400, '请先填写术语。', 'empty-term')
      if (term.length > 60 || note.length > 300) throw httpError(400, '术语最多 60 字，备注最多 300 字。', 'too-long')
      const now = tick()
      const item = { id: nextId('gl-mock'), term, note, createdAt: now, updatedAt: now }
      list.push(item)
      touch(sid, now)
      store.actions.push({ type: 'glossary', sid, action, id: item.id })
      return { ok: true, item, state: st }
    }
    const id = String(body.id || '')
    const at = list.findIndex(item => item && item.id === id)
    if (at < 0) throw httpError(404, '找不到该术语。', 'term-not-found')
    if (action === 'update') {
      const term = String(body.term ?? '').trim()
      const note = String(body.note ?? '').trim()
      if (!term) throw httpError(400, '请先填写术语。', 'empty-term')
      if (term.length > 60 || note.length > 300) throw httpError(400, '术语最多 60 字，备注最多 300 字。', 'too-long')
      const now = tick()
      list[at] = { ...list[at], term, note, updatedAt: now }
      touch(sid, now)
      store.actions.push({ type: 'glossary', sid, action, id })
      return { ok: true, item: list[at], state: st }
    }
    if (action === 'remove') {
      const [removed] = list.splice(at, 1)
      touch(sid, tick())
      store.actions.push({ type: 'glossary', sid, action, id })
      return { ok: true, removed, removedId: id, state: st }
    }
    throw httpError(400, 'action 只能是 add / update / remove。', 'bad-action')
  }

  function sendJson(res, status, payload) {
    const text = JSON.stringify(payload)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(text),
    })
    res.end(text)
  }

  async function readBody(req) {
    const chunks = []
    let total = 0
    for await (const chunk of req) {
      total += chunk.length
      if (total > MAX_BODY) throw httpError(413, '请求体过大。', 'body-too-large')
      chunks.push(chunk)
    }
    if (!chunks.length) return {}
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      throw httpError(400, '请求体不是合法 JSON。', 'invalid-json')
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname
    store.requests.push({ method: req.method, pathname, at: Date.now() })
    if (store.requests.length > 2000) store.requests.shift()
    try {
      // Page itself, served from disk on each request (no build artifacts copied).
      if (req.method === 'GET' && (pathname === '/' || pathname === '/workspace.html')) {
        const html = fs.readFileSync(store.workspaceHtmlPath)
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': html.length })
        res.end(html)
        return
      }
      if (req.method === 'GET' && pathname === '/__mock/health') {
        return sendJson(res, 200, { ok: true, service: 'classroom-assistant-v090-synthetic-mock', synthetic: true, loopbackOnly: true, anchorNow: ANCHOR_NOW, current: store.current })
      }
      if (req.method === 'GET' && pathname === '/favicon.ico') {
        res.writeHead(204)
        res.end()
        return
      }

      if (req.method === 'GET' && pathname === '/api/classroom/state') {
        const sid = requireSession(sidOf(url))
        return sendJson(res, 200, store.states[sid])
      }
      if (req.method === 'GET' && pathname === '/api/classroom/workspace/library') return sendJson(res, 200, libraryView())
      if (req.method === 'POST' && pathname === '/api/classroom/workspace/select') {
        const body = await readBody(req)
        const sid = requireSession(String(body.meetingId || ''))
        store.current = sid
        store.actions.push({ type: 'select', sid })
        return sendJson(res, 200, { ok: true, state: store.states[sid] })
      }

      // ── formal review versions / history ────────────────────────────────────
      if (req.method === 'GET' && pathname === '/api/classroom/learning/versions') {
        const sid = requireSession(sidOf(url))
        const wanted = url.searchParams.get('versionId')
        if (wanted) {
          const version = store.versions[sid].find(v => v.id === wanted)
          if (!version) throw httpError(404, '找不到该历史版本快照。', 'version-not-found')
          return sendJson(res, 200, { ok: true, version: { ...versionMeta(sid, version), artifact: clone(version.artifact) } })
        }
        return sendJson(res, 200, { ok: true, currentReviewVersionId: store.states[sid].learning.reviewVersionId, items: store.versions[sid].map(v => versionMeta(sid, v)) })
      }
      if (req.method === 'GET' && pathname === '/api/classroom/learning/revisions') {
        const sid = requireSession(sidOf(url))
        return sendJson(res, 200, { ok: true, items: clone(store.revisions[sid]), legacy: [] })
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learning/restore') {
        const body = await readBody(req)
        return sendJson(res, 200, restoreVersion(store.current, body))
      }
      if (req.method === 'POST' && pathname === '/api/classroom/edit') {
        const body = await readBody(req)
        return sendJson(res, 200, editReview(store.current, body))
      }

      // ── quiz result / glossary ───────────────────────────────────────────────
      if (req.method === 'POST' && pathname === '/api/classroom/learning/quiz/result') {
        const body = await readBody(req)
        return sendJson(res, 200, quizResult(store.current, body))
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learning/glossary') {
        const body = await readBody(req)
        return sendJson(res, 200, glossaryAction(store.current, body))
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learning/generate') {
        return sendJson(res, 409, { ok: false, code: 'mock-no-cloud', error: '合成 mock 不执行云端/模型生成；请使用预置版本。' })
      }

      // ── reminders ───────────────────────────────────────────────────────────
      if (req.method === 'GET' && pathname === '/api/classroom/learn/reminders') return sendJson(res, 200, remindersView())
      if (req.method === 'POST' && pathname === '/api/classroom/learn/reminders/add') {
        const body = await readBody(req)
        const sid = requireSession(String(body.sessionId || ''))
        const itemId = String(body.itemId || '')
        const kind = String(body.kind || '')
        if (!itemId || !kind) throw httpError(400, '缺少 itemId 或 kind。', 'bad-reminder')
        const reviewVersionId = String(body.reviewVersionId || store.states[sid].learning.reviewVersionId)
        const existing = store.reminders.find(r => r.sessionId === sid && r.itemId === itemId && r.reviewVersionId === reviewVersionId)
        if (existing) return sendJson(res, 200, { ok: true, duplicate: true, item: clone(existing) })
        const item = {
          id: nextId('rem-mock'), sessionId: sid, reviewVersionId, itemId, kind,
          textSnapshot: String(body.textSnapshot || ''), addedAt: ANCHOR_NOW, nextAt: ANCHOR_NOW + REVIEW_INTERVALS[0] * DAY,
          intervalIndex: 0, consecutiveCorrect: 0, mastered: false, lastResultAt: null, needsRecheck: false,
        }
        store.reminders.push(item)
        store.actions.push({ type: 'reminder-add', sid, itemId, id: item.id })
        return sendJson(res, 200, { ok: true, item: clone(item) })
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learn/reminders/result') {
        const body = await readBody(req)
        const item = store.reminders.find(r => r.id === body.id)
        if (!item) throw httpError(404, '这条提醒已不存在。', 'reminder-not-found')
        const result = String(body.result || '')
        if (!['remembered', 'forgot'].includes(result)) throw httpError(400, 'result 只能是 remembered 或 forgot。', 'bad-result')
        const now = ANCHOR_NOW
        if (result === 'remembered') {
          item.intervalIndex = Math.min(REVIEW_INTERVALS.length - 1, (Number(item.intervalIndex) || 0) + 1)
          item.consecutiveCorrect = (Number(item.consecutiveCorrect) || 0) + 1
          item.mastered = item.consecutiveCorrect >= 3
        } else {
          item.intervalIndex = 0
          item.consecutiveCorrect = 0
          item.mastered = false
        }
        item.lastResultAt = now
        item.lastResult = result
        item.nextAt = now + REVIEW_INTERVALS[item.intervalIndex] * DAY
        item.needsRecheck = false
        store.actions.push({ type: 'reminder-result', id: item.id, result })
        return sendJson(res, 200, { ok: true, item: clone(item) })
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learn/reminders/remove') {
        const body = await readBody(req)
        const at = store.reminders.findIndex(r => r.id === body.id)
        if (at < 0) throw httpError(404, '这条提醒已不存在。', 'reminder-not-found')
        const [removed] = store.reminders.splice(at, 1)
        store.actions.push({ type: 'reminder-remove', id: removed.id })
        return sendJson(res, 200, { ok: true, removed: true, id: removed.id })
      }

      // ── cross-course knowledge search and links ─────────────────────────────
      if (req.method === 'GET' && pathname === '/api/classroom/study/search') {
        return sendJson(res, 200, search(url.searchParams.get('q') || ''))
      }
      if (req.method === 'GET' && pathname === '/api/classroom/learn/links') {
        return sendJson(res, 200, { ok: true, items: store.links.map(linkView) })
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learn/links/add') {
        const body = await readBody(req)
        if (!body.from || !body.to || !body.from.sessionId || !body.to.sessionId) throw httpError(400, '关联必须同时给出起点和终点。', 'bad-link')
        if (!store.states[body.from.sessionId] || !store.states[body.to.sessionId]) throw httpError(404, '关联指向了未知课堂。', 'session-not-found')
        const link = {
          id: nextId('lnk-mock'), from: clone(body.from), to: clone(body.to), note: String(body.note || ''), createdAt: ANCHOR_NOW,
        }
        store.links.push(link)
        store.actions.push({ type: 'link-add', id: link.id })
        return sendJson(res, 200, { ok: true, item: linkView(link), id: link.id })
      }
      if (req.method === 'POST' && pathname === '/api/classroom/learn/links/remove') {
        const body = await readBody(req)
        const at = store.links.findIndex(l => l.id === body.id)
        if (at < 0) throw httpError(404, '这条关联已不存在。', 'link-not-found')
        const [removed] = store.links.splice(at, 1)
        store.actions.push({ type: 'link-remove', id: removed.id })
        return sendJson(res, 200, { ok: true, removed: true, id: removed.id })
      }

      store.unknownRequests.push({ method: req.method, pathname })
      return sendJson(res, 404, { ok: false, code: 'mock-not-found', error: `合成 mock 没有这个接口：${req.method} ${pathname}` })
    } catch (error) {
      const status = error && error.statusCode ? error.statusCode : 500
      if (!quiet && status >= 500) console.error('[v090 mock]', error)
      const payload = { ok: false, code: (error && error.code) || 'mock-error', error: (error && error.message) || '合成 mock 内部错误' }
      if (error && error.state) payload.state = error.state
      if (!res.headersSent) sendJson(res, status, payload)
      else res.end()
    }
  })

  return {
    server,
    store,
    fixture,
    get url() {
      const address = server.address()
      if (!address || typeof address === 'string') return null
      return `http://127.0.0.1:${address.port}/workspace.html`
    },
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', reject)
          resolve(server.address().port)
        })
      })
    },
    close() {
      return new Promise((resolve) => {
        if (!server.listening) return resolve()
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
    },
  }
}
