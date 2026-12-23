import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { LOCAL_MINDMAP_SYSTEM, MINDMAP_OPS_SCHEMA, applyMindmapOps, parseMindmapOpsJson } from './mindmap-engine.mjs'
import {
  DAY_MS, REMINDER_INTERVALS, REMINDER_KINDS, LIMITS, isPlainObject, cloneJson, charLength, cleanLine,
  validateShortLabel, validateRelation, parseLearningJson, parseStrictJsonObject, emptyLearning, normalizeLearning,
  versionMeta, revisionMeta, normalizeReminderResult, applyReminderResult, newReminderRecord, reminderKey,
  findReviewItem, revisionMeta as _revisionMeta,
} from './learning-core.mjs'

export const name = 'classroom-assistant'
export const inject = ['llm', 'webServer']

const HERE = path.dirname(fileURLToPath(import.meta.url))
// Keep recordings and study marks in the signed-in user's DSH home, never in
// the installed plugin directory (which may be a shared or read-only package).
export function defaultClassroomDataDir(environment = process.env, home = os.homedir()) {
  const dshHome = String(environment.DSH_HOME || '').trim() || path.join(home, '.dsh')
  return path.resolve(dshHome, 'classroom-assistant-data')
}
const DEFAULTS = {
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  summaryIntervalMs: 120000,
  pollIntervalMs: 1500,
  finalizeGraceMs: 300000,
  bootstrapExisting: true,
  maxTranscriptChars: 48000,
  enableMeetilyBridge: false,
  speechProvider: 'deepseek-asr',
  speechLanguage: 'auto',
  asrTimeoutMs: 60000,
  maxAudioChunkSeconds: 30,
  mindmapIntervalMs: 300000,
  mindmapCooldownMs: 30000,
  mindmapAutoMaxSegments: 12,
  mindmapAutoMaxChars: 1800,
  mindmapMaxOps: 8,
  mindmapMaxTokens: 1200,
  mindmapManualMaxTokens: 4000,
  mindmapMaxDepth: 4,
  maxMindmapNodes: 80,
  // 用户选择：后台低频自动整理留本机小模型，点“云端审校”时才调用
  // DSH 已配置的 DeepSeek API。2B 实测有漏点/编造风险，界面必须保留手动入口。
  mindmapAutoModel: 'qwen3.5:2b',
  ollamaUrl: 'http://127.0.0.1:11434',
  mindmapTimeoutMs: 120000,
  mindmapKeepAlive: '2m',
  mindmapNumThread: 4,
  mindmapContextTokens: 8192,
  studyMaxTokens: 2800,
  // Formal review uses its own full-transcript route. Never silently truncate.
  learningMaxInputChars: 180000,
  learningMaxPromptChars: 240000,
  learningMaxTokens: 16000,
  learningTimeoutMs: 180000,
}

const SUMMARY_SYSTEM = [
  '你是用户的线下课堂实时助教，负责把语音转写整理成可以边听边看的滚动笔记。',
  '转写来自自动语音识别，可能有同音错字、断句错误和未说完的片段。请结合学科上下文辨别，但不编造老师没有表达的内容。',
  '只输出给用户看的 Markdown 笔记，不写开场白、思考过程或对指令的复述。',
].join('\n')

const QA_SYSTEM = [
  '你是耐心、严谨的课堂助教，正在陪用户听线下课。你能看到当前课堂的实时中文转写，转写可能有同音错字。',
  '回答规则：',
  '1. 如果问题与当前课堂有关，优先依据当前转写解释；说明老师刚才怎么讲的，并尽量附上讲到的分钟标记 [mm:ss]。',
  '2. 明显是同音错字的专业术语可以结合上下文纠正，但用“转写里是××，这里应为××”标明，不把猜测说成老师原话。',
  '3. 如果当前转写没讲到，先用“课堂中暂未讲到。”开头，再依据可靠通用知识回答，并标为补充讲解，不假装老师说过。',
  '4. 关键内容不清或无法确认时直接说明，再给最可能的理解和需要核对的地方。',
  '5. 先给结论，再用大白话分点解释，尽量不超过 350 字；用户要求展开时再详细。公式用普通文本或 Unicode，避免 LaTeX。',
].join('\n')

const MINDMAP_SYSTEM = LOCAL_MINDMAP_SYSTEM

function emptyMindmap() {
  return {
    title: '',
    nodes: [],
    status: 'idle',
    error: null,
    updatedAt: null,
    trigger: null,
    model: null,
    backend: null,
    cursor: 0,
    nextNodeSeq: 1,
    marks: {},
    history: [],
    lastRun: null,
    nextRunAt: null,
    consecutiveFailures: 0,
  }
}

function emptyStudy() {
  return {
    status: 'idle',
    error: null,
    updatedAt: null,
    model: null,
    minuteReview: '',
    keyPoints: [],
    confusions: [],
    quiz: [],
  }
}

function cleanStudyText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function sanitizeStudy(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('复习卡返回的内容不是有效的 JSON 对象，请重试。')
  }
  const minuteReview = cleanStudyText(value.minuteReview, 1200)
  if (!minuteReview) throw new Error('复习卡缺少一分钟回顾，请重试。')
  const list = (raw, max, limit) => (Array.isArray(raw) ? raw : [])
    .map(item => cleanStudyText(item, max)).filter(Boolean).slice(0, limit)
  const keyPoints = list(value.keyPoints, 180, 10)
  const confusions = list(value.confusions, 260, 8)
  const quiz = (Array.isArray(value.quiz) ? value.quiz : [])
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
    .map(item => ({
      question: cleanStudyText(item.question, 420),
      answer: cleanStudyText(item.answer, 420),
      explanation: cleanStudyText(item.explanation, 700),
    }))
    .filter(item => item.question && item.answer)
    .slice(0, 8)
    .map((item, index) => ({ id: `q${index + 1}`, ...item }))
  if (!keyPoints.length) throw new Error('复习卡缺少重点清单，请重试。')
  if (!quiz.length) throw new Error('复习卡缺少可核对的自测题，请重试。')
  return { minuteReview, keyPoints, confusions, quiz }
}

export function parseStudyJson(raw) {
  let text = String(raw ?? '').trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)
  if (fenced) text = fenced[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('复习卡模型返回的不是可解析的 JSON，请重试。')
  let parsed
  try { parsed = JSON.parse(text.slice(start, end + 1)) } catch {
    throw new Error('复习卡模型返回的不是可解析的 JSON，请重试。')
  }
  return sanitizeStudy(parsed)
}

function asMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const t = Date.parse(String(value ?? ''))
  return Number.isFinite(t) ? t : null
}

function mmss(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function formatTranscript(transcripts, maxChars = 48000) {
  const lines = transcripts.map((t, i) => {
    const start = t.start ?? t.startTime
    const label = start == null ? `片段 ${i + 1}` : mmss(start)
    return `[${label}] ${String(t.text || '').trim()}`
  }).filter(line => line.trim() !== '')
  let text = lines.join('\n')
  if (text.length > maxChars) {
    text = '（较早的转写因篇幅省略，以下保留最近的内容）\n' + text.slice(-maxChars)
  }
  return text
}

function errorText(error) {
  if (error instanceof Error) return error.message || error.name
  return String(error ?? '未知错误')
}

function normalizeRows(rows) {
  return rows.map((r, index) => ({
    id: String(r.id ?? `row-${index}`),
    text: String(r.transcript ?? ''),
    timestamp: r.timestamp == null ? null : String(r.timestamp),
    start: r.audio_start_time == null ? null : Number(r.audio_start_time),
    end: r.audio_end_time == null ? null : Number(r.audio_end_time),
    duration: r.duration == null ? null : Number(r.duration),
    speaker: r.speaker == null ? null : String(r.speaker),
  }))
}

// Meetily's live recording path writes segments here instead of SQLite. Its
// TranscriptSegment fields use audio_start_time/audio_end_time just like the DB.
function normalizeSegments(segments) {
  return (Array.isArray(segments) ? segments : []).map((s, index) => ({
    id: String(s.id ?? `seg-${s.sequence_id ?? index}`),
    text: String(s.text ?? '').trim(),
    timestamp: s.display_time == null ? null : String(s.display_time),
    start: s.audio_start_time == null ? null : Number(s.audio_start_time),
    end: s.audio_end_time == null ? null : Number(s.audio_end_time),
    duration: s.duration == null ? null : Number(s.duration),
    speaker: null,
  })).filter(r => r.text.length > 0)
    .sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0))
}

function samePath(a, b) {
  if (!a || !b) return false
  return path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase()
}

function fingerprintOf(rows) {
  return rows.map(r => r.id + '\u001f' + r.text).join('\u001e')
}

function safeId(id) {
  return String(id).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140)
}

async function readJsonBody(req, limit = 65536) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('请求内容过长'), { status: 413 })
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object')
    return parsed
  } catch {
    throw Object.assign(new Error('请求不是有效的 JSON 对象'), { status: 400 })
  }
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

// Atomic sidecar write used by reminders and cross-class links. A failed write
// must be reported to the caller, never swallowed as if the change landed.
function writeJsonAtomic(filePath, payload) {
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
    fs.renameSync(tmp, filePath)
    return { ok: true }
  } catch (error) {
    try { fs.unlinkSync(tmp) } catch { /* nothing left to clean */ }
    return { ok: false, error: errorText(error) }
  }
}

function localDate(value) {
  const date = new Date(Number(value) || 0)
  return Number.isFinite(date.getTime())
    ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    : ''
}

function plainText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function canonicalWavFromPcm(pcm, sampleRate = 16000) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

// Models occasionally wrap JSON in a fenced block. Parse the object itself so
// presentation noise never becomes part of a displayed node label.
function parseMindmapJson(raw) {
  let text = String(raw || '').trim()
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  try {
    return JSON.parse(text)
  } catch {
    const first = text.indexOf('{')
    const last = text.lastIndexOf('}')
    if (first >= 0 && last > first) {
      try { return JSON.parse(text.slice(first, last + 1)) } catch { /* fall through */ }
    }
    throw new Error('云端导图不是可解析的 JSON，请点“立即重画”重试。')
  }
}

// Keep the generated graph safe to draw: exactly one canonical root, unique
// ids, no orphan nodes, no cycles, at most `maxNodes` nodes and three levels.
function sanitizeMindmap(value, maxNodes = 40) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.nodes)) {
    throw new Error('云端导图缺少 nodes 列表，请重画。')
  }
  // Restore is deliberately lossless: old long labels stay readable, and
  // fields this version doesn't know (marks, pinnedLabel, plugin extras) stay.
  const cleanText = v => String(v ?? '').replace(/\s+/g, ' ').trim()
  const cleanId = v => String(v ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
  const rawNodes = value.nodes.filter(n => n && typeof n === 'object')
  const rootRaw = rawNodes.find(n => cleanId(n.id).toLowerCase() === 'root')
    || rawNodes.find(n => n.parent == null || n.parent === '')
  if (!rootRaw) throw new Error('云端导图没有根主题，请重画。')
  const rootLabel = cleanText(rootRaw.label ?? rootRaw.name ?? value.title) || '本课主题'
  const aliases = new Map([['root', 'root']])
  const byId = new Map()
  const pending = []
  let autoId = 0
  for (const raw of rawNodes) {
    if (raw === rootRaw) continue
    const label = cleanText(raw.label ?? raw.name)
    if (!label) continue
    const originalId = cleanId(raw.id)
    let id = originalId
    if (!id || id.toLowerCase() === 'root' || byId.has(id)) {
      do { autoId += 1; id = `n${autoId}` } while (byId.has(id))
    }
    if (originalId && !aliases.has(originalId.toLowerCase())) aliases.set(originalId.toLowerCase(), id)
    const relation = validateRelation(raw.relation).ok ? validateRelation(raw.relation).relation : ''
    byId.set(id, { ...raw, id, label, relation, parent: raw.parent })
    pending.push({ raw, id })
  }
  for (const { raw, id } of pending) {
    const node = byId.get(id)
    const rawParent = cleanId(raw.parent ?? raw.parentId).toLowerCase()
    node.parent = rawParent ? (aliases.get(rawParent) || rawParent) : 'root'
  }
  const children = new Map()
  for (const node of byId.values()) {
    if (!children.has(node.parent)) children.set(node.parent, [])
    children.get(node.parent).push(node)
  }
  const limit = Math.max(4, Math.min(64, Number(maxNodes) || 40))
  const rootRelation = validateRelation(rootRaw.relation).ok ? validateRelation(rootRaw.relation).relation : ''
  const nodes = [{ ...rootRaw, id: 'root', label: rootLabel, parent: null, relation: rootRelation }]
  const queue = [{ id: 'root', depth: 0 }]
  const accepted = new Set(['root'])
  while (queue.length && nodes.length < limit) {
    const current = queue.shift()
    if (current.depth >= 3) continue
    for (const child of (children.get(current.id) || [])) {
      if (nodes.length >= limit) break
      if (accepted.has(child.id)) continue
      accepted.add(child.id)
      nodes.push({ ...child, parent: current.id })
      queue.push({ id: child.id, depth: current.depth + 1 })
    }
  }
  if (nodes.length < 2) throw new Error('云端还没有画出可用分支，稍后会自动重画。')
  return { ...value, title: cleanText(value.title) || rootLabel, nodes }
}

class ClassroomAssistant {
  constructor(ctx, config) {
    this.ctx = ctx
    this.config = { ...DEFAULTS, ...(config || {}) }
    const appData = process.env.APPDATA || process.env.HOME || process.env.USERPROFILE || ''
    this.dbPath = this.config.meetilyDb
      || path.join(appData, 'com.meetily.ai', 'meeting_minutes.sqlite')
    this.recordingsDir = path.resolve(this.config.recordingsDir
      || path.join(os.homedir(), 'Music', 'meetily-recordings'))
    const dataDir = this.config.dataDir || defaultClassroomDataDir()
    this.dataDir = path.resolve(dataDir)
    this.sessionsDir = path.join(this.dataDir, 'sessions')
    this.intervalMs = Math.max(10000, Number(this.config.summaryIntervalMs) || DEFAULTS.summaryIntervalMs)
    this.activatedAt = Date.now()
    this.busyPolling = false
    this.timer = null
    this.rev = 0
    this.changeVersion = 0
    this.sessionToken = 0
    this.currentMeetingId = null
    this.initialMeetingSeen = false
    this.firstLiveChangeAt = 0
    this.lastChangeAt = null
    this.fingerprint = ''
    this.transcripts = []
    this.summaryBusy = false
    this.qaBusy = false
    this.summaryAbort = null
    this.qaAbort = null
    this.mindmapBusy = false
    this.mindmapAbort = null
    this.mindmapNeedFinal = false
    this.mindmapAttemptAt = 0
    this.viewToken = randomBytes(24).toString('base64url')
    this.mindmapIntervalMs = Math.max(500, Number(this.config.mindmapIntervalMs) || DEFAULTS.mindmapIntervalMs)
    this.mindmapCooldownMs = Math.max(0, Number(this.config.mindmapCooldownMs) || DEFAULTS.mindmapCooldownMs)
    this.mindmapDrainTimer = null
    this.lastSummaryAttemptAt = 0
    this.lastSummarizedVersion = 0
    this.bootstrapAttempted = false
    this.pendingBootstrap = false
    // Meetily keeps an active recording in an incremental transcripts.json.
    // Keep its folder identity across the short gap between 停止录音 and SQLite save.
    this.bridgeFolderPath = null
    this.bridgeSessionId = null
    this.bridgeSeenAt = 0
    this.meetily = {
      connected: false,
      error: null,
      readErrors: 0,
      meetingId: null,
      title: '',
      createdAt: null,
      chars: 0,
      lastChangeAt: null,
      lastSnapshotAt: null,
      source: null,
      recordingActive: false,
      finalizing: false,
      folderPath: null,
    }
    this.summary = {
      text: '',
      status: 'idle',
      error: null,
      updatedAt: null,
      trigger: null,
      model: null,
    }
    this.mindmap = emptyMindmap()
    this.qa = []
    this.study = emptyStudy()
    this.studyBusy = false
    this.studyAbort = null
    this.revisions = []
    this.learning = emptyLearning()
    this.learningJob = null
    this.learningBusy = false
    this.saveError = null
    this.searchCache = new Map()
    this.learningReminders = { version: 1, items: [] }
    this.learningLinks = { version: 1, items: [] }
    this.learningRemindersCorrupt = false
    this.learningLinksCorrupt = false
    this.loadLearningSidecars()
    this.cloud = {
      recording: false,
      finalizing: false,
      startedAt: null,
      stoppedAt: null,
      sequence: 0,
      audioCursorSec: 0,
      pending: 0,
      lastError: null,
      needFinalSummary: false,
      processed: new Map(),
    }
  }

  log(level, message) {
    try {
      const logger = this.ctx.logger
      const fn = logger && typeof logger[level] === 'function' ? logger[level].bind(logger) : null
      if (fn) fn(`[classroom-assistant] ${message}`)
    } catch { /* logging must never break the assistant */ }
  }

  isMindmapViewToken(request) {
    try {
      const raw = request && request.url !== undefined ? String(request.url) : ''
      const supplied = new URL(raw, 'http://localhost').searchParams.get('viewToken') || ''
      const actual = Buffer.from(this.viewToken, 'utf8')
      const given = Buffer.from(supplied, 'utf8')
      return actual.length === given.length && timingSafeEqual(actual, given)
    } catch { return false }
  }

  viewAuth(request) {
    return this.isMindmapViewToken(request) ? 'anonymous' : 'required'
  }

  async openMindmapWindow(url) {
    if (typeof this.config.openExternal === 'function') {
      await this.config.openExternal(url)
      return
    }
    const browser = [
      this.config.mindmapBrowser,
      process.env.CLASSROOM_MINDMAP_BROWSER,
      process.platform === 'win32' ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' : '',
      process.platform === 'win32' ? 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe' : '',
      process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '',
      process.platform === 'win32' ? 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' : '',
    ].find(candidate => candidate && fs.existsSync(candidate))
    let command
    let args
    if (browser) {
      command = browser
      args = [
        `--app=${url}`,
        '--window-size=1600,1000',
        '--window-position=120,30',
        '--no-first-run',
        // Keep the one-second classroom poll responsive when another window overlaps it.
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ]
    } else if (process.platform === 'win32') {
      command = 'rundll32.exe'
      args = ['url.dll,FileProtocolHandler', url]
    } else {
      command = process.platform === 'darwin' ? 'open' : 'xdg-open'
      args = [url]
    }
    await new Promise((resolve, reject) => {
      const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })
  }

  start() {
    try {
      fs.mkdirSync(this.sessionsDir, { recursive: true })
    } catch (error) {
      this.log('warn', `could not create session directory: ${errorText(error)}`)
    }
    this.restoreRecentCloudSession()
    this.log('info', `monitoring SQLite ${this.dbPath} and live recordings ${this.recordingsDir}; model ${this.config.provider}/${this.config.model}; interval ${Math.round(this.intervalMs / 1000)}s`)
    if (this.config.enableMeetilyBridge !== false) {
      this.timer = setInterval(() => { void this.poll() }, Math.max(700, Number(this.config.pollIntervalMs) || DEFAULTS.pollIntervalMs))
      this.timer.unref?.()
      void this.poll()
    } else {
      this.log('info', `Meetily bridge disabled; microphone audio is transcribed by ${this.config.speechProvider} through DSH`)
    }
    const speechTimer = setTimeout(() => { void this.ensureCloudSpeechSelection() }, 1200)
    speechTimer.unref?.()
  }

  dispose() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.mindmapDrainTimer) clearTimeout(this.mindmapDrainTimer)
    this.mindmapDrainTimer = null
    for (const controller of [this.summaryAbort, this.qaAbort, this.mindmapAbort, this.studyAbort, this.learningJob?.controller]) {
      try { controller?.abort() } catch { /* already finished */ }
    }
    if (this.learningJob?.timeoutId) clearTimeout(this.learningJob.timeoutId)
    this.learningJob = null
    this.learningBusy = false
  }

  bump() {
    this.rev += 1
  }

  sessionPath() {
    return path.join(this.sessionsDir, `${safeId(this.currentMeetingId || 'unknown')}.json`)
  }

  loadStudyExtras(saved) {
    const study = emptyStudy()
    const old = saved && saved.study && typeof saved.study === 'object' ? saved.study : null
    if (old) {
      study.updatedAt = Number.isFinite(Number(old.updatedAt)) ? Number(old.updatedAt) : null
      study.model = typeof old.model === 'string' ? old.model : null
      study.minuteReview = cleanStudyText(old.minuteReview, 1200)
      study.keyPoints = (Array.isArray(old.keyPoints) ? old.keyPoints : [])
        .map(item => cleanStudyText(item, 180)).filter(Boolean).slice(0, 10)
      study.confusions = (Array.isArray(old.confusions) ? old.confusions : [])
        .map(item => cleanStudyText(item, 260)).filter(Boolean).slice(0, 8)
      study.quiz = (Array.isArray(old.quiz) ? old.quiz : [])
        .map(item => item && typeof item === 'object' ? {
          id: String(item.id || ''),
          question: cleanStudyText(item.question, 420),
          answer: cleanStudyText(item.answer, 420),
          explanation: cleanStudyText(item.explanation, 700),
        } : null)
        .filter(item => item && item.question && item.answer).slice(0, 8)
        .map((item, index) => ({ ...item, id: item.id || `q${index + 1}` }))
      if (study.updatedAt && (study.minuteReview || study.quiz.length)) study.status = 'done'
    }
    this.study = study
    this.learning = normalizeLearning(saved?.learning, this.currentMeetingId || String(saved?.meetingId || ''))
    this.revisions = (Array.isArray(saved?.revisions) ? saved.revisions : [])
      .filter(item => item && typeof item === 'object' && ['title', 'summary', 'node'].includes(item.kind))
      .slice(-80)
      .map((item, index) => ({
        id: String(item.id || `rev-${Number(item.at) || 0}-${index}`),
        at: Number(item.at) || Number(saved?.savedAt) || 0,
        kind: item.kind,
        targetId: String(item.targetId || ''),
        label: cleanStudyText(item.label, 120),
        before: String(item.before ?? ''),
        after: String(item.after ?? ''),
      }))
  }

  loadSavedSession() {
    try {
      if (!fs.existsSync(this.sessionPath())) return false
      const saved = JSON.parse(fs.readFileSync(this.sessionPath(), 'utf8'))
      if (saved.meetingId !== this.currentMeetingId) return false
      if (saved.summary && typeof saved.summary.text === 'string') {
        this.summary.text = saved.summary.text
        this.summary.updatedAt = Number.isFinite(saved.summary.updatedAt) ? saved.summary.updatedAt : null
        this.summary.model = typeof saved.summary.model === 'string' ? saved.summary.model : null
      }
      if (Array.isArray(saved.qa)) {
        this.qa = saved.qa.filter(q => q && typeof q.question === 'string').slice(-30).map(q => ({
          id: String(q.id || `qa-${Date.now()}`),
          question: q.question,
          answer: typeof q.answer === 'string' ? q.answer : '',
          status: q.status === 'done' ? 'done' : (q.status === 'error' ? 'error' : 'error'),
          error: q.status === 'done' ? null : (q.error || '上次回答被中断，请重新提问'),
          createdAt: Number(q.createdAt) || Date.now(),
          updatedAt: Number(q.updatedAt) || null,
        }))
      }
      if (this.summary.text) {
        this.lastSummaryAttemptAt = this.summary.updatedAt || Date.now()
      }
      this.loadStudyExtras(saved)
      return Boolean(this.summary.text || this.qa.length || this.study.status === 'done' || this.revisions.length
        || this.learning.review || this.learning.mapNodes.length || this.learning.versions.length)
    } catch (error) {
      this.log('warn', `could not read saved session: ${errorText(error)}`)
      return false
    }
  }

  saveSession() {
    if (!this.currentMeetingId) return false
    try {
      const sessionPath = this.sessionPath()
      // Merge with the last on-disk object so unknown top-level/sidecar fields
      // survive a round trip through this version. A corrupt existing file is
      // an error, not permission to overwrite the only copy.
      let existing = {}
      if (fs.existsSync(sessionPath)) {
        const prior = JSON.parse(fs.readFileSync(sessionPath, 'utf8'))
        if (!isPlainObject(prior)) throw new Error('existing session is not an object')
        existing = prior
      }
      const existingSummary = isPlainObject(existing.summary) ? existing.summary : {}
      const existingMap = isPlainObject(existing.mindmap) ? existing.mindmap : {}
      const existingStudy = isPlainObject(existing.study) ? existing.study : {}
      const data = {
        ...existing,
        version: 2,
        savedAt: Date.now(),
        meetingId: this.currentMeetingId,
        folderPath: this.meetily.folderPath,
        title: this.meetily.title,
        meetingCreatedAt: this.meetily.createdAt,
        transcripts: this.transcripts,
        summary: {
          ...existingSummary,
          text: this.summary.text,
          updatedAt: this.summary.updatedAt,
          model: this.summary.model,
          status: this.summary.status,
          error: this.summary.error,
          trigger: this.summary.trigger,
        },
        mindmap: { ...existingMap, ...this.mindmap },
        qa: this.qa,
        study: { ...existingStudy, ...this.study },
        learning: this.learning,
        revisions: this.revisions,
      }
      const result = writeJsonAtomic(sessionPath, data)
      if (!result.ok) throw new Error(result.error)
      this.saveError = null
      return true
    } catch (error) {
      this.saveError = `保存失败：${errorText(error)}`
      this.log('warn', `could not save session: ${errorText(error)}`)
      return false
    }
  }

  // Keep the last cloud lecture readable after a DSH/plugin reload. Only files
  // written by this cloud recorder are eligible; legacy Meetily imports are not.
  restoreRecentCloudSession(preferredMeetingId = null) {
    try {
      if (!fs.existsSync(this.sessionsDir)) return false
      const candidates = []
      for (const file of fs.readdirSync(this.sessionsDir)) {
        if (!file.endsWith('.json')) continue
        const fullPath = path.join(this.sessionsDir, file)
        try {
          const stat = fs.statSync(fullPath)
          const saved = JSON.parse(fs.readFileSync(fullPath, 'utf8'))
          if (saved.version !== 2 || !String(saved.meetingId || '').startsWith('cloud-')
            || !Array.isArray(saved.transcripts) || saved.transcripts.length === 0) continue
          candidates.push({ saved, mtime: stat.mtimeMs })
        } catch { /* skip an unreadable or half-written individual session */ }
      }
      candidates.sort((a, b) => b.mtime - a.mtime)
      const chosen = preferredMeetingId
        ? candidates.find(candidate => String(candidate.saved.meetingId) === String(preferredMeetingId))
        : candidates[0]
      const saved = chosen?.saved
      if (!saved) return false
      this.currentMeetingId = String(saved.meetingId)
      this.fingerprint = ''
      this.transcripts = saved.transcripts
        .filter(t => t && String(t.text || '').trim())
        .map((t, index) => ({
          id: String(t.id || `saved-${index + 1}`),
          text: String(t.text).trim(),
          timestamp: t.timestamp == null ? mmss(t.start) : String(t.timestamp),
          start: Number.isFinite(Number(t.start)) ? Number(t.start) : null,
          end: Number.isFinite(Number(t.end)) ? Number(t.end) : null,
          duration: Number.isFinite(Number(t.duration)) ? Number(t.duration) : null,
          speaker: t.speaker == null ? null : String(t.speaker),
        }))
      if (!this.transcripts.length) return false
      const chars = this.transcripts.reduce((sum, t) => sum + t.text.length, 0)
      const savedAt = Number.isFinite(Number(saved.savedAt)) ? Number(saved.savedAt) : null
      this.meetily = {
        ...this.meetily,
        connected: false,
        error: null,
        readErrors: 0,
        meetingId: this.currentMeetingId,
        title: String(saved.title || '课堂录音'),
        createdAt: saved.meetingCreatedAt || null,
        chars,
        lastChangeAt: savedAt,
        lastSnapshotAt: savedAt,
        source: 'cloud-saved',
        recordingActive: false,
        finalizing: false,
        folderPath: saved.folderPath || null,
      }
      this.summary = {
        text: typeof saved.summary?.text === 'string' ? saved.summary.text : '',
        status: typeof saved.summary?.text === 'string' && saved.summary.text ? 'done' : 'idle',
        error: null,
        updatedAt: Number.isFinite(Number(saved.summary?.updatedAt)) ? Number(saved.summary.updatedAt) : null,
        trigger: null,
        model: typeof saved.summary?.model === 'string' ? saved.summary.model : null,
      }
      this.mindmap = emptyMindmap()
      if (saved.mindmap && Array.isArray(saved.mindmap.nodes) && saved.mindmap.nodes.length > 1) {
        try {
          const restoredMap = sanitizeMindmap(saved.mindmap, Number(this.config.maxMindmapNodes) || DEFAULTS.maxMindmapNodes)
          const validIds = new Set(restoredMap.nodes.map(n => n.id))
          for (const node of (Array.isArray(saved.learning?.mapNodes) ? saved.learning.mapNodes : [])) {
            if (node && typeof node.id === 'string') validIds.add(node.id)
          }
          let seq = Math.max(1, Number(saved.mindmap.nextNodeSeq) || 1)
          for (const node of restoredMap.nodes) {
            const match = /^m(\d+)$/.exec(node.id)
            if (match) seq = Math.max(seq, Number(match[1]) + 1)
          }
          const restoredMarks = {}
          if (saved.mindmap.marks && typeof saved.mindmap.marks === 'object') {
            for (const [id, value] of Object.entries(saved.mindmap.marks)) {
              if (!validIds.has(id) || !value || typeof value !== 'object') continue
              const mark = {}
              if (value.important === true) mark.important = true
              if (value.unfamiliar === true) mark.unfamiliar = true
              if (Object.keys(mark).length) restoredMarks[id] = mark
            }
          }
          const restoredHistory = Array.isArray(saved.mindmap.history)
            ? saved.mindmap.history.filter(item => item && typeof item === 'object').slice(-60)
            : []
          this.mindmap = {
            ...emptyMindmap(),
            ...saved.mindmap,
            title: restoredMap.title,
            nodes: restoredMap.nodes,
            status: 'done',
            error: null,
            updatedAt: Number.isFinite(Number(saved.mindmap.updatedAt)) ? Number(saved.mindmap.updatedAt) : null,
            trigger: typeof saved.mindmap.trigger === 'string' ? saved.mindmap.trigger : null,
            model: typeof saved.mindmap.model === 'string' ? saved.mindmap.model : null,
            backend: ['local', 'cloud', 'legacy-cloud'].includes(saved.mindmap.backend)
              ? saved.mindmap.backend
              : (/^ollama\//.test(String(saved.mindmap.model || '')) ? 'local'
                : (typeof saved.mindmap.model === 'string' && saved.mindmap.model ? 'legacy-cloud' : null)),
            cursor: Math.max(0, Math.min(this.transcripts.length, Number(saved.mindmap.cursor) || 0)),
            nextNodeSeq: seq,
            marks: restoredMarks,
            history: restoredHistory,
            lastRun: saved.mindmap.lastRun && typeof saved.mindmap.lastRun === 'object' ? saved.mindmap.lastRun : null,
          }
        } catch { /* an invalid old map can simply be redrawn */ }
      }
      this.qa = Array.isArray(saved.qa) ? saved.qa.slice(-30).map(q => ({
        id: String(q.id || `qa-${Date.now()}`),
        question: String(q.question || ''),
        answer: typeof q.answer === 'string' ? q.answer : '',
        status: q.status === 'done' ? 'done' : 'error',
        error: q.status === 'done' ? null : (q.error || '上次回答被中断，请重新提问'),
        createdAt: Number(q.createdAt) || Date.now(),
        updatedAt: Number(q.updatedAt) || null,
      })) : []
      this.loadStudyExtras(saved)
      this.changeVersion = 1
      this.lastSummarizedVersion = this.summary.text ? 1 : 0
      this.lastSummaryAttemptAt = this.summary.updatedAt || 0
      this.firstLiveChangeAt = 0
      this.bump()
      return true
    } catch (error) {
      this.log('warn', `could not restore recent cloud lecture: ${errorText(error)}`)
      return false
    }
  }

  cloudLibrary() {
    const items = []
    try {
      if (!fs.existsSync(this.sessionsDir)) return items
      for (const file of fs.readdirSync(this.sessionsDir)) {
        if (!file.startsWith('cloud-') || !file.endsWith('.json')) continue
        try {
          const saved = JSON.parse(fs.readFileSync(path.join(this.sessionsDir, file), 'utf8'))
          if (saved.version !== 2 || !String(saved.meetingId || '').startsWith('cloud-')
            || !Array.isArray(saved.transcripts)) continue
          const transcripts = saved.transcripts.filter(t => t && String(t.text || '').trim())
          if (!transcripts.length) continue
          const createdAt = Date.parse(saved.meetingCreatedAt || '') || Number(saved.savedAt) || Date.parse(saved.title || '') || 0
          const lastEnd = Math.max(0, ...transcripts.map(t => Number(t.end) || 0))
          const durationSec = Math.max(lastEnd, transcripts.reduce((sum, t) => sum + (Number(t.duration) || 0), 0))
          const nodes = Array.isArray(saved.mindmap?.nodes) ? saved.mindmap.nodes : []
          items.push({
            id: String(saved.meetingId),
            title: String(saved.mindmap?.title || saved.title || '课堂录音'),
            originalTitle: String(saved.title || '课堂录音'),
            createdAt,
            savedAt: Number(saved.savedAt) || createdAt,
            durationSec: Math.round(durationSec),
            transcriptCount: transcripts.length,
            chars: transcripts.reduce((sum, t) => sum + String(t.text).trim().length, 0),
            summaryChars: String(saved.summary?.text || '').length,
            nodes: Math.max(0, nodes.length - 1),
            marked: Object.values(saved.mindmap?.marks || {}).filter(m => m && (m.important || m.unfamiliar)).length,
            current: String(saved.meetingId) === String(this.currentMeetingId || ''),
          })
        } catch { /* ignore an unreadable individual saved lecture */ }
      }
    } catch (error) {
      this.log('warn', `could not list saved lectures: ${errorText(error)}`)
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }

  selectSavedSession(meetingId) {
    if (this.learningJob) {
      return { ok: false, status: 409, error: '正式复习版正在整合，请等完成或先取消，再切换课堂。' }
    }
    if (this.cloud.recording || this.cloud.finalizing || this.cloud.pending > 0) {
      return { ok: false, status: 409, error: '正在听课或保存录音，请先结束并保存，再切换课堂。' }
    }
    if (this.summaryBusy || this.qaBusy || this.mindmapBusy) {
      return { ok: false, status: 409, error: '云端笔记、导图或答疑正在处理，请稍等完成后再切换课堂。' }
    }
    const item = this.cloudLibrary().find(entry => entry.id === String(meetingId))
    if (!item) return { ok: false, status: 404, error: '没有找到这堂课堂记录。' }
    if (String(meetingId) === String(this.currentMeetingId || '') && this.transcripts.length) {
      return { ok: true, selected: String(meetingId), state: this.publicState() }
    }
    if (!this.restoreRecentCloudSession(item.id)) return { ok: false, status: 500, error: '这堂课堂记录暂时无法打开。' }
    this.log('info', `opened saved cloud lecture ${item.id} from workspace library`)
    return { ok: true, selected: item.id, state: this.publicState() }
  }

  resetForMeeting(meeting) {
    for (const controller of [this.summaryAbort, this.qaAbort, this.mindmapAbort, this.studyAbort]) {
      try { controller?.abort() } catch { /* already finished */ }
    }
    this.sessionToken += 1
    this.currentMeetingId = meeting.id
    this.fingerprint = ''
    this.transcripts = []
    this.changeVersion = 0
    this.lastSummarizedVersion = 0
    this.lastSummaryAttemptAt = 0
    this.summaryBusy = false
    this.qaBusy = false
    this.mindmapBusy = false
    this.studyBusy = false
    this.summaryAbort = null
    this.qaAbort = null
    this.mindmapAbort = null
    this.studyAbort = null
    if (this.learningJob) {
      if (this.learningJob.timeoutId) clearTimeout(this.learningJob.timeoutId)
      try { this.learningJob.controller?.abort() } catch { /* already finished */ }
    }
    this.learningJob = null
    this.learningBusy = false
    this.mindmapNeedFinal = false
    if (this.mindmapDrainTimer) clearTimeout(this.mindmapDrainTimer)
    this.mindmapDrainTimer = null
    this.mindmapAttemptAt = 0
    this.firstLiveChangeAt = 0
    this.lastChangeAt = null
    this.pendingBootstrap = false
    this.summary = { text: '', status: 'idle', error: null, updatedAt: null, trigger: null, model: null }
    this.mindmap = emptyMindmap()
    this.qa = []
    this.study = emptyStudy()
    this.learning = emptyLearning(meeting.id)
    this.saveError = null
    this.revisions = []
    this.pendingBootstrap = false
    this.meetily = {
      connected: true,
      error: null,
      readErrors: 0,
      meetingId: meeting.id,
      title: String(meeting.title ?? ''),
      createdAt: meeting.created_at == null ? null : String(meeting.created_at),
      chars: 0,
      lastChangeAt: null,
      source: null,
      recordingActive: false,
      finalizing: false,
      folderPath: meeting.folder_path == null ? null : String(meeting.folder_path),
    }
    return this.loadSavedSession()
  }

  applyTranscripts(rows, kind) {
    this.transcripts = rows
    this.fingerprint = fingerprintOf(rows)
    this.changeVersion += 1
    const now = Date.now()
    this.lastChangeAt = now
    this.meetily.chars = rows.reduce((n, r) => n + r.text.length, 0)
    this.meetily.lastChangeAt = now
    if (kind === 'live-first') this.firstLiveChangeAt = now
    if (kind === 'initial' || kind === 'migrated') {
      this.lastSummarizedVersion = this.summary.text ? this.changeVersion : 0
    }
    this.log('info', `transcript ${kind}: ${rows.length} segments, ${this.meetily.chars} chars, meeting ${this.currentMeetingId}`)
  }

  liveMeetingId(folderPath) {
    const key = path.resolve(String(folderPath)).toLowerCase()
    return 'live-' + createHash('sha1').update(key).digest('hex').slice(0, 16)
  }

  findActiveRecordingFolder() {
    let entries
    try { entries = fs.readdirSync(this.recordingsDir, { withFileTypes: true }) } catch { return null }
    let newest = null
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const folderPath = path.join(this.recordingsDir, entry.name)
      let stat
      try { stat = fs.statSync(folderPath) } catch { continue }
      const metadata = readJsonFile(path.join(folderPath, 'metadata.json'))
      if (!metadata || metadata.status !== 'recording') continue
      if (!newest || stat.mtimeMs > newest.mtimeMs) newest = { folderPath, mtimeMs: stat.mtimeMs, metadata }
    }
    return newest
  }

  readFolderSnapshot(folderPath) {
    const metadata = readJsonFile(path.join(folderPath, 'metadata.json'))
    if (!metadata || typeof metadata !== 'object') return null
    let rows = []
    let transcriptExists = false
    let transcriptError = null
    try {
      const raw = fs.readFileSync(path.join(folderPath, 'transcripts.json'), 'utf8')
      transcriptExists = true
      const parsed = JSON.parse(raw)
      rows = normalizeSegments(parsed && parsed.segments)
    } catch (error) {
      if (error?.code !== 'ENOENT') transcriptError = errorText(error)
    }
    return { folderPath, metadata, rows, transcriptExists, transcriptError }
  }

  async readDatabase() {
    if (!fs.existsSync(this.dbPath)) throw new Error('找不到 Meetily 数据库，请确认 Meetily 已至少启动一次。')
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(this.dbPath, { readOnly: true, timeout: 1500 })
    try {
      let meeting = db.prepare('SELECT id, title, created_at, updated_at, folder_path FROM meetings ORDER BY created_at DESC, updated_at DESC LIMIT 1').get()
      let rows = []
      if (meeting) {
        rows = db.prepare('SELECT id, transcript, timestamp, audio_start_time, audio_end_time, duration, speaker FROM transcripts WHERE meeting_id = ? ORDER BY audio_start_time ASC, timestamp ASC').all(meeting.id)
        meeting = { ...meeting, id: String(meeting.id), title: String(meeting.title ?? '') }
      }
      return { meeting: meeting || null, rows: normalizeRows(rows) }
    } finally {
      db.close()
    }
  }

  liveTarget(snapshot, id) {
    return {
      id,
      title: String(snapshot.metadata.meeting_name || path.basename(snapshot.folderPath).replace(/_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/, '')),
      created_at: snapshot.metadata.created_at ?? null,
      folder_path: snapshot.folderPath,
    }
  }

  syncLiveSession(target, snapshot, recordingActive, finalizing) {
    const liveId = this.bridgeSessionId || target.id
    const oldFlags = `${this.meetily.source}|${this.meetily.recordingActive}|${this.meetily.finalizing}`
    if (this.currentMeetingId !== liveId) {
      this.resetForMeeting({ ...target, id: liveId })
      this.meetily.source = 'recording-json'
      this.meetily.recordingActive = recordingActive
      this.meetily.finalizing = finalizing
      if (snapshot.rows.length) {
        this.applyTranscripts(snapshot.rows, 'live-first')
        this.bump()
        this.saveSession()
      } else {
        this.bump()
      }
      return
    }
    this.meetily.connected = true
    this.meetily.error = null
    this.meetily.readErrors = 0
    this.meetily.title = target.title
    this.meetily.createdAt = target.created_at == null ? null : String(target.created_at)
    this.meetily.folderPath = target.folder_path
    this.meetily.source = 'recording-json'
    this.meetily.recordingActive = recordingActive
    this.meetily.finalizing = finalizing
    let changed = false
    if (!snapshot.transcriptError) {
      const fp = fingerprintOf(snapshot.rows)
      if (fp !== this.fingerprint) {
        this.applyTranscripts(snapshot.rows, this.firstLiveChangeAt ? 'live' : 'live-first')
        changed = true
        this.saveSession()
      }
    }
    if (changed || oldFlags !== `${this.meetily.source}|${this.meetily.recordingActive}|${this.meetily.finalizing}`) this.bump()
  }

  adoptSavedMeeting(meeting, rows) {
    const carriedSummary = { ...this.summary }
    const carriedQa = this.qa.map(q => ({ ...q }))
    const carriedAttemptAt = this.lastSummaryAttemptAt
    const oldLiveId = this.currentMeetingId
    const saved = this.resetForMeeting(meeting)
    if (!saved) {
      if (carriedSummary.text) this.summary = { ...carriedSummary, status: 'done', error: null }
      this.qa = carriedQa
    } else {
      if (carriedSummary.text && !this.summary.text) this.summary = { ...carriedSummary, status: 'done', error: null }
      if (carriedQa.length) {
        const byId = new Map([...this.qa, ...carriedQa].map(q => [q.id, q]))
        this.qa = [...byId.values()].sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0)).slice(-30)
      }
    }
    this.meetily.source = 'sqlite'
    this.meetily.recordingActive = false
    this.meetily.finalizing = false
    const now = Date.now()
    this.transcripts = rows
    this.fingerprint = fingerprintOf(rows)
    this.changeVersion = rows.length ? 1 : 0
    this.meetily.chars = rows.reduce((n, r) => n + r.text.length, 0)
    this.meetily.lastChangeAt = now
    this.meetily.lastSnapshotAt = now
    this.lastChangeAt = rows.length ? now : null
    this.lastSummarizedVersion = this.summary.text ? this.changeVersion : 0
    if (this.summary.text) this.lastSummaryAttemptAt = carriedAttemptAt || this.summary.updatedAt || now
    this.firstLiveChangeAt = 0
    this.pendingBootstrap = Boolean(rows.length && !this.summary.text)
    this.bridgeFolderPath = null
    this.bridgeSessionId = null
    this.bridgeSeenAt = 0
    this.log('info', `live session ${oldLiveId} saved as ${meeting.id}; ${rows.length} final segments carried, summary=${this.summary.text ? 'kept' : 'pending'}, qa=${this.qa.length}`)
    this.saveSession()
    if (oldLiveId !== meeting.id) {
      try { fs.unlinkSync(path.join(this.sessionsDir, `${safeId(oldLiveId)}.json`)) } catch { /* already gone or in use */ }
    }
    this.bump()
  }

  async poll() {
    if (this.busyPolling) return
    this.busyPolling = true
    try {
      const snapshotAt = Date.now()
      let dbError = null
      let dbMeeting = null
      let dbRows = []
      try {
        const db = await this.readDatabase()
        dbMeeting = db.meeting
        dbRows = db.rows
      } catch (error) {
        dbError = errorText(error)
      }

      const active = this.findActiveRecordingFolder()
      if (active) {
        const key = path.resolve(active.folderPath)
        if (this.bridgeFolderPath !== key) {
          this.bridgeFolderPath = key
          this.bridgeSessionId = this.liveMeetingId(key)
        }
        this.bridgeSeenAt = Date.now()
      }

      let live = null
      if (this.bridgeFolderPath) {
        live = this.readFolderSnapshot(this.bridgeFolderPath)
        if (!live) {
          if (this.currentMeetingId === this.bridgeSessionId) {
            this.meetily.lastSnapshotAt = snapshotAt
            this.bump()
            return
          }
          this.bridgeFolderPath = null
          this.bridgeSessionId = null
          this.bridgeSeenAt = 0
        }
      }

      if (live) {
        const activeBridge = Boolean(active && samePath(active.folderPath, this.bridgeFolderPath))
        const isRecording = activeBridge || String(live.metadata.status ?? '') === 'recording'
        if (isRecording) {
          this.bridgeSeenAt = Date.now()
          this.syncLiveSession(this.liveTarget(live, this.bridgeSessionId), live, true, false)
          this.considerAuto()
          return
        }

        const matchesDb = Boolean(dbMeeting && samePath(dbMeeting.folder_path, this.bridgeFolderPath))
        const graceMs = Math.max(15000, Number(this.config.finalizeGraceMs) || DEFAULTS.finalizeGraceMs)
        const withinGrace = Date.now() - this.bridgeSeenAt < graceMs
        if (!matchesDb && (withinGrace || !dbMeeting)) {
          this.syncLiveSession(this.liveTarget(live, this.bridgeSessionId), live, false, true)
          return
        }
        if (matchesDb && (this.summaryBusy || this.qaBusy)) {
          // Keep the stable live session until an in-flight cloud request has
          // landed, otherwise its result would be written to the wrong session.
          this.syncLiveSession(this.liveTarget(live, this.bridgeSessionId), live, false, true)
          return
        }
      }

      if (dbError) {
        this.meetily.lastSnapshotAt = snapshotAt
        this.meetily.readErrors = (this.meetily.readErrors || 0) + 1
        if (this.meetily.readErrors >= 3) {
          this.meetily.connected = false
          this.meetily.error = `暂时读不到 Meetily 新转写：${dbError}`
        }
        this.bump()
        return
      }

      this.meetily.connected = true
      this.meetily.error = null
      this.meetily.readErrors = 0
      this.meetily.lastSnapshotAt = snapshotAt
      if (!dbMeeting) {
        if (live && this.currentMeetingId === this.bridgeSessionId) {
          this.syncLiveSession(this.liveTarget(live, this.bridgeSessionId), live, false, true)
          return
        }
        this.meetily.meetingId = null
        this.meetily.title = ''
        this.meetily.chars = 0
        this.meetily.source = 'sqlite'
        this.meetily.recordingActive = false
        this.meetily.finalizing = false
        this.meetily.folderPath = null
        this.bump()
        return
      }

      if (live && this.currentMeetingId === this.bridgeSessionId && this.meetily.source === 'recording-json') {
        this.adoptSavedMeeting(dbMeeting, dbRows)
        this.considerAuto()
        return
      }

      this.meetily.source = 'sqlite'
      this.meetily.recordingActive = false
      this.meetily.finalizing = false
      this.bridgeFolderPath = null
      this.bridgeSessionId = null
      this.bridgeSeenAt = 0
      const fp = fingerprintOf(dbRows)
      if (dbMeeting.id !== this.currentMeetingId || this.meetily.folderPath !== (dbMeeting.folder_path || null)) {
        const hadInitialMeeting = this.initialMeetingSeen
        this.initialMeetingSeen = true
        const saved = this.resetForMeeting(dbMeeting)
        if (dbRows.length) {
          let kind = 'initial'
          if (hadInitialMeeting) kind = 'live-first'
          this.applyTranscripts(dbRows, kind)
          this.pendingBootstrap = !saved
        }
        this.bump()
        this.saveSession()
      } else if (fp !== this.fingerprint) {
        const kind = this.firstLiveChangeAt ? 'live' : 'live-first'
        this.applyTranscripts(dbRows, kind)
        this.bump()
        this.saveSession()
      } else {
        this.meetily.chars = dbRows.reduce((n, r) => n + r.text.length, 0)
      }
      this.considerAuto()
    } catch (error) {
      this.meetily.readErrors = (this.meetily.readErrors || 0) + 1
      this.meetily.lastSnapshotAt = Date.now()
      if (this.meetily.readErrors >= 3) this.meetily.error = `暂时读不到 Meetily 新转写：${errorText(error)}`
      this.bump()
    } finally {
      this.busyPolling = false
    }
  }

  considerAuto() {
    if (this.summaryBusy || !this.transcripts.length) return
    const now = Date.now()
    if (this.pendingBootstrap && !this.bootstrapAttempted && this.config.bootstrapExisting !== false) {
      this.bootstrapAttempted = true
      this.pendingBootstrap = false
      this.startSummary('bootstrap')
      return
    }
    if (this.summary.text) {
      if (this.changeVersion > this.lastSummarizedVersion && now - this.lastSummaryAttemptAt >= this.intervalMs) {
        this.startSummary('auto')
      }
      return
    }
    if (this.firstLiveChangeAt && this.changeVersion > this.lastSummarizedVersion
      && now - this.firstLiveChangeAt >= this.intervalMs && now - this.lastSummaryAttemptAt >= this.intervalMs) {
      this.startSummary('auto')
    }
  }

  considerMindmap(trigger = 'auto') {
    if (this.mindmapBusy || !this.transcripts.length) return false
    if (this.mindmap.cursor >= this.transcripts.length) return false
    const now = Date.now()
    if (trigger === 'auto') {
      if (!this.cloud.recording) return false
      if (!this.mindmap.nextRunAt) {
        this.mindmap = { ...this.mindmap, nextRunAt: now + this.mindmapIntervalMs }
        this.bump()
        this.saveSession()
        this.scheduleMindmapDrain('auto')
        return false
      }
      if (now < this.mindmap.nextRunAt) {
        this.scheduleMindmapDrain('auto')
        return false
      }
    }
    return this.startMindmap(trigger)
  }

  scheduleMindmapDrain(trigger = 'auto') {
    if (this.mindmapDrainTimer) clearTimeout(this.mindmapDrainTimer)
    this.mindmapDrainTimer = null
    if (this.mindmapBusy || this.mindmap.cursor >= this.transcripts.length) return
    const now = Date.now()
    const due = Math.max(now, Number(this.mindmap.nextRunAt) || now)
    const delay = Math.min(2147483000, Math.max(100, due - now))
    this.mindmapDrainTimer = setTimeout(() => {
      this.mindmapDrainTimer = null
      if (this.mindmapBusy || this.mindmap.cursor >= this.transcripts.length) return
      if (!this.cloud.recording && !this.mindmapNeedFinal) return
      const nextTrigger = (trigger === 'final' || this.mindmapNeedFinal) ? 'final' : 'auto'
      this.startMindmap(nextTrigger)
    }, delay)
    this.mindmapDrainTimer.unref?.()
  }

  buildMindmapPrompt(previous, delta, title, startCursor, maxOps, review = false) {
    const parts = [`课程标题：${title || '课堂录音'}`]
    if (previous.nodes.length) {
      const compactNodes = previous.nodes.map(n => ({ id: n.id, label: n.label, parent: n.parent }))
      parts.push(`【现有导图（节点 id 永久不变，必须沿用，禁止重画或重新编号）】\n${JSON.stringify({ title: previous.title || title, nodes: compactNodes })}`)
    } else {
      parts.push('【现有导图】\n只有空根节点。请先建立最少的顶层知识骨架，之后随课堂增量生长。')
    }
    const transcriptHeading = review
      ? '【本堂全部已有转写（手动云端审校；可能含同音错字、断句和未说完的话）】'
      : `【本次只新增的课堂转写（从第 ${startCursor + 1} 段起；可能含同音错字、断句和未说完的话）】`
    parts.push(`${transcriptHeading}\n${formatTranscript(delta, 30000)}`)
    parts.push([
      review
        ? '请对照本堂转写手动审校现有导图：优先纠正错名和错误归属，补上重要漏点，保留已有正确内容和永久节点 id；只返回修改操作，不要重画整张图。'
        : '请只整理这段新增转写给现有导图带来的知识变化，输出最小修改操作列表。不要重画整张图，也不要重复加入已经存在的节点。',
      '只输出一个合法 JSON 对象，不要 Markdown、推理过程或解释：{"ops":[...]}',
      '可用操作（最多 ' + maxOps + ' 项）：',
      '- 新增：{"op":"add","id":"本批唯一的临时引用","parent":"已有节点id，或本次先前新增节点的临时引用","label":"知识点短标签"}',
      '- 改名：{"op":"rename","id":"普通节点的已有id","parent":"","label":"更准确的短标签"}（root 是固定容器，禁止改名或移动 root）',
      '- 移动：{"op":"move","id":"已有节点id","parent":"新的父节点id","label":""}',
      '规则：',
      '- 每项操作都必须包含 op、id、parent、label 四个字符串字段；不用的字段填空字符串 ""，尤其新增的 label 绝不能省略。',
      '- 没有足够的新知识就返回 {"ops":[]}。只有确实增加、纠错或归类时才改。',
      '- 优先复用已有节点id和临时引用，不要随意改已有节点名称，不要重复近义节点。新增的 id 只是本批临时引用，系统会分配永久 id。',
      '- parent 必须填节点 id（如 root、m1），不要填节点文字标签；本次先前新增的节点可以用它的临时 id 作 parent。',
      '- 把课程主题作为 root 下的一个普通分支，不要为了放课程主题而改名 root；不要新增与 root 当前标签同名的子节点。',
      '- 每个新增节点要有最贴切的父节点：先检查旧图能否挂入，否则再用 root。零碎句子不要都挂 root；不要把例子、限定词、同一知识点的同义改写拆成多个节点。',
      '- 标签用中文短术语，最好不超过 16 个汉字，不写“第一点/概念：”这类编号或前缀，不写整段句子。',
      '- 只提炼老师明确在本次转写中讲到的内容。明显的同音错字可结合图和上下文纠正；不确定的听写疑点不要写成确定事实，也不要补写课堂没讲的例子、结论或推导。',
      '- 抽象梳理出少量清晰的分支；宁少勿滥，避免把一级分类、二级知识点、例子混在同一层。',
      ...(review ? ['- 本轮是审校：不要删除节点；确实无转写依据的错误标签可以改成中性的“待核对：…”或更贴切且不超出原文的标签。'] : []),
    ].join('\n'))
    return parts.join('\n\n')
  }

  async ollamaChat(model, prompt, signal) {
    const base = String(this.config.ollamaUrl || DEFAULTS.ollamaUrl).replace(/\/+$/, '')
    const fetchImpl = this.config.ollamaFetch || globalThis.fetch
    if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持本地模型 HTTP 调用。')
    let response
    try {
      response = await fetchImpl(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model,
          stream: false,
          think: false,
          keep_alive: String(this.config.mindmapKeepAlive || DEFAULTS.mindmapKeepAlive),
          format: MINDMAP_OPS_SCHEMA,
          messages: [
            { role: 'system', content: MINDMAP_SYSTEM },
            { role: 'user', content: prompt },
          ],
          options: {
            temperature: 0.1,
            num_predict: Math.max(200, Math.min(4000, Number(this.config.mindmapMaxTokens) || DEFAULTS.mindmapMaxTokens)),
            num_ctx: Math.max(2048, Math.min(32768, Number(this.config.mindmapContextTokens) || DEFAULTS.mindmapContextTokens)),
            num_thread: Math.max(1, Math.min(16, Number(this.config.mindmapNumThread) || DEFAULTS.mindmapNumThread)),
          },
        }),
      })
    } catch (error) {
      if (signal?.aborted) throw new Error('本地导图模型响应超时或已取消；上一版保持不变。')
      throw new Error(`无法连接本机 Ollama（${errorText(error)}）；上一版保持不变。请确认 Ollama 正在运行。`)
    }
    const rawResponse = await response.text()
    if (!response.ok) {
      if (response.status === 404) throw new Error(`本地模型 ${model} 尚未就绪，请先在本机下载；上一版保持不变。`)
      let detail = rawResponse.slice(0, 300)
      try { detail = JSON.parse(rawResponse).error || detail } catch { /* keep short raw text */ }
      throw new Error(`Ollama 返回 HTTP ${response.status}：${detail}`)
    }
    let data
    try { data = JSON.parse(rawResponse) } catch { throw new Error('Ollama 返回了无法解析的响应；上一版保持不变。') }
    return {
      content: String(data.message?.content || '').trim(),
      doneReason: String(data.done_reason || ''),
      evalCount: Number(data.eval_count) || 0,
      promptEvalCount: Number(data.prompt_eval_count) || 0,
    }
  }

  startMindmap(trigger = 'auto') {
    if (this.mindmapBusy) return false
    if (!this.transcripts.length) {
      this.mindmap = { ...this.mindmap, status: 'error', error: '还没有收到转写。请先点“开始听课”，等第一段识别完成。' }
      this.bump()
      return false
    }
    let cursor = Math.max(0, Math.min(this.transcripts.length, Number(this.mindmap.cursor) || 0))
    const manual = trigger === 'manual'
    const delta = []
    let endCursor = cursor
    if (manual) {
      // 手动“云端审校”由用户主动付费触发，对照全堂转写检查整图；不限游标之前
      // 的旧段，所以自动小模型已处理过的漏点也能请求 API 补强。
      delta.push(...this.transcripts)
      endCursor = this.transcripts.length
    } else {
      if (cursor >= this.transcripts.length) return false
      const maxSegments = Math.max(1, Number(this.config.mindmapAutoMaxSegments) || DEFAULTS.mindmapAutoMaxSegments)
      const maxChars = Math.max(200, Number(this.config.mindmapAutoMaxChars) || DEFAULTS.mindmapAutoMaxChars)
      let chars = 0
      while (endCursor < this.transcripts.length && delta.length < maxSegments) {
        const row = this.transcripts[endCursor]
        const length = String(row.text || '').length
        if (delta.length > 0 && chars + length > maxChars) break
        delta.push(row)
        chars += length
        endCursor += 1
      }
    }
    if (!delta.length) return false
    if (manual && this.mindmapDrainTimer) {
      clearTimeout(this.mindmapDrainTimer)
      this.mindmapDrainTimer = null
    }
    const previous = { title: this.mindmap.title, nodes: this.mindmap.nodes.map(n => ({ ...n })) }
    const snapshotLength = endCursor
    const localModel = String(this.config.mindmapAutoModel || DEFAULTS.mindmapAutoModel)
    const cloudModel = `${this.config.provider}/${this.config.model}`
    const stateModel = manual ? cloudModel : `ollama/${localModel}`
    const controller = new AbortController()
    const token = this.sessionToken
    const now = Date.now()
    let timedOut = false
    const timeoutMs = Math.max(5000, Number(this.config.mindmapTimeoutMs) || DEFAULTS.mindmapTimeoutMs)
    const timeoutId = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
    timeoutId.unref?.()
    this.mindmapBusy = true
    this.mindmapAbort = controller
    this.mindmapAttemptAt = now
    this.mindmap = { ...this.mindmap, status: 'thinking', error: null, trigger, requestedAt: now, lastAttemptAt: now, model: stateModel, backend: manual ? 'cloud' : 'local' }
    this.bump()
    const maxOps = Math.max(1, Number(this.config.mindmapMaxOps) || DEFAULTS.mindmapMaxOps)
    const prompt = this.buildMindmapPrompt(previous, delta, this.meetily.title, manual ? 0 : cursor, maxOps, manual)
    this.log('info', `${manual ? 'cloud API review' : 'local incremental'} mindmap started (${trigger}, ${stateModel}); ${delta.length} ${manual ? 'total' : 'new'} segments, previous ${previous.nodes.length} nodes`)
    const inference = manual
      ? this.complete(MINDMAP_SYSTEM, prompt, Math.max(500, Math.min(16000, Number(this.config.mindmapManualMaxTokens) || DEFAULTS.mindmapManualMaxTokens)), controller.signal)
        .then(result => ({
          content: result.text, doneReason: result.finishKind, evalCount: 0, promptEvalCount: 0,
          historyModel: result.model, stateModel: result.model, backend: 'cloud',
        }))
      : this.ollamaChat(localModel, prompt, controller.signal)
        .then(result => ({ ...result, historyModel: localModel, stateModel: `ollama/${localModel}`, backend: 'local' }))
    void inference
      .then(result => {
        if (token !== this.sessionToken) return
        const who = result.backend === 'cloud' ? '云端导图 API' : '本地导图模型'
        if (timedOut) throw new Error(`${who}响应超时；上一版保持不变。`)
        if (result.doneReason === 'length' || result.doneReason === 'max-tokens') throw new Error(`${who}输出达到长度上限，本次修改未应用；上一版保持不变。`)
        const parsed = parseMindmapOpsJson(result.content)
        const applied = applyMindmapOps(previous, parsed, {
          maxNodes: Number(this.config.maxMindmapNodes) || DEFAULTS.maxMindmapNodes,
          maxDepth: Number(this.config.mindmapMaxDepth) || DEFAULTS.mindmapMaxDepth,
          maxOps: Number(this.config.mindmapMaxOps) || DEFAULTS.mindmapMaxOps,
          nextNodeSeq: this.mindmap.nextNodeSeq,
        })
        const changed = applied.applied.length
        if (!changed && !applied.reused.length && previous.nodes.length < 2) {
          throw new Error(`${who}没有建立首批知识点（${applied.rejected[0]?.reason || '返回空修改'}）；上一版保持不变。`)
        }
        if (!changed && !applied.reused.length && applied.rejected.length) {
          throw new Error(`模型修改未通过校验：${applied.rejected[0].reason}；上一版保持不变。`)
        }
        const at = Date.now()
        const remaining = snapshotLength < this.transcripts.length
        const nextRunAt = at + (remaining ? this.mindmapCooldownMs : this.mindmapIntervalMs)
        const history = applied.applied.map(change => ({ ...change, at, trigger, model: result.historyModel }))
        const counts = { add: 0, rename: 0, move: 0 }
        for (const change of applied.applied) counts[change.op] = (counts[change.op] || 0) + 1
        this.mindmap = {
          ...this.mindmap,
          title: applied.title,
          nodes: applied.nodes,
          nextNodeSeq: applied.nextNodeSeq,
          status: 'done',
          error: null,
          updatedAt: at,
          trigger,
          model: result.stateModel,
          backend: result.backend,
          cursor: snapshotLength,
          nextRunAt,
          consecutiveFailures: 0,
          history: [...(this.mindmap.history || []), ...history].slice(-100),
          lastRun: {
            at, trigger, model: result.historyModel, backend: result.backend, durationMs: at - now,
            fromCursor: cursor, toCursor: snapshotLength,
            added: counts.add, renamed: counts.rename, moved: counts.move,
            deduplicated: applied.reused.length,
            rejected: applied.rejected,
            evalCount: result.evalCount,
            promptEvalCount: result.promptEvalCount,
          },
        }
        if (this.mindmapNeedFinal && !this.cloud.recording && !remaining) this.mindmapNeedFinal = false
        this.log('info', `${result.backend} mindmap completed (${trigger}, ${result.historyModel}); +${counts.add} added, ${counts.rename} renamed, ${counts.move} moved, ${applied.reused.length} reused, ${applied.rejected.length} rejected; ${applied.nodes.length} nodes in ${at - now}ms; next=${new Date(nextRunAt).toISOString()}`)
      })
      .catch(error => {
        if (token !== this.sessionToken) return
        const message = timedOut ? `${manual ? '云端导图 API' : '本地导图模型'}响应超时；上一版保持不变。` : errorText(error)
        const failures = (Number(this.mindmap.consecutiveFailures) || 0) + 1
        if (trigger === 'final' || !this.cloud.recording) this.mindmapNeedFinal = false
        this.mindmap = {
          ...this.mindmap,
          status: 'error',
          error: message,
          trigger,
          lastAttemptAt: Date.now(),
          consecutiveFailures: failures,
          nextRunAt: trigger === 'manual' ? this.mindmap.nextRunAt : Date.now() + this.mindmapIntervalMs,
        }
        this.log('warn', `${manual ? 'cloud' : 'local'} mindmap failed (${trigger}, ${stateModel}): ${message}`)
      })
      .finally(() => {
        if (token !== this.sessionToken) return
        clearTimeout(timeoutId)
        this.mindmapBusy = false
        if (this.mindmapAbort === controller) this.mindmapAbort = null
        this.bump()
        this.saveSession()
        if (this.mindmap.status === 'done' && this.mindmap.cursor < this.transcripts.length) {
          if (this.cloud.recording) this.scheduleMindmapDrain('auto')
          else if (this.mindmapNeedFinal) this.scheduleMindmapDrain('final')
        }
      })
    return true
  }

  async complete(system, prompt, maxTokens, signal) {
    const options = {
      provider: this.config.provider,
      model: this.config.model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      temperature: 0.15,
      maxTokens,
    }
    if (signal) options.signal = signal
    const stream = this.ctx.llm.stream(options)
    let text = ''
    let finish = null
    for await (const chunk of stream) {
      if (chunk && chunk.type === 'text-delta') text += chunk.text || ''
      else if (chunk && chunk.type === 'finish') finish = chunk.reason
    }
    if (!finish) throw new Error('云端模型没有返回结束信号，请重试')
    if (finish.kind === 'error' || finish.kind === 'aborted' || finish.kind === 'length' || finish.kind === 'max-tokens') {
      if (finish.kind === 'length' || finish.kind === 'max-tokens') throw new Error('云端回答达到长度上限，内容可能被截断，请重试。')
      throw new Error(finish.failure?.message || `云端模型${finish.kind === 'aborted' ? '请求被中断' : '调用失败'}`)
    }
    const answer = text.trim()
    if (!answer) throw new Error('云端模型没有返回文字，请重试')
    if (finish.kind !== 'stop') throw new Error(`云端模型未正常结束（${finish.kind || '未知原因'}），请重试。`)
    return { text: answer, finishKind: finish.kind, model: `${this.config.provider}/${this.config.model}` }
  }

  buildSummaryPrompt(previousText, transcripts, title) {
    const transcript = formatTranscript(transcripts, Number(this.config.maxTranscriptChars) || DEFAULTS.maxTranscriptChars)
    const parts = [`课程标题：${title || '课堂录音'}`]
    if (previousText) parts.push(`【上一版滚动笔记】\n${previousText}`)
    parts.push(`【课堂转写（按时间，可能含语音识别错字）】\n${transcript}`)
    parts.push([
      '请基于上一版笔记（如有）和当前完整转写，输出一份更新后的滚动课堂笔记，供用户边听边查阅。',
      '保留上一版中有用且仍正确的信息；用新内容纠错、补充或改写，不要把旧笔记简单原样重复，也不要编造。',
      '使用中文 Markdown，结构固定如下（只保留有内容的项，但保留五个标题）：',
      '## 本节主线',
      '用 2–4 句说清目前正在讲什么、要解决什么问题。',
      '## 概念拆解',
      '用通俗中文逐条解释关键术语、区别和联系，可用“术语：白话解释”。',
      '## 逻辑链与步骤',
      '按因果、阶段或流程整理；能对应时间点时可写 [mm:ss]。',
      '## 例子与考点',
      '只记录老师给出的例子、应用、易错点或考点；没有则写“暂未讲到”。',
      '## 待确认',
      '列出疑似同音转写错误、听不清或尚未讲完的内容；没有则写“暂无”。',
      '总长控制在约 500–1100 个汉字；信息多时优先保留主线、易混概念和逻辑。不要输出寒暄、草稿或操作说明。',
    ].join('\n'))
    return parts.join('\n\n')
  }

  startSummary(trigger) {
    if (this.summaryBusy) return false
    if (!this.transcripts.length) {
      this.summary.status = 'error'
      this.summary.error = '还没有收到转写。请先点“开始听课”，等第一段识别完成。'
      this.bump()
      return false
    }
    this.summaryBusy = true
    const controller = new AbortController()
    this.summaryAbort = controller
    const token = this.sessionToken
    const triggerVersion = this.changeVersion
    const now = Date.now()
    this.lastSummaryAttemptAt = now
    this.summary = { ...this.summary, status: 'thinking', error: null, trigger, requestedAt: now }
    const snapshot = this.transcripts.map(t => ({ ...t }))
    const title = this.meetily.title
    const previous = this.summary.text
    this.bump()
    this.log('info', `summary started (${trigger}); ${snapshot.length} segments, ${this.meetily.chars} chars`)
    const prompt = this.buildSummaryPrompt(previous, snapshot, title)
    this.complete(SUMMARY_SYSTEM, prompt, 6000, controller.signal)
      .then(result => {
        if (token !== this.sessionToken) return
        this.summary.text = result.text
        this.summary.updatedAt = Date.now()
        this.summary.status = 'done'
        this.summary.error = null
        this.summary.model = result.model
        this.lastSummarizedVersion = triggerVersion
        this.log('info', `summary completed; ${result.text.length} chars, finish=${result.finishKind}`)
      })
      .catch(error => {
        if (token !== this.sessionToken) return
        this.summary.status = 'error'
        this.summary.error = errorText(error)
        this.log('warn', `summary failed: ${this.summary.error}`)
      })
      .finally(() => {
        if (token !== this.sessionToken) return
        this.summaryBusy = false
        if (this.summaryAbort === controller) this.summaryAbort = null
        this.bump()
        this.saveSession()
        if (this.cloud.needFinalSummary && !this.cloud.recording && !this.summaryBusy) {
          this.cloud.needFinalSummary = false
          if (this.transcripts.length && this.changeVersion > this.lastSummarizedVersion) {
            this.lastSummaryAttemptAt = 0
            this.startSummary('final')
          }
        }
      })
    return true
  }

  async ask(question) {
    const q = String(question ?? '').trim()
    if (!q) return { accepted: false, status: 400, error: '问题不能为空。' }
    if (q.length > 4000) return { accepted: false, status: 413, error: '问题太长了，请控制在 4000 字以内。' }
    if (!this.transcripts.length) return { accepted: false, status: 400, error: '还没有课堂转写。请先点“开始听课”，等第一段文字出现后再提问。' }
    if (this.qaBusy) return { accepted: false, status: 409, error: '上一个问题还在回答，请稍等。' }
    this.qaBusy = true
    const controller = new AbortController()
    this.qaAbort = controller
    const token = this.sessionToken
    const now = Date.now()
    const item = {
      id: `qa-${now}-${Math.random().toString(36).slice(2, 8)}`,
      question: q,
      answer: '',
      status: 'thinking',
      error: null,
      createdAt: now,
      updatedAt: null,
    }
    const previous = this.qa.filter(x => x.status === 'done' && x.answer).slice(-3)
    this.qa.push(item)
    if (this.qa.length > 30) this.qa.splice(0, this.qa.length - 30)
    this.bump()
    this.log('info', `question started; ${q.length} chars, transcript ${this.meetily.chars} chars`)
    const transcript = formatTranscript(this.transcripts, Number(this.config.maxTranscriptChars) || DEFAULTS.maxTranscriptChars)
    const context = []
    if (previous.length) {
      context.push('【之前的问答，仅用于理解可能的追问；内容准确性仍以当前转写为准】')
      for (const old of previous) context.push(`学生：${old.question}\n助教：${old.answer}`)
    }
    context.push(`【当前课堂转写（可能含错字，按时间排列）】\n${transcript}`)
    context.push(`【学生现在的问题】\n${q}`)
    this.complete(QA_SYSTEM, context.join('\n\n'), 3000, controller.signal)
      .then(result => {
        if (token !== this.sessionToken) return
        item.answer = result.text
        item.status = 'done'
        item.error = null
        item.updatedAt = Date.now()
        this.log('info', `question completed; ${result.text.length} chars, finish=${result.finishKind}`)
      })
      .catch(error => {
        if (token !== this.sessionToken) return
        item.status = 'error'
        item.error = errorText(error)
        item.updatedAt = Date.now()
        this.log('warn', `question failed: ${item.error}`)
      })
      .finally(() => {
        if (token !== this.sessionToken) return
        this.qaBusy = false
        if (this.qaAbort === controller) this.qaAbort = null
        this.bump()
        this.saveSession()
      })
    return { accepted: true, id: item.id }
  }

  clearQA() {
    if (this.qaBusy) return { ok: false, error: '回答还在生成，暂时不能清空。' }
    this.qa = []
    this.bump()
    this.saveSession()
    return { ok: true }
  }

  buildLegacyStudyPromptUnused(title, summary, transcripts, nodes) {
    const transcript = formatTranscript(transcripts, 18000)
    const outline = []
    const byId = new Map(nodes.map(n => [n.id, n]))
    const depthOf = node => {
      let depth = 0
      let current = node
      const seen = new Set()
      while (current?.parent && byId.has(current.parent) && !seen.has(current.id) && depth < 8) {
        seen.add(current.id)
        current = byId.get(current.parent)
        depth += 1
      }
      return depth
    }
    for (const node of nodes) outline.push(`${'  '.repeat(depthOf(node))}- ${node.label}`)
    const parts = [`课程标题：${title || '课堂录音'}`]
    if (summary) parts.push(`【当前完整课堂总结】\n${summary}`)
    if (outline.length) parts.push(`【当前课堂知识导图】\n${outline.join('\n')}`)
    parts.push(`【课堂转写摘录（按时间，可能含语音识别错字）】\n${transcript || '（无）'}`)
    parts.push([
      '请为这堂已经听完的课制作一份便于趁热复习和自测的学习卡。',
      '只依据上面的总结、导图和转写，不补充老师没有讲到的知识；遇到可能听错或未讲清的内容，用“回看原课核实”提醒，不要编造。',
      '只输出一个合法 JSON 对象，不要 Markdown 代码围栏、不要注释、不要额外文字。字段必须如下：',
      '{"minuteReview":"用2到4句大白话串起整堂课的主线，约80到220字",',
      '"keyPoints":["3到8条必须掌握的重点，每条短句"],',
      '"confusions":["0到6条容易混淆的点或常见错误，可空数组"],',
      '"quiz":[{"question":"题干","answer":"简短、唯一可核对的答案","explanation":"为什么，以及对应哪个知识点"}]}',
      'quiz 给出 3 到 6 道紧扣本课的自测题，优先考易混概念、因果方向和关键区别；题目必须能从上述课堂内容得到答案。',
      '不要泄露 quiz 答案到 question 中；answer 字段只写答案本身，explanation 写简短解释。所有文本均用中文。',
    ].join('\n'))
    return parts.join('\n\n')
  }

  startLegacyStudyUnused() {
    if (this.studyBusy) return false
    if (!this.transcripts.length) {
      this.study = { ...this.study, status: 'error', error: '还没有收到转写，暂时无法生成复习卡。' }
      this.bump()
      return false
    }
    this.studyBusy = true
    const controller = new AbortController()
    this.studyAbort = controller
    const token = this.sessionToken
    const title = this.mindmap.title || this.meetily.title || '课堂录音'
    const summarySnapshot = this.summary.text
    const transcriptsSnapshot = this.transcripts.slice()
    const nodesSnapshot = this.mindmap.nodes.map(node => ({ ...node }))
    this.study = { ...this.study, status: 'thinking', error: null }
    this.bump()
    this.log('info', `study card generation started for ${this.currentMeetingId}`)
    const prompt = this.buildStudyPrompt(title, summarySnapshot, transcriptsSnapshot, nodesSnapshot)
    const maxTokens = Math.max(900, Number(this.config.studyMaxTokens) || DEFAULTS.studyMaxTokens)
    this.complete(
      '你是严谨的课堂复习助教。只输出符合要求的严格 JSON；所有题目与解析都必须来自给定课堂内容，不编造。',
      prompt, maxTokens, controller.signal,
    )
      .then(result => {
        if (token !== this.sessionToken) return
        const card = parseStudyJson(result.text)
        this.study = { ...card, status: 'done', error: null, updatedAt: Date.now(), model: result.model || null }
        this.log('info', `study card ready: ${card.keyPoints.length} key points, ${card.quiz.length} quiz questions`)
      })
      .catch(error => {
        if (token !== this.sessionToken) return
        this.study = { ...this.study, status: 'error', error: `复习卡生成失败：${errorText(error)}` }
        this.log('warn', `study card generation failed: ${errorText(error)}`)
      })
      .finally(() => {
        if (token !== this.sessionToken) return
        this.studyBusy = false
        if (this.studyAbort === controller) this.studyAbort = null
        this.bump()
        this.saveSession()
      })
    return true
  }

  recordRevision(kind, targetId, label, before, after) {
    const at = Date.now()
    this.revisions.push({
      id: `rev-${at}-${this.revisions.length + 1}`,
      at, kind, targetId: String(targetId || ''), label: String(label || ''),
      before: String(before ?? ''), after: String(after ?? ''),
    })
    if (this.revisions.length > 80) this.revisions = this.revisions.slice(-80)
  }

  legacyEditSessionUnused(input) {
    const kind = String(input?.kind || '')
    if (!['title', 'summary', 'node'].includes(kind)) return { ok: false, status: 400, error: '不支持的修订类型。' }
    if (kind === 'title') {
      const after = cleanStudyText(input.text, 80)
      if (!after) return { ok: false, status: 400, error: '标题不能为空。' }
      const before = this.mindmap.title || this.meetily.title || ''
      if (before === after) return { ok: true, changed: false, state: this.publicState() }
      this.mindmap = { ...this.mindmap, title: after }
      this.recordRevision('title', 'title', '课堂标题', before, after)
      this.bump()
      this.saveSession()
      return { ok: true, changed: true, state: this.publicState() }
    }
    if (kind === 'node') {
      if (this.mindmapBusy) return { ok: false, status: 409, error: '思维导图正在更新，请等它完成后再修改知识点。' }
      const id = String(input.id || '')
      const node = this.mindmap.nodes.find(item => item.id === id)
      if (!node) return { ok: false, status: 404, error: '没有找到这个知识点。' }
      if (node.id === 'root' || node.parent == null) return { ok: false, status: 400, error: '根节点是固定容器，不能改名；可以修改它的主题分支。' }
      const after = cleanStudyText(input.text, 100)
      if (!after) return { ok: false, status: 400, error: '知识点名称不能为空。' }
      const before = String(node.label || '')
      if (before === after) return { ok: true, changed: false, state: this.publicState() }
      const nodes = this.mindmap.nodes.map(item => item.id === id ? { ...item, label: after } : item)
      this.mindmap = { ...this.mindmap, nodes, updatedAt: Date.now() }
      this.recordRevision('node', id, before, before, after)
      this.bump()
      this.saveSession()
      return { ok: true, changed: true, state: this.publicState() }
    }
    if (this.summaryBusy) return { ok: false, status: 409, error: '课堂笔记正在更新，请等它完成后再手动修订。' }
    if (this.cloud.recording || this.cloud.finalizing) return { ok: false, status: 409, error: '这堂课还在录音或整理，结束并生成完笔记后再手动修订。' }
    const after = String(input.text ?? '').replace(/\r\n/g, '\n').trim()
    if (!after) return { ok: false, status: 400, error: '课堂总结不能为空；如果不需要可以保留模型原稿。' }
    if (after.length > 50000) return { ok: false, status: 400, error: '课堂总结太长了，请控制在 50000 字以内。' }
    const before = String(this.summary.text || '')
    if (before.trim() === after) return { ok: true, changed: false, state: this.publicState() }
    this.summary = {
      ...this.summary, text: after, status: 'done', error: null,
      updatedAt: Date.now(), trigger: 'manual-edit', model: 'manual-edit',
    }
    this.lastSummarizedVersion = this.changeVersion
    this.recordRevision('summary', 'summary', '课堂总结', before, after)
    this.bump()
    this.saveSession()
    this.log('info', 'manual summary edit saved')
    return { ok: true, changed: true, state: this.publicState() }
  }

  searchLibrary(rawQuery) {
    const query = String(rawQuery ?? '').trim().slice(0, 100)
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)
    if (!query || !terms.length) return { ok: true, query: '', skipped: 0, items: [], index: { queries: 0, files: 0, indexed: 0, skipped: 0 } }
    if (!this.searchIndexCache || !(this.searchIndexCache instanceof Map)) this.searchIndexCache = new Map()
    const cache = this.searchIndexCache
    const maxCacheEntries = 512
    const snippet = (text) => {
      const raw = String(text || '').replace(/\s+/g, ' ').trim()
      const lower = raw.toLowerCase()
      const hits = terms.map(term => lower.indexOf(term)).filter(index => index >= 0)
      const hit = hits.length ? Math.min(...hits) : 0
      const start = Math.max(0, hit - 36)
      const end = Math.min(raw.length, hit + 110)
      return (start > 0 ? '…' : '') + raw.slice(start, end) + (end < raw.length ? '…' : '')
    }
    const localDate = ms => {
      const d = new Date(ms)
      if (Number.isNaN(d.getTime())) return ''
      const pad = n => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }
    const items = []
    let files = 0
    let indexed = 0
    let skipped = 0
    try {
      if (!fs.existsSync(this.sessionsDir)) return { ok: true, query, skipped: 0, items: [], index: { queries: 1, files: 0, indexed: 0, skipped: 0 } }
      const cloudFiles = fs.readdirSync(this.sessionsDir).filter(file => file.startsWith('cloud-') && file.endsWith('.json')).sort()
      files = cloudFiles.length
      for (const file of cloudFiles) {
        const fullPath = path.join(this.sessionsDir, file)
        let stat
        try { stat = fs.statSync(fullPath) } catch { skipped++; continue }
        if (!stat.isFile()) { skipped++; continue }
        const signature = `${stat.mtimeMs}:${stat.size}`
        let cached = cache.get(fullPath)
        if (!cached || cached.signature !== signature) {
          let saved
          try { saved = JSON.parse(fs.readFileSync(fullPath, 'utf8')) }
          catch { cached = { signature, doc: null }; cache.set(fullPath, cached); skipped++; continue }
          const valid = isPlainObject(saved) && saved.version === 2 && Array.isArray(saved.transcripts)
          cached = { signature, doc: valid ? saved : null }
          cache.set(fullPath, cached)
          if (cache.size > maxCacheEntries) {
            for (const key of cache.keys()) {
              if (cache.size <= maxCacheEntries) break
              if (key !== fullPath) cache.delete(key)
            }
          }
        }
        if (!cached.doc) { skipped++; continue }
        indexed++
        const saved = cached.doc
        const sessionId = String(saved.meetingId || file.slice(0, -5))
        const title = String(saved.mindmap?.title || saved.title || '课堂')
        const createdAt = Number(saved.meetingCreatedAt) || asMs(saved.meetingCreatedAt) || Number(saved.savedAt) || 0
        const date = localDate(createdAt)
        const matches = []
        let score = 0
        const add = (where, label, text, extra = {}, value = 0) => {
          const rawText = String(text ?? '')
          const lower = rawText.toLowerCase()
          if (!rawText.trim() || !terms.every(term => lower.includes(term))) return false
          const match = {
            where, kind: where, label, sessionId, title, date,
            itemId: extra.itemId ?? null, reviewVersionId: extra.reviewVersionId ?? null,
            text: snippet(rawText), snippet: snippet(rawText),
            time: extra.time ?? '', start: extra.start ?? null, _priority: value,
          }
          matches.push(match)
          score += value
          return true
        }
        add('title', '标题', title, {}, 12)
        // The same title is also part of the old card; only index the old
        // summary body here to avoid returning duplicated title matches.
        add('summary', '随堂速记', String(saved.summary?.text || ''), {}, 6)
        const rawNodes = Array.isArray(saved.mindmap?.nodes) ? saved.mindmap.nodes : []
        for (const node of rawNodes) {
          if (!isPlainObject(node) || node.id === 'root') continue
          const label = String(node.label || '')
          if (label) add('mindmap', '原始导图', label, { itemId: node.id }, 4)
          const relation = String(node.relation || '')
          if (relation) add('mindmap', '导图关系', relation, { itemId: node.id }, 3)
        }
        const seeded = new Set()
        const learning = isPlainObject(saved.learning) ? saved.learning : null
        const review = learning && isPlainObject(learning.review) ? learning.review : null
        if (review) {
          const versionId = learning.reviewVersionId || learning.activeReviewId || null
          const atReview = (where, label, text, itemId = null, value = 3) => add(where, label, text, { itemId, reviewVersionId: versionId }, value)
          atReview('review-conclusion', '核心结论', review.conclusion, null, 8)
          for (const item of Array.isArray(review.keyPoints) ? review.keyPoints : []) {
            if (isPlainObject(item)) atReview('review-keypoint', '必记点', item.text, item.id ?? null, 5)
          }
          for (const item of Array.isArray(review.comparisons) ? review.comparisons : []) {
            if (!isPlainObject(item)) continue
            atReview('review-comparison', `对比：${item.left || ''}｜${item.right || ''}`, `${item.left || ''} ${item.right || ''} ${item.dimension || ''} ${item.difference || ''}`, item.id ?? null, 4)
          }
          for (const item of Array.isArray(review.examples) ? review.examples : []) {
            if (!isPlainObject(item)) continue
            atReview('review-example', item.kind === 'pitfall' ? '易错点' : '例子', item.text, item.id ?? null, 3)
          }
          for (const item of Array.isArray(review.quiz) ? review.quiz : []) {
            if (!isPlainObject(item)) continue
            atReview('review-quiz', '自测题', `${item.question || ''} ${item.answer || ''} ${item.explanation || ''}`, item.id ?? null, 4)
          }
          for (const item of Array.isArray(review.details) ? review.details : []) {
            if (!isPlainObject(item)) continue
            atReview('review-detail', `详解：${item.title || ''}`, `${item.title || ''} ${item.bodyMarkdown || ''}`, item.id ?? null, 3)
          }
          for (const keyword of Array.isArray(review.keywords) ? review.keywords : []) {
            if (typeof keyword === 'string') atReview('review-keyword', '关键词', keyword, null, 2)
          }
          for (const item of Array.isArray(review.uncertainties) ? review.uncertainties : []) {
            if (typeof item === 'string') atReview('review-uncertainty', '存疑之处', item, null, 2)
            else if (isPlainObject(item) && typeof item.text === 'string') atReview('review-uncertainty', '存疑之处', item.text, item.id ?? null, 2)
          }
          for (const item of Array.isArray(review.focusQuestions) ? review.focusQuestions : []) {
            if (isPlainObject(item)) atReview('review-focus', '值得追问', item.text, item.id ?? null, 2)
          }
          for (const item of Array.isArray(review.emphasis) ? review.emphasis : []) {
            if (isPlainObject(item)) atReview('review-emphasis', '易混强调', item.text, item.id ?? null, 2)
          }
        }
        for (const segment of saved.transcripts) {
          if (!isPlainObject(segment) || !segment.id) continue
          const key = `${segment.id}\u0000${segment.text || ''}`
          if (seeded.has(key)) continue
          seeded.add(key)
          const start = Number(segment.start)
          add('transcript', '课堂原话', String(segment.text || ''), {
            itemId: null, reviewVersionId: null,
            start: Number.isFinite(start) ? start : null, time: segment.start != null ? mmss(segment.start) : '',
          }, 1)
        }
        if (!score) continue
        matches.sort((a, b) => b._priority - a._priority)
        const publicMatches = matches.slice(0, 8).map(({ _priority, ...match }) => match)
        items.push({ id: sessionId, sessionId, title, createdAt, date, score, matches: publicMatches })
      }
    } catch (error) {
      // Never log the query or snippets: the search is local and can contain
      // private classroom text. Only report a generic file-system failure.
      this.log('warn', `local cross-class search failed before completion (${errorText(error).slice(0, 160)})`)
      return { ok: false, status: 500, error: '本机课堂搜索暂时失败；没有调用云端。', query, items: [], skipped }
    }
    items.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt)
    return { ok: true, query, skipped, items: items.slice(0, 20), index: { queries: 1, files, indexed, skipped } }
  }

  legacySearchLibraryUnused(rawQuery) {
    const query = String(rawQuery ?? '').trim().slice(0, 100)
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)
    if (!query || !terms.length) return { ok: true, query, items: [] }
    const snippet = (text, around) => {
      const raw = String(text || '').replace(/\s+/g, ' ').trim()
      const lower = raw.toLowerCase()
      const hit = terms.map(term => lower.indexOf(term)).find(index => index >= 0) ?? 0
      const start = Math.max(0, hit - 36)
      const end = Math.min(raw.length, hit + (around || 110))
      return (start > 0 ? '…' : '') + raw.slice(start, end) + (end < raw.length ? '…' : '')
    }
    const items = []
    try {
      if (!fs.existsSync(this.sessionsDir)) return { ok: true, query, items: [] }
      for (const file of fs.readdirSync(this.sessionsDir)) {
        if (!file.startsWith('cloud-') || !file.endsWith('.json')) continue
        let saved
        try { saved = JSON.parse(fs.readFileSync(path.join(this.sessionsDir, file), 'utf8')) } catch { continue }
        if (!saved || saved.version !== 2 || !Array.isArray(saved.transcripts)) continue
        const title = String(saved.mindmap?.title || saved.title || '课堂录音')
        const titleLower = title.toLowerCase()
        const summary = String(saved.summary?.text || '')
        const summaryLower = summary.toLowerCase()
        const matches = []
        let score = 0
        if (terms.every(term => titleLower.includes(term))) {
          score += 12
          matches.push({ where: 'title', label: '标题', text: snippet(title, 100) })
        }
        if (summary && terms.every(term => summaryLower.includes(term))) {
          score += 6
          matches.push({ where: 'summary', label: '课堂总结', text: snippet(summary, 150) })
        }
        const nodes = Array.isArray(saved.mindmap?.nodes) ? saved.mindmap.nodes : []
        for (const node of nodes) {
          if (node?.id === 'root') continue
          const label = String(node?.label || '')
          const lower = label.toLowerCase()
          if (label && terms.every(term => lower.includes(term))) {
            score += 4
            if (matches.length < 8) matches.push({ where: 'mindmap', label: '知识点', text: label })
          }
        }
        for (const segment of saved.transcripts) {
          const text = String(segment?.text || '')
          const lower = text.toLowerCase()
          if (text && terms.every(term => lower.includes(term))) {
            score += 1
            if (matches.length < 8) matches.push({
              where: 'transcript', label: '课堂原话', text: snippet(text, 120),
              start: Number.isFinite(Number(segment.start)) ? Number(segment.start) : null,
              time: segment.start != null ? mmss(segment.start) : '',
            })
          }
        }
        if (!score) continue
        const createdAt = Number(saved.meetingCreatedAt) || asMs(saved.meetingCreatedAt) || Number(saved.savedAt) || 0
        items.push({ id: String(saved.meetingId), title, createdAt, score, matches })
      }
    } catch (error) {
      this.log('warn', `local cross-class search failed: ${errorText(error)}`)
    }
    items.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt)
    return { ok: true, query, items: items.slice(0, 20) }
  }

  // ── v0.9 formal learning: generation job ───────────────────────────────

  learningPublic() {
    const l = this.learning
    return {
      schemaVersion: l.schemaVersion,
      status: l.status, error: l.error,
      generatedAt: l.generatedAt, updatedAt: l.updatedAt, model: l.model,
      reviewId: l.reviewId, reviewVersionId: l.reviewVersionId, activeReviewId: l.activeReviewId,
      review: l.review ? cloneJson(l.review) : null,
      mapNodes: cloneJson(l.mapNodes || []),
      mapSource: l.mapSource ?? null, mapNote: l.mapNote ?? null,
      inputFingerprint: l.inputFingerprint, inputCoverage: l.inputCoverage,
      versions: (l.versions || []).map(v => versionMeta(v, l.reviewVersionId)),
      revisions: (l.revisions || []).map(r => revisionMeta(r)),
      quizState: cloneJson(l.quizState || {}),
      glossary: cloneJson(l.glossary || []),
      lastRunId: l.lastRunId ?? null, runStartedAt: l.runStartedAt ?? null,
      ...(l.legacy ? { legacy: l.legacy } : {}),
    }
  }

  isCurrentLearningJobRecord(job) {
    return Boolean(job) && this.learningJob === job && String(job.sessionId) === String(this.currentMeetingId || '')
      && job.token === this.sessionToken
  }

  isCurrentLearningJob(job) {
    return this.isCurrentLearningJobRecord(job) && !job.controller.signal.aborted
  }

  learningTranscripts() {
    return this.transcripts
      .filter(t => t && t.id && typeof t.text === 'string' && t.text.trim())
      .map(t => ({
        id: String(t.id),
        start: Number.isFinite(Number(t.start)) ? Number(t.start) : null,
        timestamp: typeof t.timestamp === 'string' ? t.timestamp : (Number.isFinite(Number(t.start)) ? mmss(Number(t.start)) : ''),
        text: t.text,
      }))
  }

  buildLearningPrompt({ title, summary, rawNodes, currentReview, rawMapNodes, transcript, protection, glossary }) {
    const transcriptText = transcript.map(t => `[${t.timestamp || '--:--'} | ${t.id}] ${t.text}`).join('\n')
    const schema = {
      conclusion: '本课核心结论（1–3句，≤80字）',
      keyPoints: [{ id: 'kp1', text: '要点，≤40字', detailIds: ['d1'], evidenceIds: ['转写段id'] }],
      comparisons: [{ id: 'cmp1', left: '概念A', right: '概念B', dimension: '维度', difference: '差异，≤80字', detailIds: ['d1'], evidenceIds: ['转写段id'] }],
      examples: [{ id: 'ex1', kind: 'example 或 pitfall', text: '例子或易错点，≤120字', detailIds: ['d1'], evidenceIds: ['转写段id'] }],
      quiz: [{ id: 'q1', question: '题干（不写答案），≤160字', answer: '答案，≤80字', explanation: '解析，≤240字', detailIds: ['d1'], evidenceIds: ['转写段id'] }],
      keywords: ['关键词，每个≤30字，最多12个'],
      details: [{ id: 'd1', title: '短标题≤80字', bodyMarkdown: '完整讲解（Markdown），≤60000字', evidenceIds: ['转写段id'] }],
      uncertainties: ['转写中确实含糊、无法确认的内容≤160字；没有则 []'],
      focusQuestions: [{ id: 'fq1', text: '复习时值得追问的问题≤160字', detailIds: ['d1'], evidenceIds: ['转写段id'] }],
      emphasis: [{ id: 'em1', text: '值得强调的易混处≤160字', detailIds: ['d1'], evidenceIds: ['转写段id'] }],
      mapSkeleton: [
        { clientKey: 'root', parentKey: '', label: '短课程名（≤12字最佳，硬上限18）', relation: '', detailIds: ['d1'] },
        { clientKey: 'k1', parentKey: 'root', label: '短节点标签≤18字', relation: '导致/例如/区别/包括/前提/分为/阶段/作用/属于 或 ""', detailIds: ['d1'] },
      ],
    }
    return [
      '你是课堂复习编辑。只基于下面《本课》的完整转写，把课堂内容整合为一份可复习、可自测的正式复习版。不得引入其他课、提醒、关联、搜索记录或编造转写没有的事实。',
      '',
      '【硬性输出要求】',
      '1. 只输出一个 JSON 对象，不要 Markdown 代码围栏、解释或前后缀。必须完整闭合，不得省略。结构如下（字段类型和数值限制必须遵守）：',
      JSON.stringify(schema),
      `2. 必须包含：conclusion 非空；keyPoints 2–4 条；quiz 2–5 题；details 至少 1 条；keywords/uncertainties/comparisons/examples/focusQuestions/emphasis 可为 0 条。每题题干和答案分开写，answer 不重复到 question。`,
      `3. detailIds 必须指向本回复 details 中存在的 id；evidenceIds 必须指向下面给出的合法转写段 id，不能编造。如果没有合法证据，宁可不生成该键或留空数组，但不得捏造转写段 id，也不要伪造原文/content。`,
      '4. id 在同一数组内唯一、简短稳定；若提供了当前正式复习版，尽量沿用已有 id，使人工修改和旧提醒仍可对应。',
      '5. mapSkeleton 只做短骨架，不是讲解。label 去空白后 1–18 字，拒绝整句/教师口吻/项目符号；root 是唯一根、parentKey 为空；其他节点 parentKey 必须有效且形成一棵无环树，深度（根为0）≤4，总节点≤60。relation 只能是白名单词或空串。每节点 detailIds 至少一个且指向合法详情。',
      `6. 字典里所有文字不得超长：结论/对比字段≤80字、要点≤40字、例子≤120字、题干预≤160字、答案≤80字、解析≤240字、详情标题≤80字、详情正文≤60000字。超长会被整份拒绝，不要截断原文；请改成更聚焦的合法内容。`,
      '7. 不要输出当前状态、运行信息、修改历史或提醒队列；不要调用工具；不要提及其他课堂。',
      '8. 保护项：下面“人工保护/术语”中的人名、专有名词、修正写法与人工锁定标签必须保留，不要擅自改回。当前正式版中包含人工编辑的内容（除非与完整转写证据矛盾，否则不得抹掉）。',
      '',
      '【本课标题】', String(title || ''),
      '【随堂速记】', String(summary || '（暂无）'),
      '【当前原始导图（只作参考，你只输出短 mapSkeleton）】', JSON.stringify(rawMapNodes || []),
      '【当前正式复习版（只作保护与复用 id 的参考）】', currentReview ? JSON.stringify(currentReview) : '（尚未生成）',
      '【人工保护项与术语表（仅本课）】', JSON.stringify({ protection: protection || [], glossary: glossary || [] }),
      '【完整转写】',
      transcriptText,
    ].join('\n')
  }

  startLearning(input = {}) {
    if (this.learningJob) {
      if (String(this.learningJob.sessionId) !== String(this.currentMeetingId || '')) {
        return { ok: false, status: 409, started: false, code: 'other-job', error: '另一堂课正在整合正式复习版，请回到那节课查看状态。', state: this.publicState() }
      }
      return { ok: true, status: 200, started: false, runId: this.learningJob.runId, state: this.publicState() }
    }
    if (input && input.expectedRev !== undefined && input.expectedRev !== null && Number(input.expectedRev) !== this.rev) {
      return { ok: false, status: 409, started: false, code: 'expected-rev', error: '课堂状态已更新，请重新加载后再整合。', state: this.publicState() }
    }
    if (this.cloud.recording || this.cloud.finalizing || Number(this.cloud.pending)>0) {
      const code = this.cloud.recording ? 'recording' : 'finalizing'
      return { ok: false, status: 409, started: false, code, error: code === 'recording' ? '正在录音，请先停录再整合正式复习版。' : '正在收尾整理，请等结束再整合正式复习版。', state: this.publicState() }
    }
    if (this.summaryBusy || this.mindmapBusy || this.learningBusy) {
      return { ok: false, status: 409, started: false, code: 'busy', error: '正在整理随堂速记或导图，请稍后再整合正式复习版。', state: this.publicState() }
    }
    if (!this.currentMeetingId) return { ok: false, status: 409, started: false, code: 'no-session', error: '当前没有可整合的课堂。', state: this.publicState() }
    const transcript = this.learningTranscripts()
    if (!transcript.length) return { ok: false, status: 400, started: false, error: '还没有课堂转写，无法整合正式复习版。', state: this.publicState() }
    if (!this.config || (!this.config.provider && !this.config.baseUrl)) {
      return { ok: false, status: 406, started: false, error: '还没有配置模型，无法整合正式复习版。', state: this.publicState() }
    }
    const transcriptChars = transcript.reduce((sum, t) => sum + charLength(t.text), 0)
    const maxInput = Number(this.config.learningMaxInputChars) || 180000
    if (transcriptChars > maxInput) {
      return { ok: false, status: 413, started: false, code: 'input-too-large', error: `本课转写共 ${transcriptChars} 字符，超过单次输入预算 ${maxInput}；未发送云端，未截断，当前版本保持不变。`, state: this.publicState() }
    }
    const previous = this.learning
    const latestModelAt = Math.max(0, ...(previous.versions || []).filter(v => v.kind === 'model' || v.kind === 'regeneration').map(v => Number(v.at) || 0))
    const protections = (previous.revisions || [])
      .filter(r => (r.source === 'manual' || r.kind === 'title') && Number(r.at) >= latestModelAt)
      .slice(-80)
      .map(r => ({ kind: r.kind, targetId: r.targetId ?? null, field: r.field ?? null, label: r.label || '' }))
    const pinnedNodes = (previous.mapNodes || []).filter(n => n && n.pinnedLabel).map(n => ({ id: n.id, label: n.label, relation: n.relation || '' }))
    const rawMapNodes = (this.mindmap.nodes || []).map(n => ({ id: n.id, parent: n.parent, label: n.label, relation: n.relation || '', detailId: n.detailId || null, pinnedLabel: Boolean(n.pinnedLabel) }))
    const prompt = this.buildLearningPrompt({
      title: this.mindmap.title || '课堂',
      summary: this.summary.text || '',
      rawNodes: this.mindmap.nodes || [],
      currentReview: previous.review || null,
      rawMapNodes,
      transcript,
      protection: { pinnedNodes, recentManualFields: protections, titlePinned: Boolean(previous.titlePinned) },
      glossary: previous.glossary || [],
    })
    const maxPrompt = Number(this.config.learningMaxPromptChars) || 240000
    if (charLength(prompt) > maxPrompt) {
      return { ok: false, status: 413, started: false, code: 'prompt-too-large', error: `发送给模型的完整输入超过上限 ${maxPrompt} 字符；未发送、未截断，当前版本保持不变。`, state: this.publicState() }
    }
    const now = Date.now()
    const runId = `run-${now.toString(36)}-${randomBytes(4).toString('hex')}`
    const controller = new AbortController()
    const job = { runId, sessionId: this.currentMeetingId, controller, timeoutId: null, startedAt: now, token: this.sessionToken, previousLearning: previous, canceled: false, timedOut: false }
    this.learningJob = job
    this.learningBusy = true
    this.learning = {
      ...previous,
      status: 'running', error: null, updatedAt: now, lastRunId: runId, runStartedAt: now,
    }
    this.bump()
    if (!this.saveSession()) {
      const message = `无法保存整合任务状态：${this.saveError || '写入失败'}`
      this.learningJob = null
      this.learningBusy = false
      this.learning = { ...previous, status: 'error', error: message, updatedAt: Date.now() }
      this.bump()
      return { ok: false, status: 500, started: false, error: message, state: this.publicState() }
    }
    const inputFingerprint = createHash('sha256').update(prompt, 'utf8').digest('hex')
    const inputCoverage = {
      mode: 'full', transcriptChars, transcriptSegments: transcript.length,
      promptChars: charLength(prompt), maxInputChars: maxInput, maxPromptChars: maxPrompt, truncated: false,
    }
    void this.runLearningJob(job, prompt, {
      transcriptChars, transcriptSegments: transcript.length, inputFingerprint, inputCoverage,
      transcriptIds: transcript.map(t => t.id),
    })
    return { ok: true, status: 202, started: true, runId, state: this.publicState() }
  }

  async runLearningJob(job, prompt, meta) {
    const timeoutMs = Number(this.config.learningTimeoutMs) || 180000
    job.timeoutId = setTimeout(() => {
      if (this.learningJob !== job || job.controller.signal.aborted) return
      job.timedOut = true
      // A timed-out job is terminal even if the provider ignores its abort
      // signal. Publish the error and release the lesson here; late stream
      // output will fail the identity guard in runLearningJob.
      const message = `正式整合超时（${Math.round(timeoutMs / 1000)} 秒），上一版保持不变。`
      this.learning = { ...this.learning, status: 'error', error: message, updatedAt: Date.now() }
      this.learningJob = null
      this.learningBusy = false
      this.bump()
      if (!this.saveSession()) {
        this.learning = {
          ...this.learning,
          error: `${message}（任务状态保存失败：${this.saveError || '写入失败'}）`, updatedAt: Date.now(),
        }
        this.bump()
      }
      this.log('warn', `formal learning timed out (${job.runId})`)
      try { job.controller.abort(new Error('learning timeout')) } catch { /* abort is best effort */ }
    }, timeoutMs)
    if (typeof job.timeoutId?.unref === 'function') job.timeoutId.unref()
    const system = '你是严谨的课堂复习编辑。只输出严格 JSON；不得编造证据或把其他课堂内容混入。'
    try {
      const result = await this.complete(system, prompt, Number(this.config.learningMaxTokens) || 16000, job.controller.signal)
      if (!this.isCurrentLearningJob(job) || job.timedOut) return
      const finish = String(result?.finishKind || '').toLowerCase()
      if (finish && finish !== 'stop' && finish !== 'end_turn') {
        throw new Error(`正式复习版输出未完成（finish=${finish}）；整份拒绝，未采用截断内容。上一版保持不变。`)
      }
      const parsed = parseLearningJson(result.text, { title: this.mindmap.title || '', transcriptIds: meta.transcriptIds || [] })
      if (!this.isCurrentLearningJob(job) || job.timedOut) return
      const now = Date.now()
      const versionId = `v-${now.toString(36)}-${randomBytes(4).toString('hex')}`
      const artifact = {
        title: this.mindmap.title || '课堂', review: parsed.review, mapNodes: parsed.mapNodes,
        mapSource: parsed.mapSource || 'model', ...(parsed.mapNote ? { mapNote: parsed.mapNote } : {}),
      }
      const version = {
        id: versionId, kind: job.previousLearning.review ? 'regeneration' : 'model', at: now,
        parentId: job.previousLearning.reviewVersionId || null, model: result.model || `${this.config.provider}/${this.config.model}`,
        artifact,
      }
      this.learning = {
        ...this.learning,
        status: 'done', error: null, generatedAt: now, updatedAt: now,
        model: version.model, reviewVersionId: versionId, activeReviewId: versionId,
        review: parsed.review, mapNodes: parsed.mapNodes, mapSource: parsed.mapSource || 'model',
        ...(parsed.mapNote ? { mapNote: parsed.mapNote } : {}),
        inputFingerprint: meta.inputFingerprint, inputCoverage: meta.inputCoverage,
        versions: [...this.learning.versions, version],
        quizState: {},
      }
      this.log('info', `formal learning completed (${job.runId}, ${version.model}); ${parsed.review.keyPoints.length} key points, ${parsed.review.quiz.length} quiz, ${parsed.review.details.length} details; ${meta.transcriptChars} transcript chars; save pending`)
    } catch (error) {
      if (!this.isCurrentLearningJobRecord(job)) return
      let message
      if (job.timedOut) message = `正式整合超时（${Math.round(timeoutMs / 1000)} 秒），上一版保持不变。`
      else if (job.canceled) message = '已取消本次整合，上一版仍有效。'
      else {
        message = errorText(error)
        if (!/^正式复习版/.test(message)) message = `正式复习版生成失败：${message}`
      }
      this.learning = { ...this.learning, status: job.canceled ? 'canceled' : 'error', error: message, updatedAt: Date.now() }
      this.log('warn', `formal learning failed (${job.runId}): ${message}`)
    } finally {
      clearTimeout(job.timeoutId)
      if (this.learningJob === job && job.sessionId === this.currentMeetingId && job.token === this.sessionToken) {
        this.learningJob = null
        this.learningBusy = false
        const saved = this.saveSession()
        if (!saved) {
          // The candidate and its appended version were not durably committed.
          // Roll memory back to the last good state, and report the failure.
          const old = job.previousLearning || emptyLearning(job.sessionId)
          const failure = `正式复习版生成结果未能保存：${this.saveError || '写入失败'}；上一版仍有效。`
          this.learning = { ...old, status: 'error', error: failure, updatedAt: Date.now(), lastRunId: job.runId, runStartedAt: job.startedAt }
          this.saveError = failure
        }
        this.bump()
      }
    }
  }

  cancelLearning() {
    const job = this.learningJob
    if (job && String(job.sessionId) !== String(this.currentMeetingId || '')) {
      return { ok: false, status: 409, canceled: false, error: '另有课堂正在整合；请切回那节课再取消。', state: this.publicState() }
    }
    if (!job) return { ok: true, canceled: false, state: this.publicState() }
    job.canceled = true
    clearTimeout(job.timeoutId)
    try { job.controller.abort(new Error('user canceled')) } catch { /* already aborted */ }
    this.learningJob = null
    this.learningBusy = false
    this.learning = { ...this.learning, status: 'canceled', error: '已取消本次整合，上一版仍有效。', updatedAt: Date.now() }
    this.bump()
    if (!this.saveSession()) {
      return { ok: false, status: 500, canceled: true, runId: job.runId, error: `取消已生效，但保存状态失败：${this.saveError || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, canceled: true, runId: job.runId, state: this.publicState() }
  }

  // ── v0.9 local sidecars, versions and restore ─────────────────────────

  loadLearningSidecars() {
    this.learningRemindersCorrupt = false
    this.learningLinksCorrupt = false
    try {
      const file = path.join(this.dataDir, 'learning-reminders.json')
      if (fs.existsSync(file)) {
        try {
          const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
          if (!isPlainObject(raw) || !Array.isArray(raw.items)) throw new Error('invalid reminders file')
          this.learningReminders = { ...raw, version: 1, items: raw.items.filter(isPlainObject) }
        } catch { this.learningRemindersCorrupt = true; this.learningReminders = { version: 1, items: [] } }
      }
    } catch { this.learningRemindersCorrupt = true; this.learningReminders = { version: 1, items: [] } }
    try {
      const file = path.join(this.dataDir, 'learning-links.json')
      if (fs.existsSync(file)) {
        try {
          const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
          if (!isPlainObject(raw) || !Array.isArray(raw.items)) throw new Error('invalid links file')
          this.learningLinks = { ...raw, version: 1, items: raw.items.filter(isPlainObject) }
        } catch { this.learningLinksCorrupt = true; this.learningLinks = { version: 1, items: [] } }
      }
    } catch { this.learningLinksCorrupt = true; this.learningLinks = { version: 1, items: [] } }
  }

  saveLearningReminders() {
    try {
      const file = path.join(this.dataDir, 'learning-reminders.json')
      if (this.learningRemindersCorrupt && fs.existsSync(file)) {
        try { fs.copyFileSync(file, `${file}.corrupt-${Date.now()}.bak`) } catch { /* best effort backup */ }
      }
      const result = writeJsonAtomic(file, { ...this.learningReminders, version: 1 })
      if (!result.ok) { this.log('warn', `could not save learning reminders: ${result.error}`); return result }
      this.learningRemindersCorrupt = false
      return result
    } catch (error) { this.log('warn', `could not save learning reminders: ${errorText(error)}`); return { ok: false, error: errorText(error) } }
  }

  saveLearningLinks() {
    try {
      const file = path.join(this.dataDir, 'learning-links.json')
      if (this.learningLinksCorrupt && fs.existsSync(file)) {
        try { fs.copyFileSync(file, `${file}.corrupt-${Date.now()}.bak`) } catch { /* best effort backup */ }
      }
      const result = writeJsonAtomic(file, { ...this.learningLinks, version: 1 })
      if (!result.ok) { this.log('warn', `could not save learning links: ${result.error}`); return result }
      this.learningLinksCorrupt = false
      return result
    } catch (error) { this.log('warn', `could not save learning links: ${errorText(error)}`); return { ok: false, error: errorText(error) } }
  }

  learningForSession(rawId = this.currentMeetingId) {
    const sessionId = String(rawId || '')
    if (!sessionId) return null
    if (sessionId === String(this.currentMeetingId || '')) {
      return { sessionId, learning: this.learning, title: this.mindmap.title || '课堂', isCurrent: true }
    }
    if (safeId(sessionId) !== sessionId) return null
    try {
      const file = path.join(this.sessionsDir, `${sessionId}.json`)
      if (!fs.existsSync(file)) return null
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!isPlainObject(saved) || (saved.meetingId && saved.meetingId !== sessionId)) return null
      return {
        sessionId, learning: normalizeLearning(saved.learning, sessionId),
        title: String(saved?.mindmap?.title || saved?.title || '课堂'), isCurrent: false,
      }
    } catch { return null }
  }

  learningVersion(learning, versionId) {
    if (!versionId) return null
    const version = (learning?.versions || []).find(v => v && v.id === versionId)
    if (!version || !isPlainObject(version.artifact)) return null
    return version
  }

  learningVersionsView(versionId) {
    if (versionId !== undefined && versionId !== null && versionId !== '') {
      const version = this.learningVersion(this.learning, String(versionId))
      if (!version) return { ok: false, status: 404, error: '没有找到这个正式复习版版本。' }
      return { ok: true, version: { ...versionMeta(version, this.learning.reviewVersionId), artifact: cloneJson(version.artifact) } }
    }
    return {
      ok: true,
      currentReviewVersionId: this.learning.reviewVersionId || null,
      items: this.learning.versions.map(v => versionMeta(v, this.learning.reviewVersionId)),
    }
  }

  learningRevisionId(now = Date.now()) {
    return `lr-${now.toString(36)}-${randomBytes(3).toString('hex')}`
  }

  addLearningRevision(revision) {
    const item = { id: this.learningRevisionId(revision.at || Date.now()), ...revision }
    this.learning = { ...this.learning, revisions: [...this.learning.revisions, item] }
    return item
  }

  appendManualVersion(kind = 'manual', now = Date.now()) {
    const id = `v-${now.toString(36)}-${randomBytes(4).toString('hex')}`
    const artifact = {
      title: this.mindmap.title || '课堂',
      review: cloneJson(this.learning.review), mapNodes: cloneJson(this.learning.mapNodes),
      ...(this.learning.mapSource ? { mapSource: this.learning.mapSource } : {}),
      ...(this.learning.mapNote ? { mapNote: this.learning.mapNote } : {}),
    }
    const version = { id, kind, at: now, parentId: this.learning.reviewVersionId || null, model: this.learning.model || null, artifact }
    this.learning = {
      ...this.learning, versions: [...this.learning.versions, version],
      reviewVersionId: id, activeReviewId: id,
    }
    return version
  }

  restoreLearning(input = {}) {
    if (this.learningJob || this.mindmapBusy) {
      return { ok: false, status: 409, error: '正在整合或刷新导图，请稍后再恢复历史版本。', state: this.publicState() }
    }
    if (input.expectedRev !== undefined && input.expectedRev !== null && Number(input.expectedRev) !== this.rev) {
      return { ok: false, status: 409, error: '内容已被更新，请重新加载后再恢复。', code: 'conflict', state: this.publicState() }
    }
    const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : ''
    if (!versionId) return { ok: false, status: 400, error: '缺少要恢复的 versionId。', state: this.publicState() }
    const target = this.learningVersion(this.learning, versionId)
    if (!target) return { ok: false, status: 404, error: '没有找到这个正式复习版版本。', state: this.publicState() }
    if (!isPlainObject(target.artifact.review)) return { ok: false, status: 400, error: '该版本缺少可恢复的正式复习版。', state: this.publicState() }
    const previousLearning = this.learning
    const now = Date.now()
    const newId = `v-${now.toString(36)}-${randomBytes(4).toString('hex')}`
    const artifact = cloneJson(target.artifact)
    const version = { id: newId, kind: 'restore', at: now, parentId: previousLearning.reviewVersionId || null, model: target.model || null, artifact: cloneJson(artifact) }
    const revision = {
      id: this.learningRevisionId(now), at: now, kind: 'restore', targetId: versionId, field: 'version',
      label: '恢复历史正式复习版', before: previousLearning.reviewVersionId || '', after: newId,
      source: 'restore', mode: 'formal', versionId: newId,
    }
    this.learning = {
      ...previousLearning, status: 'done', error: null, review: cloneJson(artifact.review), mapNodes: cloneJson(artifact.mapNodes || []),
      mapSource: artifact.mapSource || 'model', ...(artifact.mapNote ? { mapNote: artifact.mapNote } : {}),
      reviewVersionId: newId, activeReviewId: newId, updatedAt: now,
      versions: [...previousLearning.versions, version], revisions: [...previousLearning.revisions, revision], quizState: {},
    }
    this.bump()
    if (!this.saveSession()) {
      const message = `恢复版本未保存：${this.saveError || '写入失败'}；当前版本保持不变。`
      this.learning = { ...previousLearning, status: 'error', error: message, updatedAt: Date.now() }
      this.bump()
      return { ok: false, status: 500, error: message, state: this.publicState() }
    }
    return { ok: true, restoredFrom: versionId, versionId: newId, state: this.publicState() }
  }

  // ── v0.9 human edits and review history ───────────────────────────────

  editText(value, max, multiline = false) {
    if (typeof value !== 'string') return { ok: false, error: '修订内容必须是文字。' }
    let text = value.replace(/\r\n?/g, '\n').trim()
    if (!multiline) text = text.replace(/[\t ]+/g, ' ').replace(/\n+/g, ' ').trim()
    if (!text) return { ok: false, error: '修订内容不能为空。' }
    if (charLength(text) > max) return { ok: false, error: `修订内容超过长度上限 ${max} 字，未截断、未保存。` }
    return { ok: true, text }
  }

  learningEditFailure(previousLearning, previousMindmap, previousLegacy, previousReminders = null) {
    const message = `修订未保存：${this.saveError || '写入失败'}；请重试。`
    this.learning = { ...previousLearning, status: 'error', error: message, updatedAt: Date.now() }
    this.mindmap = previousMindmap
    this.revisions = previousLegacy
    if (previousReminders) this.learningReminders = previousReminders
    this.bump()
    return { ok: false, status: 500, error: message, state: this.publicState() }
  }

  editSession(input = {}) {
    const kind = String(input?.kind || '')
    if (!['title', 'summary', 'node', 'review'].includes(kind)) return { ok: false, status: 400, error: '不支持的修订类型。', state: this.publicState() }
    if (input.expectedRev !== undefined && input.expectedRev !== null && Number(input.expectedRev) !== this.rev) {
      return { ok: false, status: 409, error: '内容已被更新，请重新加载后再改。', code: 'conflict', state: this.publicState() }
    }
    if (this.learningJob) {
      return { ok: false, status: 409, error: '正式复习版正在整合，请等完成或先取消再修订。', code: 'busy', state: this.publicState() }
    }
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== null) {
      const expected = kind === 'review' ? this.learning.updatedAt
        : kind === 'summary' ? this.summary.updatedAt : this.mindmap.updatedAt
      if (Number(input.expectedUpdatedAt) !== Number(expected)) {
        return { ok: false, status: 409, error: '内容已被更新，请重新加载后再改。', code: 'conflict', state: this.publicState() }
      }
    }
    const beforeLearning = this.learning
    const beforeMindmap = this.mindmap
    const beforeLegacy = [...this.revisions]
    const beforeReminders = cloneJson(this.learningReminders)

    if (kind === 'title') {
      const checked = this.editText(input.text, 80, false)
      if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
      const after = checked.text
      const before = String(this.mindmap.title || '')
      if (before === after) return { ok: true, changed: false, kind: 'title', revision: null, state: this.publicState() }
      // Title intentionally may be longer than the automatic 18-character
      // short-map limit. It is a manual label, pinned against later auto rename.
      const nodes = this.mindmap.nodes.map(n => n.id === 'root' ? { ...n, label: after, pinnedLabel: true } : n)
      const formalNodes = this.learning.mapNodes.map(n => n.id === 'root' ? { ...n, label: after, pinnedLabel: true } : n)
      const now = Date.now()
      this.mindmap = { ...this.mindmap, title: after, nodes, updatedAt: now }
      this.learning = { ...this.learning, mapNodes: formalNodes, titlePinned: true, updatedAt: now }
      this.recordRevision('title', 'title', '课堂标题', before, after)
      const revision = this.addLearningRevision({
        at: now, kind: 'title', targetId: 'title', field: 'title', label: '课堂标题', before, after,
        source: 'manual', mode: 'formal', versionId: this.learning.reviewVersionId || null,
      })
      this.bump()
      if (!this.saveSession()) return this.learningEditFailure(beforeLearning, beforeMindmap, beforeLegacy)
      return { ok: true, changed: true, kind: 'title', revision, state: this.publicState() }
    }

    if (kind === 'summary') {
      if (this.summaryBusy) return { ok: false, status: 409, error: '随堂速记正在更新，请稍后再修订。', state: this.publicState() }
      if (this.cloud.recording || this.cloud.finalizing) return { ok: false, status: 409, error: '这堂课还在录音或整理，结束后再修订随堂速记。', state: this.publicState() }
      const checked = this.editText(input.text, 50000, true)
      if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
      const after = checked.text
      const before = String(this.summary.text || '')
      if (before.trim() === after) return { ok: true, changed: false, kind: 'summary', revision: null, state: this.publicState() }
      const now = Date.now()
      this.summary = {
        ...this.summary, text: after, status: 'done', error: null, updatedAt: now, trigger: 'manual-edit', model: 'manual-edit',
      }
      this.lastSummarizedVersion = this.changeVersion
      this.recordRevision('summary', 'summary', '课堂速记', before, after)
      const revision = this.addLearningRevision({
        at: now, kind: 'summary', targetId: 'summary', field: 'text', label: '随堂速记', before, after,
        source: 'manual', mode: 'quick', versionId: this.learning.reviewVersionId || null,
      })
      this.bump()
      if (!this.saveSession()) return this.learningEditFailure(beforeLearning, beforeMindmap, beforeLegacy)
      return { ok: true, changed: true, kind: 'summary', revision, state: this.publicState() }
    }

    if (kind === 'node') {
      if (this.mindmapBusy) return { ok: false, status: 409, error: '思维导图正在更新，请等完成后再修订。', state: this.publicState() }
      const id = String(input.id || '')
      const rawNode = (this.mindmap.nodes || []).find(n => n.id === id)
      const formalNode = (this.learning.mapNodes || []).find(n => n.id === id)
      if (!rawNode && !formalNode) return { ok: false, status: 404, error: '没有找到这个知识点。', state: this.publicState() }
      const node = formalNode || rawNode
      const field = String(input.field || 'label')
      if (!['label', 'relation', 'detail'].includes(field)) return { ok: false, status: 400, error: '只支持修订节点 label、relation 或 detail。', state: this.publicState() }
      const isRoot = node.id === 'root' || node.parent == null
      const now = Date.now()
      let before, after, revisionTarget = node.id, revisionField = field

      if (field === 'label') {
        if (isRoot) return { ok: false, status: 400, error: '根节点不能直接改名，请改课堂标题。', state: this.publicState() }
        const checked = this.editText(input.text, 100, false)
        if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
        after = checked.text
        before = String(node.label || '')
        if (before === after) return { ok: true, changed: false, kind: 'node', revision: null, state: this.publicState() }
        const change = n => n.id === id ? { ...n, label: after, pinnedLabel: true } : n
        this.mindmap = { ...this.mindmap, nodes: this.mindmap.nodes.map(change), updatedAt: now }
        this.learning = { ...this.learning, mapNodes: this.learning.mapNodes.map(change), updatedAt: now }
      } else if (field === 'relation') {
        if (isRoot) return { ok: false, status: 400, error: '根节点没有关系词，不能修改。', state: this.publicState() }
        const checked = validateRelation(input.text)
        if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
        after = checked.relation
        before = String(node.relation || '')
        if (before === after) return { ok: true, changed: false, kind: 'node', revision: null, state: this.publicState() }
        const change = n => n.id === id ? { ...n, relation: after } : n
        this.mindmap = { ...this.mindmap, nodes: this.mindmap.nodes.map(change), updatedAt: now }
        this.learning = { ...this.learning, mapNodes: this.learning.mapNodes.map(change), updatedAt: now }
      } else {
        const detailId = node.detailId || (Array.isArray(node.detailIds) ? node.detailIds[0] : null)
        if (!this.learning.review || !detailId) return { ok: false, status: 400, error: '这个节点没有关联的正式详情，无法编辑讲解。', state: this.publicState() }
        const location = findReviewItem(this.learning.review, detailId)
        if (!location || location.key !== 'details') return { ok: false, status: 404, error: '没有找到这个节点关联的正式详情。', state: this.publicState() }
        const checked = this.editText(input.text, LIMITS.detailBody, true)
        if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
        after = checked.text
        before = String(location.item.bodyMarkdown || '')
        if (before === after) return { ok: true, changed: false, kind: 'node', revision: null, state: this.publicState() }
        const details = this.learning.review.details.map(d => d.id === detailId ? { ...d, bodyMarkdown: after } : d)
        this.learning = {
          ...this.learning, review: { ...this.learning.review, details }, updatedAt: now,
          quizState: this.learning.quizState, // detail edit does not affect self-test progress
        }
        revisionTarget = detailId
        revisionField = 'detail'
      }

      // A manual node/detail edit keeps the formal review and its map in one
      // immutable snapshot. Raw-only edits (legacy files with no formal map)
      // are logged without inventing a formal review version.
      const hasFormal = Boolean(this.learning.review && Array.isArray(this.learning.mapNodes) && this.learning.mapNodes.length)
      let versionId = this.learning.reviewVersionId || null
      let mode = hasFormal ? 'formal' : 'original'
      if (hasFormal) versionId = this.appendManualVersion('manual', now).id
      const label = field === 'label' ? '知识点标签' : field === 'relation' ? '知识点关系' : '知识点讲解'
      this.recordRevision('node', revisionTarget, label, before, after)
      const revision = this.addLearningRevision({
        at: now, kind: 'node', targetId: revisionTarget, field: revisionField, label,
        before, after, source: 'manual', mode, versionId,
      })
      this.bump()
      if (!this.saveSession()) return this.learningEditFailure(beforeLearning, beforeMindmap, beforeLegacy)
      return { ok: true, changed: true, kind: 'node', revision, state: this.publicState() }
    }

    // Formal review field edits.
    if (!this.learning.review) return { ok: false, status: 400, error: '还没有正式复习版，无法修订正式内容。', state: this.publicState() }
    const field = String(input.field || '')
    const targetId = String(input.targetId || '')
    let section = null, location = null
    if (field === 'conclusion') {
      const checked = this.editText(input.text, LIMITS.conclusion, false)
      if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
      const before = String(this.learning.review.conclusion || '')
      if (before === checked.text) return { ok: true, changed: false, kind: 'review', revision: null, state: this.publicState() }
      section = { key: 'conclusion', itemId: 'conclusion', prop: 'conclusion', label: '课程结论', before, after: checked.text }
    } else {
      if (!targetId) return { ok: false, status: 400, error: '修订正式条目需要 targetId。', state: this.publicState() }
      location = findReviewItem(this.learning.review, targetId)
      if (!location) return { ok: false, status: 404, error: '没有找到要修订的正式条目。', state: this.publicState() }
      const specs = {
        keyPoints: { text: LIMITS.keyPoint }, comparisons: { left: LIMITS.comparison, right: LIMITS.comparison, dimension: LIMITS.comparison, difference: LIMITS.comparison },
        examples: { text: LIMITS.example }, quiz: { question: LIMITS.quizQuestion, answer: LIMITS.quizAnswer, explanation: LIMITS.quizExplanation },
        details: { title: LIMITS.detailTitle, bodyMarkdown: LIMITS.detailBody, body: LIMITS.detailBody },
        focusQuestions: { text: LIMITS.focusQuestion }, emphasis: { text: LIMITS.emphasis },
      }
      const allowed = specs[location.key]
      if (!allowed || !Object.prototype.hasOwnProperty.call(allowed, field)) {
        return { ok: false, status: 400, error: '该正式条目不支持这个字段修订。', state: this.publicState() }
      }
      const prop = field === 'body' ? 'bodyMarkdown' : field
      const multiline = location.key === 'details' && prop === 'bodyMarkdown'
      const checked = this.editText(input.text, allowed[field], multiline)
      if (!checked.ok) return { ok: false, status: 400, error: checked.error, state: this.publicState() }
      const before = String(location.item[prop] ?? '')
      if (before === checked.text) return { ok: true, changed: false, kind: 'review', revision: null, state: this.publicState() }
      const names = { keyPoints: '要点', comparisons: '对比', examples: '例子', quiz: '自测题', details: '详细讲解', focusQuestions: '追问', emphasis: '重点提醒' }
      section = { key: location.key, itemId: targetId, prop, label: `${names[location.key] || '正式条目'} · ${prop}`, before, after: checked.text }
    }
    const now = Date.now()
    let review = cloneJson(this.learning.review)
    if (section.key === 'conclusion') review.conclusion = section.after
    else {
      const index = review[section.key].findIndex(i => i.id === section.itemId)
      if (index < 0) return { ok: false, status: 404, error: '没有找到要修订的正式条目。', state: this.publicState() }
      review[section.key][index] = { ...review[section.key][index], [section.prop]: section.after }
    }
    let quizState = this.learning.quizState
    if (section.key === 'quiz') {
      quizState = { ...this.learning.quizState }
      delete quizState[section.itemId]
    }
    this.learning = { ...this.learning, review, updatedAt: now, quizState }
    const version = this.appendManualVersion('manual', now)
    this.recordRevision('review', section.itemId, section.label, section.before, section.after)
    const revision = this.addLearningRevision({
      at: now, kind: 'review', targetId: section.itemId, field: section.prop, label: section.label,
      before: section.before, after: section.after, source: 'manual', mode: 'formal', versionId: version.id,
    })
    let reminderWarning = null
    if (section.key === 'quiz') {
      const referenced = this.learningReminders.items.filter(i => i && i.sessionId === this.currentMeetingId && i.itemId === section.itemId && i.kind === 'quiz')
      if (referenced.length) {
        this.learningReminders = { ...this.learningReminders, items: this.learningReminders.items.map(i => referenced.includes(i) ? { ...i, needsRecheck: true } : i) }
      }
    }
    this.bump()
    if (!this.saveSession()) return this.learningEditFailure(beforeLearning, beforeMindmap, beforeLegacy, beforeReminders)
    if (section.key === 'quiz' && this.learningReminders.items.some(i => i && i.sessionId === this.currentMeetingId && i.itemId === section.itemId && i.kind === 'quiz' && i.needsRecheck)) {
      const saved = this.saveLearningReminders()
      if (!saved.ok) {
        this.learningReminders = beforeReminders
        reminderWarning = `题目已保存，但提醒的重查标记未能保存：${saved.error}`
      }
    }
    return { ok: true, changed: true, kind: 'review', revision, state: this.publicState(), ...(reminderWarning ? { warning: reminderWarning } : {}) }
  }

  learningRevisionsView() {
    return { ok: true, items: cloneJson(this.learning.revisions || []), legacy: cloneJson(this.revisions || []) }
  }

  // ── v0.9 self-test progress and local glossary ────────────────────────

  recordQuizResult(input = {}) {
    if (this.learningJob) return { ok: false, status: 409, error: '正式复习版正在整合，请稍后再自测。', state: this.publicState() }
    if (!this.learning.review) return { ok: false, status: 400, error: '当前没有正式复习版自测题。', state: this.publicState() }
    const itemId = typeof input.itemId === 'string' ? input.itemId.trim() : ''
    if (!itemId) return { ok: false, status: 400, error: '缺少题目 id。', state: this.publicState() }
    if (input.versionId !== undefined && input.versionId !== null && String(input.versionId) !== (this.learning.activeReviewId || this.learning.reviewVersionId)) {
      return { ok: false, status: 409, error: '题目版本已更新，请刷新后重新作答。', state: this.publicState() }
    }
    const found = findReviewItem(this.learning.review, itemId)
    if (!found || found.key !== 'quiz') return { ok: false, status: 404, error: '没有找到这道自测题。', state: this.publicState() }
    const result = normalizeReminderResult(input.result)
    if (!result) return { ok: false, status: 400, error: 'result 只能是 remembered（记住）或 forgot（还没记住）。', state: this.publicState() }
    const previousLearning = this.learning
    const now = Date.now()
    const old = this.learning.quizState?.[itemId] || {}
    const attempts = (Number(old.attempts) || 0) + 1
    const streak = result === 'remembered' ? (Number(old.correctStreak) || 0) + 1 : 0
    const entry = { ...old, attempts, correctStreak: streak, mastered: streak >= 3, lastResult: result, updatedAt: now }
    const quizState = { ...this.learning.quizState, [itemId]: entry }
    this.learning = { ...this.learning, quizState, updatedAt: now }
    this.bump()
    if (!this.saveSession()) {
      this.learning = { ...previousLearning, status: 'error', error: `自测进度未保存：${this.saveError || '写入失败'}`, updatedAt: Date.now() }
      this.bump()
      return { ok: false, status: 500, error: `自测进度未保存：${this.saveError || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, quizState: cloneJson(quizState), state: this.publicState() }
  }

  learningGlossary(input = {}) {
    const action = String(input.action || '')
    if (!['add', 'update', 'remove'].includes(action)) return { ok: false, status: 400, error: 'action 只能是 add、update 或 remove。', state: this.publicState() }
    const previous = this.learning
    const items = cloneJson(this.learning.glossary || [])
    const now = Date.now()
    const cleanTerm = value => {
      if (typeof value !== 'string') return { ok: false, error: '术语必须是文字。' }
      const text = value.replace(/\s+/g, ' ').trim()
      if (!text) return { ok: false, error: '术语不能为空。' }
      if (charLength(text) > LIMITS.glossaryTerm) return { ok: false, error: `术语不能超过 ${LIMITS.glossaryTerm} 字。` }
      return { ok: true, text }
    }
    const cleanNote = value => {
      if (typeof value !== 'string') return { ok: false, error: '备注必须是文字。' }
      const text = value.replace(/\r\n?/g, '\n').trim()
      if (charLength(text) > LIMITS.glossaryNote) return { ok: false, error: `备注不能超过 ${LIMITS.glossaryNote} 字。` }
      return { ok: true, text }
    }
    const revision = (targetId, field, label, before, after) => this.addLearningRevision({
      at: now, kind: 'glossary', targetId, field, label, before: String(before ?? ''), after: String(after ?? ''),
      source: 'manual', mode: 'formal', versionId: this.learning.reviewVersionId || null,
    })
    let item = null
    let changed = false
    let madeRevisions = []
    if (action === 'add') {
      const term = cleanTerm(input.term)
      if (!term.ok) return { ok: false, status: 400, error: term.error, state: this.publicState() }
      const note = cleanNote(input.note === undefined ? '' : input.note)
      if (!note.ok) return { ok: false, status: 400, error: note.error, state: this.publicState() }
      const existing = items.find(i => String(i.term || '').toLowerCase() === term.text.toLowerCase())
      if (existing) return { ok: true, action, item: cloneJson(existing), duplicate: true, changed: false, state: this.publicState() }
      item = { id: `gl-${now.toString(36)}-${randomBytes(3).toString('hex')}`, term: term.text, note: note.text, at: now }
      items.push(item)
      changed = true
      this.learning = { ...this.learning, glossary: items, updatedAt: now }
      madeRevisions = [revision(item.id, 'term', '术语', '', `${item.term}${item.note ? `｜${item.note}` : ''}`)]
    } else if (action === 'update') {
      const id = typeof input.id === 'string' ? input.id.trim() : ''
      if (!id) return { ok: false, status: 400, error: '修改术语需要 id。', state: this.publicState() }
      const index = items.findIndex(i => i.id === id)
      if (index < 0) return { ok: false, status: 404, error: '没有找到这个术语。', state: this.publicState() }
      const previousItem = items[index]
      let termText = previousItem.term
      if (input.term !== undefined) {
        const term = cleanTerm(input.term)
        if (!term.ok) return { ok: false, status: 400, error: term.error, state: this.publicState() }
        termText = term.text
      }
      if (!String(termText || '').trim()) return { ok: false, status: 400, error: '术语不能为空。', state: this.publicState() }
      const duplicate = items.find(i => i.id !== id && String(i.term || '').toLowerCase() === String(termText).toLowerCase())
      if (duplicate) return { ok: false, status: 409, error: '这个术语已经存在。', state: this.publicState() }
      let noteText = previousItem.note || ''
      if (input.note !== undefined) {
        const note = cleanNote(input.note)
        if (!note.ok) return { ok: false, status: 400, error: note.error, state: this.publicState() }
        noteText = note.text
      }
      if (termText === previousItem.term && noteText === (previousItem.note || '')) {
        return { ok: true, action, item: cloneJson(previousItem), changed: false, state: this.publicState() }
      }
      item = { ...previousItem, term: termText, note: noteText, updatedAt: now }
      items[index] = item
      changed = true
      this.learning = { ...this.learning, glossary: items, updatedAt: now }
      if (termText !== previousItem.term) madeRevisions.push(revision(id, 'term', '术语', previousItem.term, termText))
      if (noteText !== (previousItem.note || '')) madeRevisions.push(revision(id, 'note', '术语备注', previousItem.note || '', noteText))
    } else {
      const id = typeof input.id === 'string' ? input.id.trim() : ''
      if (!id) return { ok: false, status: 400, error: '删除术语需要 id。', state: this.publicState() }
      const index = items.findIndex(i => i.id === id)
      if (index < 0) return { ok: false, status: 404, error: '没有找到这个术语。', state: this.publicState() }
      item = items[index]
      items.splice(index, 1)
      changed = true
      this.learning = { ...this.learning, glossary: items, updatedAt: now }
      madeRevisions = [revision(id, 'term', '术语', `${item.term}${item.note ? `｜${item.note}` : ''}`, '')]
    }
    this.bump()
    if (!this.saveSession()) {
      const message = `术语修改未保存：${this.saveError || '写入失败'}`
      this.learning = { ...previous, status: 'error', error: message, updatedAt: Date.now() }
      this.bump()
      return { ok: false, status: 500, error: message, state: this.publicState() }
    }
    return { ok: true, action: action === 'remove' ? 'remove' : action, item: action === 'remove' ? cloneJson(item) : cloneJson(item), changed, duplicate: false, state: this.publicState() }
  }

  // ── v0.9 reminders: local-only spaced repetition ───────────────────────

  listLearningReminders() {
    const now = Date.now()
    const items = cloneJson(this.learningReminders.items || [])
    const due = items.filter(i => i && i.nextAt <= now && !i.mastered || (i && i.needsRecheck === true && !i.mastered))
    return { ok: true, now, due, items }
  }

  addLearningReminder(input = {}) {
    const sessionId = String(input.sessionId || this.currentMeetingId || '')
    if (!sessionId) return { ok: false, status: 400, error: '缺少课堂 sessionId。', state: this.publicState() }
    const target = this.learningForSession(sessionId)
    if (!target) return { ok: false, status: 404, error: '没有找到目标课堂。', state: this.publicState() }
    const versionId = String(input.reviewVersionId || target.learning.activeReviewId || target.learning.reviewVersionId || '')
    if (!versionId) return { ok: false, status: 400, error: '目标课堂还没有正式复习版。', state: this.publicState() }
    const version = this.learningVersion(target.learning, versionId)
    if (!version) return { ok: false, status: 404, error: '没有找到目标正式版本。', state: this.publicState() }
    const kind = String(input.kind || '')
    if (!REMINDER_KINDS.includes(kind)) return { ok: false, status: 400, error: '提醒 kind 只能是 keyPoint、comparison、example、detail 或 quiz。', state: this.publicState() }
    const itemId = typeof input.itemId === 'string' ? input.itemId.trim() : ''
    if (!itemId) return { ok: false, status: 400, error: '缺少复习条目的 itemId。', state: this.publicState() }
    const found = findReviewItem(version.artifact.review, itemId)
    if (!found) return { ok: false, status: 404, error: '目标版本中没有这个复习条目。', state: this.publicState() }
    if (found.kind !== kind) return { ok: false, status: 400, error: '提醒 kind 与复习条目类型不一致。', state: this.publicState() }
    if (typeof input.textSnapshot !== 'string' || !input.textSnapshot.trim()) {
      return { ok: false, status: 400, error: '加入提醒需要简短的 textSnapshot。', state: this.publicState() }
    }
    const textSnapshot = input.textSnapshot.replace(/\s+/g, ' ').trim()
    if (charLength(textSnapshot) > LIMITS.reminderSnapshot) {
      return { ok: false, status: 400, error: `textSnapshot 不能超过 ${LIMITS.reminderSnapshot} 字。`, state: this.publicState() }
    }
    const key = reminderKey({ sessionId, reviewVersionId: versionId, itemId, kind })
    const existing = this.learningReminders.items.find(i => reminderKey(i) === key)
    if (existing) return { ok: true, status: 200, item: cloneJson(existing), duplicate: true, state: this.publicState() }
    const previous = cloneJson(this.learningReminders)
    const item = newReminderRecord({
      id: `rem-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`,
      sessionId, reviewVersionId: versionId, itemId, kind, textSnapshot,
    })
    this.learningReminders = { ...this.learningReminders, items: [...this.learningReminders.items, item] }
    const saved = this.saveLearningReminders()
    if (!saved.ok) {
      this.learningReminders = previous
      return { ok: false, status: 500, error: `提醒未保存：${saved.error || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, status: 201, item: cloneJson(item), duplicate: false, state: this.publicState() }
  }

  removeLearningReminder(input = {}) {
    const items = this.learningReminders.items
    let index = -1
    if (input.id !== undefined) {
      const id = String(input.id || '')
      index = items.findIndex(i => i.id === id)
    } else {
      const key = reminderKey(input)
      if (!input.sessionId || !input.reviewVersionId || !input.itemId || !input.kind) {
        return { ok: false, status: 400, error: '删除提醒需要 id，或完整的 sessionId、reviewVersionId、itemId、kind。', state: this.publicState() }
      }
      index = items.findIndex(i => reminderKey(i) === key)
    }
    if (index < 0) return { ok: true, removed: false, state: this.publicState() }
    const previous = cloneJson(this.learningReminders)
    this.learningReminders = { ...this.learningReminders, items: items.filter((_, i) => i !== index) }
    const saved = this.saveLearningReminders()
    if (!saved.ok) {
      this.learningReminders = previous
      return { ok: false, status: 500, error: `提醒未保存：${saved.error || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, removed: true, state: this.publicState() }
  }

  recordLearningReminderResult(input = {}) {
    const id = typeof input.id === 'string' ? input.id : ''
    const index = this.learningReminders.items.findIndex(i => i.id === id)
    if (index < 0) return { ok: false, status: 404, error: '没有找到这条复习提醒。', state: this.publicState() }
    let item
    try { item = applyReminderResult(this.learningReminders.items[index], input.result, Date.now()) }
    catch (error) { return { ok: false, status: 400, error: errorText(error), state: this.publicState() } }
    const previous = this.learningReminders
    const items = [...this.learningReminders.items]
    items[index] = item
    this.learningReminders = { ...this.learningReminders, items }
    const saved = this.saveLearningReminders()
    if (!saved.ok) {
      this.learningReminders = previous
      return { ok: false, status: 500, error: `提醒结果未保存：${saved.error || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, item: cloneJson(item), state: this.publicState() }
  }

  // ── v0.9 cross-class links: local-only, verified but stale-safe ────────

  normalizeLinkEndpoint(raw) {
    if (!isPlainObject(raw)) return null
    const allowed = ['sessionId', 'reviewVersionId', 'nodeId', 'itemId']
    if (Object.keys(raw).some(k => !allowed.includes(k))) return null
    const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId.trim() : ''
    const reviewVersionId = typeof raw.reviewVersionId === 'string' ? raw.reviewVersionId.trim() : ''
    if (!sessionId || !reviewVersionId) return null
    const hasNode = raw.nodeId !== undefined && raw.nodeId !== null && raw.nodeId !== ''
    const hasItem = raw.itemId !== undefined && raw.itemId !== null && raw.itemId !== ''
    if (hasNode === hasItem) return null
    const endpoint = { sessionId, reviewVersionId }
    if (hasNode) endpoint.nodeId = typeof raw.nodeId === 'string' ? raw.nodeId.trim() : ''
    else endpoint.itemId = typeof raw.itemId === 'string' ? raw.itemId.trim() : ''
    if (!endpoint.nodeId && !endpoint.itemId) return null
    return endpoint
  }

  linkEndpointState(endpoint) {
    const target = this.learningForSession(endpoint.sessionId)
    const base = {
      exists: Boolean(target), versionExists: false, available: false, isCurrent: Boolean(target?.isCurrent), stale: false, reason: null,
      title: target ? String(target.title || '课堂') : null,
      session: target ? { title: String(target.title || '课堂') } : null,
    }
    if (!target) return { ...base, reason: 'missing-session' }
    const version = this.learningVersion(target.learning, endpoint.reviewVersionId)
    if (!version) return { ...base, reason: 'missing-version' }
    const artifact = version.artifact
    const exists = endpoint.nodeId
      ? (Array.isArray(artifact.mapNodes) && artifact.mapNodes.some(n => n && n.id === endpoint.nodeId))
      : Boolean(findReviewItem(artifact.review, endpoint.itemId))
    if (!exists) return { ...base, versionExists: true, reason: 'missing-item' }
    const active = target.learning.activeReviewId || target.learning.reviewVersionId
    if (endpoint.reviewVersionId !== active) return { ...base, versionExists: true, available: true, stale: true, reason: 'old-version' }
    return { ...base, versionExists: true, available: true, reason: null }
  }

  linkPairKey(a, b) {
    const serialise = endpoint => JSON.stringify([endpoint.sessionId, endpoint.reviewVersionId, endpoint.nodeId || '', endpoint.itemId || ''])
    return [serialise(a), serialise(b)].sort().join('||')
  }

  listLearningLinks(sessionId = '') {
    const filter = String(sessionId || '')
    const items = cloneJson(this.learningLinks.items || [])
      .filter(link => !filter || link.from?.sessionId === filter || link.to?.sessionId === filter)
      .map(link => ({ ...link, fromState: this.linkEndpointState(link.from || {}), toState: this.linkEndpointState(link.to || {}) }))
    return { ok: true, items }
  }

  addLearningLink(input = {}) {
    const from = this.normalizeLinkEndpoint(input.from)
    const to = this.normalizeLinkEndpoint(input.to)
    if (!from || !to) return { ok: false, status: 400, error: '关联端点必须包含 sessionId、reviewVersionId，且恰好一个 nodeId 或 itemId。', state: this.publicState() }
    if (typeof input.note !== 'undefined' && typeof input.note !== 'string') return { ok: false, status: 400, error: '关联备注必须是文字。', state: this.publicState() }
    const note = String(input.note || '').replace(/\r\n?/g, '\n').trim()
    if (charLength(note) > LIMITS.linkNote) return { ok: false, status: 400, error: `关联备注不能超过 ${LIMITS.linkNote} 字。`, state: this.publicState() }
    if (this.linkPairKey(from, from) === this.linkPairKey(to, to)) return { ok: false, status: 400, error: '不能将条目关联到自身。', state: this.publicState() }
    for (const endpoint of [from, to]) {
      const state = this.linkEndpointState(endpoint)
      if (!state.available) return { ok: false, status: 404, error: '关联目标不存在、已丢失或指向不存在的条目，无法保存。', state: this.publicState() }
    }
    const pairKey = this.linkPairKey(from, to)
    const existingIndex = this.learningLinks.items.findIndex(link => this.linkPairKey(link.from, link.to) === pairKey)
    const previous = cloneJson(this.learningLinks)
    const now = Date.now()
    let item, duplicate = false, updated = false
    if (existingIndex >= 0) {
      const existing = this.learningLinks.items[existingIndex]
      if ((existing.note || '') === note) return { ok: true, status: 200, item: cloneJson(existing), duplicate: true, updated: false, state: this.publicState() }
      item = { ...existing, note, updatedAt: now }
      duplicate = true
      updated = true
      const items = [...this.learningLinks.items]
      items[existingIndex] = item
      this.learningLinks = { ...this.learningLinks, items }
    } else {
      item = { id: `lnk-${now.toString(36)}-${randomBytes(4).toString('hex')}`, from, to, note, createdAt: now }
      this.learningLinks = { ...this.learningLinks, items: [...this.learningLinks.items, item] }
    }
    const saved = this.saveLearningLinks()
    if (!saved.ok) {
      this.learningLinks = previous
      return { ok: false, status: 500, error: `关联未保存：${saved.error || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, status: updated ? 200 : 201, item: cloneJson(item), duplicate, updated, state: this.publicState() }
  }

  removeLearningLink(input = {}) {
    const id = typeof input.id === 'string' ? input.id : ''
    if (!id) return { ok: false, status: 400, error: '移除关联需要 id。', state: this.publicState() }
    const index = this.learningLinks.items.findIndex(link => link.id === id)
    if (index < 0) return { ok: true, removed: false, state: this.publicState() }
    const previous = cloneJson(this.learningLinks)
    this.learningLinks = { ...this.learningLinks, items: this.learningLinks.items.filter((_, i) => i !== index) }
    const saved = this.saveLearningLinks()
    if (!saved.ok) {
      this.learningLinks = previous
      return { ok: false, status: 500, error: `关联未保存：${saved.error || '写入失败'}`, state: this.publicState() }
    }
    return { ok: true, removed: true, state: this.publicState() }
  }

  cloudInfo() {
    return {
      recording: this.cloud.recording,
      finalizing: this.cloud.finalizing,
      pending: this.cloud.pending,
      asrProvider: this.config.speechProvider,
      speechLanguage: this.config.speechLanguage || 'auto',
      startedAt: this.cloud.startedAt,
      stoppedAt: this.cloud.stoppedAt,
      audioSeconds: Number(this.cloud.audioCursorSec.toFixed(2)),
      lastError: this.cloud.lastError,
      processedChunks: this.cloud.processed.size,
    }
  }

  startCloudRecording() {
    if (this.cloud.finalizing) return { ok: false, status: 409, error: '上一堂课还在保存最后一段转写和笔记，请稍等。' }
    if (this.cloud.recording) return { ok: true, started: false }
    if (this.learningJob) return { ok: false, status: 409, error: '正式复习版正在整合，请等完成或先取消，再开始新录音。' }
    const now = new Date()
    const id = `cloud-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`
    const title = `课堂录音 ${now.toLocaleString('zh-CN', { hour12: false })}`
    this.resetForMeeting({ id, title, created_at: now.toISOString(), folder_path: null })
    this.cloud = {
      recording: true,
      finalizing: false,
      startedAt: now.getTime(),
      stoppedAt: null,
      sequence: 0,
      audioCursorSec: 0,
      pending: 0,
      lastError: null,
      needFinalSummary: false,
      processed: new Map(),
    }
    this.meetily = { ...this.meetily, connected: true, error: null, source: 'cloud-mic', recordingActive: true, finalizing: false, title }
    this.firstLiveChangeAt = now.getTime()
    this.bump()
    this.saveSession()
    this.log('info', `cloud recording started: ${id}; ASR ${this.config.speechProvider}`)
    return { ok: true, started: true }
  }

  async stopCloudRecording() {
    if (!this.cloud.recording) return { ok: true, stopped: false }
    this.cloud.recording = false
    this.cloud.stoppedAt = Date.now()
    this.cloud.finalizing = true
    this.meetily.recordingActive = false
    this.meetily.finalizing = true
    this.bump()
    this.log('info', 'cloud recording stopped; waiting for pending speech recognition')
    const deadline = Date.now() + 75000
    while (this.cloud.pending > 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 80))
    }
    this.cloud.finalizing = false
    this.meetily.finalizing = false
    this.lastSummaryAttemptAt = 0
    this.mindmapAttemptAt = 0
    const needsFinal = this.transcripts.length > 0 && this.changeVersion > this.lastSummarizedVersion
    if (needsFinal) {
      if (this.summaryBusy) this.cloud.needFinalSummary = true
      else this.startSummary('final')
    }
    const needsFinalMap = this.transcripts.length > 0
      && (this.mindmap.cursor < this.transcripts.length || this.mindmap.nodes.length < 2)
    if (needsFinalMap) {
      this.mindmapNeedFinal = true
      if (!this.mindmapBusy) this.startMindmap('final')
    } else {
      this.mindmapNeedFinal = false
    }
    this.bump()
    this.saveSession()
    return { ok: true, stopped: true }
  }

  async transcribePcm(pcm) {
    const controller = this.ctx.get('speechController')
    if (!controller) throw new Error('DSH 语音识别服务不可用，请确认已登录并启用语音识别插件。')
    const wav = canonicalWavFromPcm(pcm, 16000)
    return controller.transcribe({
      audioBase64: wav.toString('base64'),
      providerId: this.config.speechProvider,
      language: this.config.speechLanguage || 'auto',
    }, AbortSignal.timeout(Number(this.config.asrTimeoutMs) || DEFAULTS.asrTimeoutMs))
  }

  setMindmapMark(rawId, mark, active) {
    const id = String(rawId || '')
    const rawNode = this.mindmap.nodes.some(n => n.id === id)
    const formalNode = Array.isArray(this.learning.mapNodes) && this.learning.mapNodes.some(n => n && n.id === id)
    if (!rawNode && !formalNode) return { ok: false, status: 404, error: '找不到这个导图节点，可能已切换课堂。' }
    if (mark !== 'important' && mark !== 'unfamiliar') return { ok: false, status: 400, error: '标记类型必须是重点或待复习。' }
    const marks = { ...(this.mindmap.marks || {}) }
    const next = { ...(marks[id] || {}) }
    if (active) next[mark] = true
    else delete next[mark]
    if (Object.keys(next).length) marks[id] = next
    else delete marks[id]
    const previousMindmap = this.mindmap
    this.mindmap = { ...this.mindmap, marks }
    this.bump()
    if (!this.saveSession()) {
      this.mindmap = previousMindmap
      this.bump()
      return { ok: false, status: 500, error: `标记未保存：${this.saveError || '写入失败'}`, state: this.mindmapViewState() }
    }
    this.log('info', `mindmap mark ${active ? 'added' : 'removed'}: ${id} ${mark}`)
    return { ok: true, state: this.mindmapViewState() }
  }

  publicState() {
    return {
      ok: true,
      version: 1,
      now: Date.now(),
      rev: this.rev,
      model: { provider: this.config.provider, model: this.config.model },
      summaryIntervalSec: Math.round(this.intervalMs / 1000),
      mindmapIntervalSec: Math.round(this.mindmapIntervalMs / 1000),
      mindmapCooldownSec: Math.round(this.mindmapCooldownMs / 1000),
      cloud: this.cloudInfo(),
      meetily: {
        connected: this.meetily.connected,
        error: this.meetily.error,
        meetingId: this.meetily.meetingId,
        title: this.meetily.title,
        createdAt: this.meetily.createdAt,
        chars: this.meetily.chars,
        lastChangeAt: this.meetily.lastChangeAt,
        lastSnapshotAt: this.meetily.lastSnapshotAt,
        live: Boolean(this.firstLiveChangeAt),
        source: this.meetily.source,
        recordingActive: Boolean(this.meetily.recordingActive),
        finalizing: Boolean(this.meetily.finalizing),
        firstLiveChangeAt: this.firstLiveChangeAt || null,
        transcript: this.transcripts.map(t => ({ id: t.id, start: t.start, end: t.end, text: t.text })),
      },
      summary: {
        text: this.summary.text,
        status: this.summary.status,
        error: this.summary.error,
        updatedAt: this.summary.updatedAt,
        trigger: this.summary.trigger,
        model: this.summary.model,
      },
      mindmap: {
        title: this.mindmap.title,
        nodes: this.mindmap.nodes.map(n => ({ ...n })),
        status: this.mindmap.status,
        error: this.mindmap.error,
        updatedAt: this.mindmap.updatedAt,
        trigger: this.mindmap.trigger,
        model: this.mindmap.model,
        backend: this.mindmap.backend || null,
        cursor: this.mindmap.cursor,
        nextNodeSeq: this.mindmap.nextNodeSeq,
        transcriptCount: this.transcripts.length,
        pendingSegments: Math.max(0, this.transcripts.length - this.mindmap.cursor),
        pendingChars: this.transcripts.slice(this.mindmap.cursor).reduce((sum, t) => sum + String(t.text || '').length, 0),
        marks: { ...this.mindmap.marks },
        history: (this.mindmap.history || []).slice(-40).map(item => ({ ...item })),
        lastRun: this.mindmap.lastRun ? { ...this.mindmap.lastRun } : null,
        nextRunAt: this.mindmap.nextRunAt,
        lastAttemptAt: this.mindmap.lastAttemptAt || this.mindmapAttemptAt || null,
        consecutiveFailures: Number(this.mindmap.consecutiveFailures) || 0,
        autoModel: this.config.mindmapAutoModel || DEFAULTS.mindmapAutoModel,
        manualModel: `${this.config.provider}/${this.config.model}`,
      },
      qaBusy: this.qaBusy,
      qa: this.qa.map(q => ({ ...q })),
      studyBusy: false,
      study: {
        status: this.study.status,
        error: this.study.error,
        updatedAt: this.study.updatedAt,
        model: this.study.model,
        minuteReview: this.study.minuteReview,
        keyPoints: this.study.keyPoints.slice(),
        confusions: this.study.confusions.slice(),
        quiz: this.study.quiz.map(item => ({ ...item })),
      },
      revisions: this.revisions.slice(-80).map(item => ({ ...item })),
      learning: this.learningPublic(),
      learningBusy: this.learningBusy,
      learningRun: this.isCurrentLearningJob(this.learningJob) ? {
        runId: this.learningJob.runId, status: 'running', startedAt: this.learningJob.startedAt,
      } : null,
      learningElsewhere: this.learningJob && !this.isCurrentLearningJob(this.learningJob) ? {
        sessionId: this.learningJob.sessionId, runId: this.learningJob.runId,
      } : null,
      learningRevisions: (this.learning.revisions || []).map(revisionMeta),
      saveError: this.saveError || null,
    }
  }

  mindmapViewState() {
    const state = this.publicState()
    return {
      ok: true,
      rev: state.rev,
      now: state.now,
      model: state.model,
      summaryIntervalSec: state.summaryIntervalSec,
      mindmapIntervalSec: state.mindmapIntervalSec,
      mindmap: state.mindmap,
      cloud: {
        recording: state.cloud.recording,
        finalizing: state.cloud.finalizing,
        audioSeconds: state.cloud.audioSeconds,
        pending: state.cloud.pending,
        asrProvider: state.cloud.asrProvider,
        lastError: state.cloud.lastError,
      },
      meetily: {
        title: state.meetily.title,
        chars: state.meetily.chars,
        transcriptCount: this.transcripts.length,
      },
    }
  }

  async ensureCloudSpeechSelection() {
    try {
      const service = this.ctx.get('speechToText')
      if (service) {
        const before = service.snapshot()
        if (before.selection.providerId !== this.config.speechProvider) {
          await service.configure({ providerId: this.config.speechProvider, language: this.config.speechLanguage || 'auto' })
          this.log('info', `DSH speech input selection switched to ${this.config.speechProvider}`)
        }
      }
    } catch (error) {
      this.log('warn', `could not select cloud speech provider: ${errorText(error)}`)
    }
  }

  routes() {
    return [
      {
        kind: 'exact',
        path: '/api/classroom/record/start',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try {
            const result = this.startCloudRecording()
            if (!result.ok) return sendJson(res, result.status || 409, { ...result, state: this.publicState() })
            sendJson(res, result.started ? 202 : 200, { ...result, state: this.publicState() })
          } catch (error) { sendJson(res, 500, { ok: false, error: errorText(error), state: this.publicState() }) }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/record/stop',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try {
            const result = await this.stopCloudRecording()
            sendJson(res, 200, { ...result, state: this.publicState() })
          } catch (error) { sendJson(res, 500, { ok: false, error: errorText(error), state: this.publicState() }) }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/audio',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          if (!this.cloud.recording) return sendJson(res, 409, { ok: false, error: '当前没有正在进行的录音。', state: this.publicState() })
          let body
          try { body = await readJsonBody(req, 4500000) }
          catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const key = safeId(body.chunkId || `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
          const prior = this.cloud.processed.get(key)
          if (prior) return sendJson(res, 200, { ok: true, duplicate: true, ...prior, state: this.publicState() })
          let pcm
          try {
            const encoded = String(body.pcmBase64 || '')
            if (!encoded || encoded.length > 4_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw Object.assign(new Error('音频段为空或编码无效。'), { status: 400 })
            pcm = Buffer.from(encoded, 'base64')
            if (pcm.length < 320 || pcm.length % 2 !== 0) throw Object.assign(new Error('音频段过短或 PCM16 字节数无效。'), { status: 400 })
            const duration = pcm.length / 32000
            if (duration > Number(this.config.maxAudioChunkSeconds || 30)) throw Object.assign(new Error('音频段超过长度限制。'), { status: 413 })
          } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const token = this.sessionToken
          this.cloud.pending += 1
          this.cloud.lastError = null
          this.bump()
          try {
            const startedAt = Date.now()
            const transcript = await this.transcribePcm(pcm)
            if (token !== this.sessionToken) {
              return sendJson(res, 409, { ok: false, error: '课堂已切换，这张旧的音频段没有写入。', state: this.publicState() })
            }
            const duration = pcm.length / 32000
            const start = this.cloud.audioCursorSec
            const end = Number((start + duration).toFixed(3))
            this.cloud.audioCursorSec = end
            this.cloud.sequence += 1
            const text = String(transcript?.text || '').trim()
            const entry = { id: `cloud-seg-${this.cloud.sequence}`, text, start, end, duration, inferenceMs: Date.now() - startedAt }
            this.cloud.processed.set(key, { transcript: entry })
            if (text) {
              this.transcripts.push({ id: entry.id, text, timestamp: mmss(start), start, end, duration, speaker: null })
              this.applyTranscripts(this.transcripts, 'cloud')
              this.considerAuto()
              this.considerMindmap('auto')
              this.saveSession()
            }
            this.log('info', `cloud ASR chunk ${this.cloud.sequence}: ${duration.toFixed(1)}s audio -> ${text.length} chars in ${Date.now() - startedAt}ms`)
            sendJson(res, 200, { ok: true, transcript: entry, inferenceMs: Date.now() - startedAt, state: this.publicState() })
          } catch (error) {
            const message = errorText(error)
            this.cloud.lastError = message
            this.log('warn', `cloud ASR failed: ${message}`)
            sendJson(res, 502, { ok: false, error: message, state: this.publicState() })
          } finally {
            this.cloud.pending = Math.max(0, this.cloud.pending - 1)
            this.bump()
          }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/state',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          sendJson(res, 200, this.publicState())
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/workspace/open',
        auth: 'required',
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try {
            const origin = this.ctx.webServer.getOrigin()
            const url = `${origin}/api/classroom/workspace?viewToken=${encodeURIComponent(this.viewToken)}`
            await this.openMindmapWindow(url)
            this.log('info', 'opened fused classroom workspace')
            sendJson(res, 200, { ok: true, opened: true })
          } catch (error) {
            this.log('warn', `could not open classroom workspace: ${errorText(error)}`)
            sendJson(res, 500, { ok: false, error: `无法打开课堂工作区：${errorText(error)}` })
          }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/workspace',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try {
            const html = fs.readFileSync(path.join(HERE, 'workspace.html'), 'utf8')
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Length': Buffer.byteLength(html),
              'Cache-Control': 'no-store',
            })
            res.end(html)
          } catch (error) { sendJson(res, 500, { ok: false, error: `无法读取课堂工作区页面：${errorText(error)}` }) }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/workspace/library',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          sendJson(res, 200, { ok: true, items: this.cloudLibrary(), current: this.currentMeetingId })
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/workspace/select',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          try {
            const result = this.selectSavedSession(String(body.meetingId || ''))
            sendJson(res, result.ok ? 200 : (result.status || 400), result)
          } catch (error) { sendJson(res, 500, { ok: false, error: errorText(error) }) }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/mindmap/open',
        auth: 'required',
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try {
            const origin = this.ctx.webServer.getOrigin()
            const url = `${origin}/api/classroom/mindmap-view?viewToken=${encodeURIComponent(this.viewToken)}`
            await this.openMindmapWindow(url)
            this.log('info', 'opened standalone live mind-map window')
            sendJson(res, 200, { ok: true, opened: true })
          } catch (error) {
            this.log('warn', `could not open standalone mind-map window: ${errorText(error)}`)
            sendJson(res, 500, { ok: false, error: `无法打开独立思维导图窗口：${errorText(error)}` })
          }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/mindmap-state',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          sendJson(res, 200, this.mindmapViewState())
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/mindmap-view',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try {
            const html = fs.readFileSync(path.join(HERE, 'mindmap.html'), 'utf8')
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Length': Buffer.byteLength(html),
              'Cache-Control': 'no-store',
            })
            res.end(html)
          } catch (error) { sendJson(res, 500, { ok: false, error: `无法读取思维导图页面：${errorText(error)}` }) }
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/mindmap',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          if (this.mindmapBusy) return sendJson(res, 200, { ok: true, started: false, state: this.mindmapViewState() })
          if (!this.transcripts.length) return sendJson(res, 400, { ok: false, started: false, error: '还没有收到转写。请先在课堂助教里点“开始听课”。', state: this.mindmapViewState() })
          const started = this.startMindmap('manual')
          sendJson(res, started ? 202 : 200, { ok: started, started, state: this.mindmapViewState() })
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/mindmap/mark',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.setMindmapMark(body.id, body.mark, Boolean(body.active))
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/summary',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          if (this.config.enableMeetilyBridge !== false) await this.poll()
          if (this.summaryBusy) return sendJson(res, 200, { ok: true, started: false, state: this.publicState() })
          if (!this.transcripts.length) return sendJson(res, 400, { ok: false, started: false, error: '还没有收到转写。请先点“开始听课”，等第一段识别完成。', state: this.publicState() })
          const started = this.startSummary('manual')
          sendJson(res, started ? 202 : 200, { ok: started, started, state: this.publicState() })
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/generate',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body = {}
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error), state: this.publicState() }) }
          const result = this.startLearning(body)
          sendJson(res, result.status || (result.ok ? 200 : 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/study/generate',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body = {}
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error), state: this.publicState() }) }
          const result = this.startLearning(body)
          sendJson(res, result.status || (result.ok ? 200 : 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/cancel',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          try { await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.cancelLearning()
          sendJson(res, result.ok ? 200 : (result.status || 409), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/versions',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let versionId = ''
          try { versionId = new URL(req.url || '', 'http://localhost').searchParams.get('versionId') || '' } catch { /* no version selected */ }
          const result = this.learningVersionsView(versionId)
          sendJson(res, result.ok ? 200 : (result.status || 404), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/restore',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.restoreLearning(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/revisions',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          sendJson(res, 200, this.learningRevisionsView())
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/quiz/result',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.recordQuizResult(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learning/glossary',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method === 'GET') return sendJson(res, 200, { ok: true, items: cloneJson(this.learning.glossary || []) })
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.learningGlossary(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/reminders',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          sendJson(res, 200, this.listLearningReminders())
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/reminders/add',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.addLearningReminder(body)
          sendJson(res, result.status || (result.ok ? 200 : 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/reminders/remove',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.removeLearningReminder(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/reminders/result',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.recordLearningReminderResult(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/links',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let sessionId = ''
          try { sessionId = new URL(req.url || '', 'http://localhost').searchParams.get('sessionId') || '' } catch { /* all links */ }
          sendJson(res, 200, this.listLearningLinks(sessionId))
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/links/add',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.addLearningLink(body)
          sendJson(res, result.status || (result.ok ? 200 : 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/learn/links/remove',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.removeLearningLink(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/study/search',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let query = ''
          try { query = new URL(req.url || '', 'http://localhost').searchParams.get('q') || '' } catch { /* empty query */ }
          const result = this.searchLibrary(query)
          sendJson(res, result.ok ? 200 : (result.status || 500), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/edit',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          const result = this.editSession(body)
          sendJson(res, result.ok ? 200 : (result.status || 400), result)
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/ask',
        auth: req => this.viewAuth(req),
        handler: async (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          let body
          try { body = await readJsonBody(req) } catch (error) { return sendJson(res, error.status || 400, { ok: false, error: errorText(error) }) }
          if (this.config.enableMeetilyBridge !== false) await this.poll()
          const result = await this.ask(body.question)
          if (!result.accepted) return sendJson(res, result.status || 400, { ok: false, error: result.error, state: this.publicState() })
          sendJson(res, 202, { ok: true, accepted: true, id: result.id, state: this.publicState() })
        },
      },
      {
        kind: 'exact',
        path: '/api/classroom/clear-qa',
        auth: req => this.viewAuth(req),
        handler: (req, res) => {
          if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          const result = this.clearQA()
          sendJson(res, result.ok ? 200 : 409, { ...result, state: this.publicState() })
        },
      },
    ]
  }
}

export function apply(ctx, config = {}) {
  const assistant = new ClassroomAssistant(ctx, config)
  ctx.effect(() => {
    assistant.start()
    return () => assistant.dispose()
  }, 'classroom-assistant.monitor')
  for (const route of assistant.routes()) {
    ctx.effect(() => ctx.webServer.register(route), `classroom-assistant.route(${route.path})`)
  }
  return assistant
}
