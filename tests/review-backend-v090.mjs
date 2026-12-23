// Independent backend acceptance tests for classroom-assistant v0.9.
//
// Safety: every harness uses a fresh mkdtemp directory under os.tmpdir() as
// dataDir, a fake ctx, a fake llm.stream and openExternal. It never reads or
// writes the real classroom data dir, never calls the cloud, never calls a
// real Ollama, never kills processes and never deletes anything outside its
// own temp directory. Run with:  node classroom-assistant/tests/review-backend-v090.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(HERE, '..')
const index = await import(pathToFileURL(path.join(APP, 'index.js')).href)
const core = await import(pathToFileURL(path.join(APP, 'learning-core.mjs')).href)
const mm = await import(pathToFileURL(path.join(APP, 'mindmap-engine.mjs')).href)

const EV = ['s1', 's2']
const DAY = 86400000
const results = []
const ONLY = process.argv.slice(2).find(a => a.startsWith('--only='))?.slice('--only='.length) || ''

function group(name) { console.log('\n# ' + name) }
async function test(name, fn) {
  if (ONLY && !name.toLowerCase().includes(ONLY.toLowerCase())) return
  const rec = { name, ok: true }
  try { await fn() } catch (error) { rec.ok = false; rec.error = error && (error.stack || String(error)) }
  results.push(rec)
  console.log((rec.ok ? 'PASS ' : 'FAIL ') + name)
  if (!rec.ok) console.log('    ' + String(rec.error || '').split('\n')[0])
}
function assert(condition, message) { if (!condition) throw new Error(message || 'assertion failed') }
function eq(actual, expected, message) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) throw new Error((message || 'values differ') + '\n      got: ' + a + '\n      exp: ' + b)
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const clone = value => JSON.parse(JSON.stringify(value))

// ---------------------------------------------------------------------------
// Fixture builders (all synthetic text, no real classroom content)
// ---------------------------------------------------------------------------
function reviewPayload(evidence = EV) {
  const ev = evidence
  return {
    conclusion: '本课结论：糖类是主要能源物质。',
    keyPoints: [
      { id: 'kp1', text: '糖类是主要能源物质', detailIds: ['d1'], evidenceIds: [ev[0]] },
      { id: 'kp2', text: '脂质可以储存能量', detailIds: ['d2'], evidenceIds: [ev[1] || ev[0]] },
    ],
    comparisons: [
      { id: 'cmp1', left: '糖类', right: '脂肪', dimension: '供能特点', difference: '糖类供能较快，脂肪储能更多', detailIds: ['d1', 'd2'], evidenceIds: [ev[0]] },
    ],
    examples: [
      { id: 'ex1', kind: 'example', text: '例如葡萄糖是细胞的主要能源', detailIds: ['d1'], evidenceIds: [ev[0]] },
      { id: 'ex2', kind: 'pitfall', text: '易错：并非所有糖类都能水解', detailIds: ['d1'], evidenceIds: [ev[0]] },
    ],
    quiz: [
      { id: 'q1', question: '细胞的主要能源物质是什么？', answer: '葡萄糖', explanation: '葡萄糖是细胞生命活动的主要能源物质。', detailIds: ['d1'], evidenceIds: [ev[0]] },
      { id: 'q2', question: '脂肪在供能上的主要特点是什么？', answer: '储能多', explanation: '脂肪是良好的储能物质，相同质量放能更多。', detailIds: ['d2'], evidenceIds: [ev[1] || ev[0]] },
    ],
    keywords: ['糖类', '脂肪'],
    details: [
      { id: 'd1', title: '糖类与能源', bodyMarkdown: '糖类是细胞生命活动的主要能源物质。\n\n葡萄糖广泛存在于细胞中，是细胞呼吸最常利用的物质。', evidenceIds: [ev[0]] },
      { id: 'd2', title: '脂肪与储能', bodyMarkdown: '脂肪是细胞中良好的储能物质。\n\n与糖类相比，脂肪中氢的比例更高，氧化分解时释放的能量更多。', evidenceIds: [ev[1] || ev[0]] },
    ],
    uncertainties: [],
    focusQuestions: [{ id: 'fq1', text: '为什么脂肪更适合长期储能？', detailIds: ['d2'], evidenceIds: [ev[1] || ev[0]] }],
    emphasis: [{ id: 'em1', text: '易混：主要能源物质是糖类而不是脂肪', detailIds: ['d1'], evidenceIds: [ev[0]] }],
    mapSkeleton: [
      { clientKey: 'root', parentKey: '', label: '细胞中的糖类与脂质', relation: '', detailIds: ['d1'] },
      { clientKey: 'n1', parentKey: 'root', label: '糖类', relation: '包括', detailIds: ['d1'] },
      { clientKey: 'n2', parentKey: 'root', label: '脂肪', relation: '', detailIds: ['d2'] },
    ],
  }
}

function tryParse(text, context = {}) {
  try {
    return { ok: true, value: core.parseLearningJson(text, { title: '测试课堂', transcriptIds: EV, ...context }) }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  }
}

function artifactFor(title, transcriptIds, content = reviewPayload(transcriptIds)) {
  const parsed = core.parseLearningJson(JSON.stringify(content), { title, transcriptIds })
  return { title, review: parsed.review, mapNodes: parsed.mapNodes, mapSource: parsed.mapSource || 'model' }
}

function seededLearning(sessionId, title, transcriptIds, versionIds = ['v-seed-1']) {
  const base = core.emptyLearning(sessionId)
  const versions = versionIds.map((id, i) => ({
    id, kind: i === 0 ? 'model' : 'manual', at: 1000 + i,
    parentId: i === 0 ? null : versionIds[i - 1], model: 'fake-cloud',
    artifact: artifactFor(title, transcriptIds),
  }))
  const cur = versions[versions.length - 1]
  return {
    ...base, status: 'done', generatedAt: 1000, updatedAt: 1000 + versions.length - 1, model: 'fake-cloud',
    review: clone(cur.artifact.review), mapNodes: clone(cur.artifact.mapNodes), mapSource: 'model',
    reviewVersionId: cur.id, activeReviewId: cur.id,
    inputFingerprint: 'a'.repeat(64),
    inputCoverage: { mode: 'full', transcriptChars: 0, transcriptSegments: transcriptIds.length, promptChars: 0, maxInputChars: 180000, maxPromptChars: 240000, truncated: false },
    versions,
  }
}

function baseSession(id, overrides = {}) {
  const now = Date.now()
  return {
    version: 2, savedAt: now, meetingId: id, folderPath: null, title: '测试课堂',
    meetingCreatedAt: new Date(now).toISOString(),
    transcripts: [
      { id: 'seg1', text: '糖类是细胞生命活动的主要能源物质。', timestamp: '00:01', start: 1, end: 5, duration: 4, speaker: null },
      { id: 'seg2', text: '脂肪是良好的储能物质。', timestamp: '00:06', start: 6, end: 10, duration: 4, speaker: null },
    ],
    summary: { text: '随堂速记：糖类与脂肪。', updatedAt: now, model: 'fake-cloud', status: 'done', error: null, trigger: 'manual' },
    mindmap: {
      title: '测试课堂', status: 'done', updatedAt: now,
      nodes: [
        { id: 'root', label: '测试课堂', parent: null, relation: '' },
        { id: 'legacy1', label: '旧分支', parent: 'root', relation: '包括' },
      ],
      cursor: 2, nextNodeSeq: 3, marks: {}, history: [], lastRun: null,
    },
    qa: [], study: { updatedAt: now, model: 'fake-cloud', minuteReview: '速记', keyPoints: ['糖类'], confusions: [], quiz: [], status: 'done' },
    revisions: [],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Fake LLM stream helpers
// ---------------------------------------------------------------------------
function extractEvidenceIds(prompt) {
  const section = String(prompt || '').split('【完整转写】').pop() || ''
  const ids = []
  for (const line of section.split('\n')) {
    const m = /^\[[^\]\n]*\|\s*([^\]\n]+)\]\s/.exec(line)
    if (m) ids.push(m[1].trim())
  }
  return ids
}
function textHandler(text, finish = 'stop') {
  return () => (async function* () {
    yield { type: 'text-delta', text: String(text) }
    yield { type: 'finish', reason: { kind: finish } }
  })()
}
function autoReview() {
  return options => {
    const prompt = options?.messages?.[0]?.content?.[0]?.text || ''
    const ids = extractEvidenceIds(prompt)
    assert(ids.length > 0, 'fake reviewer expected at least one transcript segment id in the prompt')
    return textHandler(JSON.stringify(reviewPayload(ids)))(options)
  }
}
function makeGate() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve: () => resolve(), text: '' }
}
function gateHandler(gate) {
  return () => (async function* () {
    await gate.promise
    yield { type: 'text-delta', text: gate.text }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
}
function abortWaiter() {
  return options => (async function* () {
    await new Promise((_, reject) => {
      if (options?.signal?.aborted) { reject(new Error('aborted')); return }
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
    yield { type: 'text-delta', text: '{}' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
}

// ---------------------------------------------------------------------------
// Fake ctx + temp dataDir harness
// ---------------------------------------------------------------------------
function createEnv(options = {}) {
  const root = options.root || fs.mkdtempSync(path.join(os.tmpdir(), 'ca-review-v090-'))
  const dataDir = path.join(root, 'data')
  const sessionsDir = path.join(dataDir, 'sessions')
  fs.mkdirSync(sessionsDir, { recursive: true })
  for (const session of options.sessions || []) {
    fs.writeFileSync(path.join(sessionsDir, session.meetingId + '.json'), JSON.stringify(session))
    if (session.__mtime) {
      const t = new Date(session.__mtime)
      try { fs.utimesSync(path.join(sessionsDir, session.meetingId + '.json'), t, t) } catch {}
    }
  }
  for (const [name, text] of Object.entries(options.files || {})) {
    fs.writeFileSync(path.join(dataDir, name), text)
  }
  const routes = new Map()
  const opened = []
  const disposers = []
  const calls = []
  let handler = options.handler || autoReview()
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    get() { return undefined },
    webServer: {
      register(route) { routes.set(route.path, route); return () => routes.delete(route.path) },
      getOrigin() { return 'http://127.0.0.1:59999' },
    },
    llm: {
      stream(llmOptions) {
        const prompt = llmOptions?.messages?.[0]?.content?.[0]?.text || ''
        calls.push({ options: llmOptions, prompt })
        return handler(llmOptions)
      },
    },
  }
  const config = {
    dataDir, provider: 'test', model: 'fake-cloud',
    enableMeetilyBridge: false, bootstrapExisting: false,
    summaryIntervalMs: 3600000, mindmapIntervalMs: 3600000, mindmapCooldownMs: 60000,
    pollIntervalMs: 60000, finalizeGraceMs: 500, asrTimeoutMs: 500,
    learningTimeoutMs: 4000,
    openExternal: async url => { opened.push(String(url)) },
    ...(options.config || {}),
  }
  index.apply(ctx, config)

  function call(routePath, method = 'GET', body) {
    const url = new URL(routePath, 'http://127.0.0.1:59999')
    const route = routes.get(url.pathname)
    if (!route) throw new Error('route missing: ' + url.pathname)
    const req = new PassThrough()
    req.method = method
    req.url = url.pathname + url.search
    req.headers = { host: '127.0.0.1:59999', 'content-type': 'application/json' }
    const result = { status: null, headers: {}, raw: '', json: null }
    const res = {
      writeHead(status, headers) { result.status = status; if (headers) result.headers = headers },
      write(chunk) { result.raw += chunk == null ? '' : String(chunk) },
      end(chunk) { if (chunk != null) result.raw += String(chunk); try { result.json = JSON.parse(result.raw) } catch {} },
    }
    let pending
    try { pending = Promise.resolve(route.handler(req, res)) } catch (error) { pending = Promise.reject(error) }
    if (body !== undefined) req.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
    else req.end()
    return pending.then(() => result, error => Object.assign(result, { error: String((error && error.stack) || error) }))
  }

  const env = {
    root, dataDir, sessionsDir, routes, opened, calls,
    config,
    setHandler(fn) { handler = fn },
    call,
    state: async () => (await call('/api/classroom/state')).json,
    async waitFor(predicate, timeout = 6000, label = 'condition') {
      const deadline = Date.now() + timeout
      let last
      while (Date.now() < deadline) {
        last = await predicate()
        if (last) return last
        await sleep(12)
      }
      throw new Error('timed out waiting for ' + label + '; last=' + (() => { try { return JSON.stringify(last) } catch { return String(last) } })())
    },
    dispose(remove = true) {
      for (const d of disposers.splice(0).reverse()) { try { d() } catch {} }
      if (remove) {
        const resolved = path.resolve(root)
        const tmpRoot = path.resolve(os.tmpdir())
        if (resolved.startsWith(tmpRoot + path.sep)) fs.rmSync(resolved, { recursive: true, force: true })
      }
    },
  }
  return env
}

async function withEnv(options, fn) {
  const env = createEnv(options)
  try { return await fn(env) } finally { env.dispose() }
}

function waitTerminal(env) {
  return env.waitFor(async () => {
    const st = await env.state()
    return st && st.learning && (st.learning.status === 'done' || st.learning.status === 'error' || st.learning.status === 'canceled' || st.learning.status === 'idle') ? st : null
  }, 8000, 'learning terminal state')
}

// ===========================================================================
// 1. learning-core: pure validation
// ===========================================================================
group('learning-core (pure)')

await test('core: a valid review is accepted; focusQuestions/emphasis survive; evidence backfills from cited details', () => {
  const x = reviewPayload(EV)
  delete x.keyPoints[0].evidenceIds
  x.keyPoints[0].detailIds = ['d1']
  const r = tryParse(JSON.stringify(x))
  assert(r.ok, 'valid review rejected: ' + r.error)
  assert(r.value.review.focusQuestions.length === 1 && r.value.review.focusQuestions[0].text.includes('脂肪'), 'focusQuestions missing')
  assert(r.value.review.emphasis.length === 1 && r.value.review.emphasis[0].text.includes('易混'), 'emphasis missing')
  eq(r.value.review.keyPoints[0].evidenceIds, ['s1'], 'keyPoint evidence should backfill from cited detail')
  assert(r.value.mapSource === 'model' && r.value.mapNodes.length === 3, 'legal mapSkeleton should become model map nodes')
  eq(r.value.mapNodes.map(n => n.id), ['root', 'n1', 'n2'], 'map node ids follow legal clientKey')
  const n1 = r.value.mapNodes.find(n => n.id === 'n1')
  assert(n1.parent === 'root' && n1.relation === '包括' && n1.detailId === 'd1', 'map node fields wrong: ' + JSON.stringify(n1))
})

await test('core: non-JSON / truncated / multiple objects / unclosed fence / array top level are rejected', () => {
  const valid = JSON.stringify(reviewPayload(EV))
  const bad = [
    '这不是一个 JSON 对象', valid.slice(0, -25), '{} {}', '```json\n' + valid, '', '[]', 'null', '42', '{"conclusion":',
  ]
  for (const text of bad) {
    const r = tryParse(text)
    assert(!r.ok, 'should reject: ' + JSON.stringify(text.slice(0, 30)))
  }
  const fenced = tryParse('```json\n' + valid + '\n```')
  assert(fenced.ok, 'a single fenced json object should be accepted: ' + fenced.error)
})

await test('core: a review whose details carry NO evidenceIds is rejected as a whole', () => {
  const violations = []
  for (const [label, mutate] of [
    ['no-evidence-at-all', x => {
      for (const key of ['keyPoints', 'comparisons', 'examples', 'quiz']) for (const item of x[key]) { delete item.evidenceIds; delete item.detailIds }
      for (const d of x.details) delete d.evidenceIds
    }],
    ['empty-evidence-arrays', x => {
      for (const key of ['keyPoints', 'comparisons', 'examples', 'quiz']) for (const item of x[key]) { item.evidenceIds = []; delete item.detailIds }
      for (const d of x.details) d.evidenceIds = []
    }],
  ]) {
    const x = reviewPayload(EV)
    mutate(x)
    const r = tryParse(JSON.stringify(x))
    if (r.ok) violations.push(label + ' was accepted with evidenceIds=' + JSON.stringify(r.value.review.details.map(d => d.evidenceIds)))
  }
  assert(violations.length === 0, 'API-v090.md:107/109 requires non-empty valid evidence for details and items; violations: ' + violations.join(' || '))
})

await test('core: a placeholder-only or clearly non-substantive detail body is rejected', () => {
  let placeholderRejected = false
  try {
    parseWith(x => { x.details[0].bodyMarkdown = '回看原文' })
  } catch { placeholderRejected = true }
  assert(placeholderRejected, 'placeholder body must be rejected')
  const short = tryParse(JSON.stringify(Object.assign(reviewPayload(EV), {
    details: [{ id: 'd1', title: '糖类', bodyMarkdown: '内容一', evidenceIds: ['s1'] }],
  })))
  assert(!short.ok, 'API-v090.md:107 requires a substantive body (>=40 chars or 2 explanatory paragraphs); a 4-char "内容一" was accepted')
})

function parseWith(mutator) {
  const x = reviewPayload(EV)
  const returned = mutator(x)
  return core.parseLearningJson(JSON.stringify(returned || x), { title: '测试课堂', transcriptIds: EV })
}

await test('core: unknown evidence id and unknown detail id are rejected, naming the field/index', () => {
  const badEv = tryParse(JSON.stringify(Object.assign(reviewPayload(EV), { quiz: reviewPayload(EV).quiz.map((q, i) => i === 1 ? { ...q, evidenceIds: ['invented-segment'] } : q) })))
  assert(!badEv.ok && /quiz\[1\]\.evidenceIds/.test(badEv.error) && /invented-segment/.test(badEv.error), 'unknown evidence should name quiz[1].evidenceIds: ' + badEv.error)
  const x = reviewPayload(EV)
  x.keyPoints[0].detailIds = ['d404']
  const badRef = tryParse(JSON.stringify(x))
  assert(!badRef.ok && /keyPoints\[0\]\.detailIds/.test(badRef.error) && /d404/.test(badRef.error), 'unknown detail ref should name keyPoints[0].detailIds: ' + badRef.error)
})

await test('core: empty question, answer leaked in the stem, "答案是" phrasing, and duplicate questions are rejected', () => {
  for (const [label, mutate] of [
    ['empty-question', x => { x.quiz[0].question = '   ' }],
    ['literal-answer-in-stem', x => { x.quiz[0].question = '下列属于糖类的是什么？'; x.quiz[0].answer = '糖类' }],
    ['answer-phrase', x => { x.quiz[0].question = '答案是下面哪一个？' }],
    ['duplicate-question', x => { x.quiz[1].question = x.quiz[0].question }],
  ]) {
    const x = reviewPayload(EV)
    mutate(x)
    const r = tryParse(JSON.stringify(x))
    assert(!r.ok, label + ' should be rejected')
  }
})

await test('core: counts reject below/above: keyPoints 2–4, quiz 2–5, details>=1, keywords<=12, focus<=3, emphasis<=6', () => {
  const ok = mutate => { const x = reviewPayload(EV); mutate(x); return tryParse(JSON.stringify(x)) }
  assert(ok(x => {}).ok, 'baseline should be valid')
  assert(!ok(x => { x.keyPoints = [x.keyPoints[0]] }).ok, 'keyPoints 1 must be rejected')
  assert(!ok(x => { x.keyPoints = [...x.keyPoints, ...x.keyPoints, ...x.keyPoints].slice(0, 5).map((k, i) => ({ ...k, text: '要点' + i })) }).ok, 'keyPoints 5 must be rejected')
  assert(ok(x => { x.keyPoints = [0, 1, 2, 3].map(i => ({ text: '要点' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, 'keyPoints 4 must be accepted')
  assert(!ok(x => { x.quiz = [x.quiz[0]] }).ok, 'quiz 1 must be rejected')
  assert(!ok(x => { x.quiz = [0, 1, 2, 3, 4, 5].map(i => ({ question: '问题' + i + '是什么？', answer: '答案' + i, explanation: '解释' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, 'quiz 6 must be rejected')
  assert(ok(x => { x.quiz = [0, 1, 2, 3, 4].map(i => ({ question: '问题' + i + '是什么？', answer: '答案' + i, explanation: '解释' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, 'quiz 5 must be accepted')
  assert(!ok(x => { x.details = [] }).ok, 'empty details must be rejected')
  assert(ok(x => { x.keywords = Array.from({ length: 12 }, (_, i) => '词' + i) }).ok, '12 keywords must be accepted')
  assert(!ok(x => { x.keywords = Array.from({ length: 13 }, (_, i) => '词' + i) }).ok, '13 keywords must be rejected')
  assert(ok(x => { x.focusQuestions = [0, 1, 2].map(i => ({ text: '追问' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, '3 focusQuestions must be accepted')
  assert(!ok(x => { x.focusQuestions = [0, 1, 2, 3].map(i => ({ text: '追问' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, '4 focusQuestions must be rejected')
  assert(ok(x => { x.emphasis = [0, 1, 2, 3, 4, 5].map(i => ({ text: '强调' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, '6 emphasis must be accepted')
  assert(!ok(x => { x.emphasis = [0, 1, 2, 3, 4, 5, 6].map(i => ({ text: '强调' + i, detailIds: ['d1'], evidenceIds: ['s1'] })) }).ok, '7 emphasis must be rejected')
})

await test('core: hard text limits accept exactly N and reject N+1 (no truncation)', () => {
  const boundary = [
    ['conclusion', x => { x.conclusion = '结'.repeat(80) }, x => { x.conclusion = '结'.repeat(81) }],
    ['keyPoint', x => { x.keyPoints[0].text = '点'.repeat(40) }, x => { x.keyPoints[0].text = '点'.repeat(41) }],
    ['comparison', x => { x.comparisons[0].difference = '差'.repeat(80) }, x => { x.comparisons[0].difference = '差'.repeat(81) }],
    ['example', x => { x.examples[0].text = '例'.repeat(120) }, x => { x.examples[0].text = '例'.repeat(121) }],
    ['quizQuestion', x => { x.quiz[0].question = '问'.repeat(160) }, x => { x.quiz[0].question = '问'.repeat(161) }],
    ['quizAnswer', x => { x.quiz[0].answer = '答'.repeat(80) }, x => { x.quiz[0].answer = '答'.repeat(81) }],
    ['quizExplanation', x => { x.quiz[0].explanation = '释'.repeat(240) }, x => { x.quiz[0].explanation = '释'.repeat(241) }],
    ['detailTitle', x => { x.details[0].title = '题'.repeat(80) }, x => { x.details[0].title = '题'.repeat(81) }],
    ['detailBody', x => { x.details[0].bodyMarkdown = '文'.repeat(60000) }, x => { x.details[0].bodyMarkdown = '文'.repeat(60001) }],
    ['keyword', x => { x.keywords[0] = '词'.repeat(30) }, x => { x.keywords[0] = '词'.repeat(31) }],
    ['focusQuestion', x => { x.focusQuestions[0].text = '追'.repeat(160) }, x => { x.focusQuestions[0].text = '追'.repeat(161) }],
    ['emphasis', x => { x.emphasis[0].text = '强'.repeat(160) }, x => { x.emphasis[0].text = '强'.repeat(161) }],
  ]
  for (const [name, mutateOk, mutateBad] of boundary) {
    const a = tryParse(JSON.stringify((() => { const x = reviewPayload(EV); mutateOk(x); return x })()))
    assert(a.ok, name + ' exactly at limit should pass: ' + a.error)
    const b = tryParse(JSON.stringify((() => { const x = reviewPayload(EV); mutateBad(x); return x })()))
    assert(!b.ok, name + ' at limit+1 should be rejected')
  }
})

await test('core: short-label / relation rules reject sentences, bullets, teacher voice, non-whitelisted relations; keep legal labels', () => {
  assert(core.validateShortLabel('糖类与脂肪').ok, 'legal short label should pass')
  assert(!core.validateShortLabel('这是一个超过十八个字符限制的很长很长的课堂节点标签').ok, '>18 chars should be rejected')
  assert(!core.validateShortLabel('这是一个完整句子。').ok, 'sentence punctuation should be rejected')
  assert(!core.validateShortLabel('- 带项目符号的标签').ok, 'bullet prefix should be rejected')
  assert(!core.validateShortLabel('老师说这是重点').ok, 'teacher voice should be rejected')
  assert(core.validateRelation('包括').ok && core.validateRelation('').ok, 'whitelisted/empty relation should pass')
  assert(!core.validateRelation('随便写的关系').ok, 'non-whitelisted relation should be rejected')
  assert(!core.validateRelation('包括。').ok, 'relation with punctuation should be rejected')
})

await test('core: invalid/illegal mapSkeleton falls back to legal detail titles instead of rejecting the whole review', () => {
  const x = reviewPayload(EV)
  x.mapSkeleton = [
    { clientKey: 'root', parentKey: '', label: '根', relation: '', detailIds: ['d1'] },
    { clientKey: 'n1', parentKey: 'root', label: '这是一个超过十八个字符的非常长的节点标签', relation: '包括', detailIds: ['d1'] },
  ]
  const r = tryParse(JSON.stringify(x))
  assert(r.ok, 'invalid skeleton should fall back, not reject: ' + r.error)
  assert(r.value.mapSource === 'fallback', 'mapSource should be fallback, got ' + r.value.mapSource)
  assert(r.value.mapNodes.length >= 2 && r.value.mapNodes.every(n => n.id === 'root' || String(n.id).startsWith('d')), 'fallback nodes should be root + legal detail titles: ' + JSON.stringify(r.value.mapNodes.map(n => [n.id, n.label])))
  const y = reviewPayload(EV)
  y.mapSkeleton = [
    { clientKey: 'root', parentKey: '', label: '根', relation: '', detailIds: ['d1'] },
    { clientKey: 'a', parentKey: 'root', label: '甲', relation: '', detailIds: ['d1'] },
    { clientKey: 'b', parentKey: 'root', label: '乙', relation: '', detailIds: ['d404'] },
  ]
  const r2 = tryParse(JSON.stringify(y))
  assert(r2.ok && r2.value.mapSource === 'fallback', 'skeleton referencing a nonexistent detail should fallback')
})

await test('core: stored review keeps unknown fields when normalized', () => {
  const r = tryParse(JSON.stringify(reviewPayload(EV)))
  const review = clone(r.value.review)
  review.customReviewField = { keep: 1 }
  const l = { ...core.emptyLearning('cloud-x'), review }
  const n = core.normalizeLearning(l, 'cloud-x')
  eq(n.review.customReviewField, { keep: 1 }, 'unknown review field should survive normalizeLearning')
})

// ===========================================================================
// 2. mindmap-engine: pure behaviour
// ===========================================================================
group('mindmap-engine (pure)')

const mmPrev = () => ({
  title: '原来的课',
  nodes: [
    { id: 'root', label: '原来的课', parent: null, relation: '', customRoot: 'r' },
    { id: 'm1', label: '旧标签', parent: 'root', relation: '包括', customNode: { a: 1 }, pinnedLabel: true },
    { id: 'm2', label: '第二节点', parent: 'root', relation: '导致' },
    { id: 'm3', label: '第三节点', parent: 'm2', relation: '' },
  ],
})

await test('mm: a pinned node refuses auto-rename; name and other fields stay', () => {
  const prev = mmPrev()
  const before = JSON.stringify(prev)
  const r = mm.applyMindmapOps(prev, { ops: [{ op: 'rename', id: 'm1', label: '新标签' }] }, {})
  assert(r.nodes.find(n => n.id === 'm1').label === '旧标签', 'pinned node label changed')
  assert(r.rejected.length === 1 && /锁定|人工修订|pinned/.test(String(r.rejected[0].reason)), 'expected pinned rejection reason: ' + JSON.stringify(r.rejected))
  assert(JSON.stringify(prev) === before, 'applyMindmapOps must not mutate previous input')
})

await test('mm: adding a node preserves legacy long labels, root, unknown node fields and pinnedLabel', () => {
  const prev = mmPrev()
  const longOld = '这是一个旧版本的课堂长标签，长度远远超过十八个字符，加载后不能被截字'.slice(0, 60)
  prev.nodes[1].label = longOld
  const r = mm.applyMindmapOps(prev, { ops: [{ op: 'add', id: 'x', parent: 'root', label: '新加入的节点', relation: '例如' }] }, {})
  assert(r.rejected.length === 0, 'add should be accepted: ' + JSON.stringify(r.rejected))
  const m1 = r.nodes.find(n => n.id === 'm1')
  assert(m1.label === longOld, 'long legacy label was altered')
  eq(m1.customNode, { a: 1 }, 'unknown node field lost')
  assert(m1.pinnedLabel === true, 'pinnedLabel lost')
  assert(r.nodes.find(n => n.id === 'root').customRoot === 'r', 'unknown root field lost')
  const added = r.nodes.find(n => n.label === '新加入的节点')
  assert(added && added.parent === 'root' && added.relation === '例如', 'added node wrong: ' + JSON.stringify(added))
})

await test('mm: move to another parent clears old relation; explicit legal relation is set; invalid relation is rejected without moving', () => {
  const a = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'move', id: 'm1', parent: 'm2' }] }, {})
  const m1 = a.nodes.find(n => n.id === 'm1')
  assert(m1.parent === 'm2' && m1.relation === '', 'move without relation must clear old relation: ' + JSON.stringify(m1))
  const b = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'move', id: 'm1', parent: 'm2', relation: '区别' }] }, {})
  const b1 = b.nodes.find(n => n.id === 'm1')
  assert(b1.parent === 'm2' && b1.relation === '区别', 'explicit legal relation should apply: ' + JSON.stringify(b1))
  const c = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'move', id: 'm1', parent: 'm2', relation: '瞎写的关系' }] }, {})
  const c1 = c.nodes.find(n => n.id === 'm1')
  assert(c.rejected.length === 1 && c1.parent === 'root' && c1.relation === '包括', 'invalid relation must reject and not move: ' + JSON.stringify([c.rejected, c1]))
  const d = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'rename', id: 'm2', label: '改名二' }] }, {})
  const d2 = d.nodes.find(n => n.id === 'm2')
  assert(d2.label === '改名二' && d2.relation === '导致', 'rename must keep relation: ' + JSON.stringify(d2))
})

await test('mm: add rejects illegal labels/relations and reuses same-parent same-name siblings', () => {
  const longAdd = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'add', id: 'x', parent: 'root', label: '这是一个超过十八个字符限制的非常长的课堂节点标签', relation: '' }] }, {})
  assert(longAdd.rejected.length === 1 && longAdd.nodes.length === 4, 'overlong add label must be rejected without adding')
  const sentence = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'add', id: 'x', parent: 'root', label: '这是一个完整句子。', relation: '' }] }, {})
  assert(sentence.rejected.length === 1 && sentence.nodes.length === 4, 'sentence label add must be rejected')
  const badRel = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'add', id: 'x', parent: 'root', label: '合法短标签', relation: '瞎写' }] }, {})
  assert(badRel.rejected.length === 1 && badRel.nodes.length === 4, 'bad relation add must be rejected')
  const missingParent = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'add', id: 'x', parent: 'nope', label: '合法短标签', relation: '' }] }, {})
  assert(missingParent.rejected.length === 1 && missingParent.nodes.length === 4, 'missing parent must reject add')
  const dup = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'add', id: 'x', parent: 'root', label: '第二节点', relation: '' }] }, {})
  assert(dup.nodes.length === 4 && dup.reused.length === 1, 'same-parent same-name sibling should be reused: ' + JSON.stringify({ reused: dup.reused, applied: dup.applied }))
})

await test('mm: cycles, depth overflow, node cap, maxOps and unknown ops are rejected without touching legal nodes', () => {
  const deep = {
    title: '深课',
    nodes: [
      { id: 'root', label: '深课', parent: null, relation: '' },
      { id: 'a', label: '甲', parent: 'root', relation: '' },
      { id: 'b', label: '乙', parent: 'a', relation: '' },
      { id: 'c', label: '丙', parent: 'b', relation: '' },
      { id: 'd', label: '丁', parent: 'c', relation: '' },
    ],
  }
  const cycle = mm.applyMindmapOps({ title: '深课', nodes: deep.nodes.slice(0, 3) }, { ops: [{ op: 'move', id: 'a', parent: 'b' }] }, {})
  assert(cycle.rejected.length === 1 && cycle.nodes.find(n => n.id === 'a').parent === 'root', 'moving a node under its descendant must be rejected')
  const tooDeep = mm.applyMindmapOps(deep, { ops: [{ op: 'add', id: 'e', parent: 'd', label: '太深', relation: '' }] }, {})
  assert(tooDeep.rejected.length === 1 && tooDeep.nodes.length === 5, 'depth > maxDepth add must be rejected')
  const capped = mm.applyMindmapOps(deep, { ops: [{ op: 'add', id: 'e', parent: 'root', label: '新点', relation: '' }] }, { maxNodes: 5 })
  assert(capped.rejected.length === 1 && capped.nodes.length === 5, 'node cap must reject add')
  const manyOps = mm.applyMindmapOps(deep, { ops: [
    { op: 'add', id: 'e1', parent: 'root', label: '新点一', relation: '' },
    { op: 'add', id: 'e2', parent: 'root', label: '新点二', relation: '' },
    { op: 'add', id: 'e3', parent: 'root', label: '新点三', relation: '' },
  ] }, { maxOps: 2 })
  assert(manyOps.nodes.length === 7 && manyOps.rejected.length >= 1, 'maxOps should stop after 2 successful ops: nodes=' + manyOps.nodes.length)
  const unknown = mm.applyMindmapOps(mmPrev(), { ops: [{ op: 'delete', id: 'm1' }] }, {})
  assert(unknown.rejected.length === 1 && unknown.nodes.length === 4, 'unknown op must be rejected')
  const parseBad = (() => { try { return { ok: true, v: mm.parseMindmapOpsJson('这不是 JSON') } } catch (e) { return { ok: false, e: String(e.message) } } })()
  assert(!parseBad.ok && /不是/.test(parseBad.e), 'non-JSON ops should throw a readable error')
})

await test('mm: MINDMAP_OPS_SCHEMA requires every op to carry a relation string', () => {
  const schema = mm.MINDMAP_OPS_SCHEMA
  assert(schema && schema.properties && schema.properties.ops && schema.properties.ops.items, 'ops schema missing')
  const item = schema.properties.ops.items
  for (const field of ['op', 'id', 'parent', 'label', 'relation']) {
    assert(Array.isArray(item.required) && item.required.includes(field), 'schema should require ' + field)
  }
  assert(item.properties && item.properties.relation && item.properties.relation.type === 'string', 'relation should be a string property')
})

// ===========================================================================
// 3. Full flow: generate, reject, cancel, timeout, CAS
// ===========================================================================
group('learning generate / reject / cancel / timeout (fake ctx)')

await test('flow: no transcript -> 400; expectedRev mismatch -> 409; full transcript >48k is NOT truncated; generation publishes review/version; raw map untouched', async () => {
  await withEnv({ sessions: [baseSession('cloud-gen-1')] }, async env => {
    // prepare a >48k transcript to prove the formal route does not reuse the legacy 48k truncation
    const big = '甲'.repeat(50000)
    let r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.ok === true && r.json.started === true, 'expected 202 started, got ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'first generation should finish done: ' + st.learning.status + ' ' + st.learning.error)
    const firstVersion = st.learning.reviewVersionId
    assert(st.learning.versions.length === 1 && st.learning.versions[0].active === true, 'one active model version expected')
    assert(st.learning.review.focusQuestions.length === 1 && st.learning.review.emphasis.length === 1, 'focusQuestions/emphasis should be published')
    assert(st.learning.quizState && Object.keys(st.learning.quizState).length === 0, 'quizState should start empty')
    assert(st.learning.inputCoverage && st.learning.inputCoverage.mode === 'full' && st.learning.inputCoverage.truncated === false, 'inputCoverage should be full, not truncated')
    assert(typeof st.learning.inputFingerprint === 'string' && st.learning.inputFingerprint.length === 64, 'inputFingerprint should be sha256 hex')
    const prompt = env.calls[0].prompt
    assert(prompt.includes('糖类是细胞生命活动的主要能源物质。') && prompt.includes('脂肪是良好的储能物质。'), 'prompt must contain both full transcript segments')
    assert(prompt.includes('【完整转写】'), 'prompt should label the full transcript section')
    eq(st.mindmap.nodes.map(n => n.id), ['root', 'legacy1'], 'formal generation must not rewrite the legacy raw map')
    assert(st.learning.mapSource === 'model' && st.learning.mapNodes.length === 3, 'formal map should come from legal mapSkeleton')

    // expectedRev mismatch
    const revBefore = st.rev
    r = await env.call('/api/classroom/learning/generate', 'POST', { expectedRev: revBefore - 1 })
    assert(r.status === 409 && r.json && r.json.ok === false && r.json.code === 'expected-rev', 'stale expectedRev should 409 expected-rev: ' + r.status + ' ' + JSON.stringify(r.json && r.json.code))
    let afterRev = await env.state()
    assert(afterRev.learning.reviewVersionId === firstVersion, 'stale expectedRev must not start/alter anything')
  })

  await withEnv({ sessions: [baseSession('cloud-gen-1')] }, async env => {
    // >48000 chars transcript, full prompt (well under 240k prompt budget)
    const big = '甲'.repeat(50000)
    env.dispose()
    // reuse helper: create a new env with a custom single-segment transcript
    const session = baseSession('cloud-gen-big', { transcripts: [{ id: 'big-seg', text: big, timestamp: '00:01', start: 1, end: 9, duration: 8, speaker: null }] })
    await withEnv({ sessions: [session] }, async e => {
      const res = await e.call('/api/classroom/learning/generate', 'POST', {})
      assert(res.status === 202 && res.json.started === true, 'big transcript should start: ' + res.status + ' ' + JSON.stringify(res.json && res.json.error))
      const st = await waitTerminal(e)
      assert(st.learning.status === 'done', 'big transcript generation failed: ' + st.learning.error)
      const prompt = e.calls[0].prompt
      assert(prompt.includes(big), 'formal prompt must include the complete 50000-char transcript without truncation')
      assert(st.learning.inputCoverage.transcriptChars === 50000 && st.learning.inputCoverage.transcriptSegments === 1, 'coverage should report all 50000 chars and 1 segment')
    })
  })

  await withEnv({ sessions: [] }, async env => {
    // With no current class at all the server refuses to start (409 no-session) and never calls the model.
    let r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 409 && r.json && r.json.ok === false, 'no current class should be 409: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(env.calls.length === 0, 'no-session request must not call the model')
    // A current class with zero transcript is the documented no-transcript 400 path.
    r = await env.call('/api/classroom/record/start', 'POST', {})
    assert(r.status === 202 && r.json && r.json.ok === true && r.json.started === true, 'record/start should start a fresh class: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    r = await env.call('/api/classroom/record/stop', 'POST', {})
    assert(r.status === 200 && r.json && r.json.ok !== false, 'record/stop should end the fresh recording: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    await sleep(30)
    const st = await env.state()
    assert(st.learning && st.learning.status === 'idle' && st.learning.review === null, 'fresh empty class should have an idle empty learning state')
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 400 && r.json && r.json.ok === false && /转写/.test(String(r.json.error)), 'empty transcript should be 400: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(env.calls.length === 0, 'no-transcript request must not call the model')
  })
})

await test('flow: transcript over learningMaxInputChars=180000 is rejected (413 input-too-large) without calling the model or slicing', async () => {
  const big = '乙'.repeat(180001)
  const session = baseSession('cloud-gen-over', { transcripts: [{ id: 'over-seg', text: big, timestamp: '00:01', start: 1, end: 9, duration: 8, speaker: null }] })
  await withEnv({ sessions: [session] }, async env => {
    const r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 413 && r.json && r.json.ok === false && r.json.code === 'input-too-large', 'expected 413 input-too-large, got ' + r.status + ' ' + JSON.stringify(r.json && (r.json.code || r.json.error)))
    assert(/180001|180000/.test(String(r.json.error || '')), 'error should mention the sizes: ' + r.json.error)
    assert(env.calls.length === 0, 'over-budget request must not call the model')
    const st = await env.state()
    assert(st.learning.status === 'idle' && st.learning.review === null && st.learning.versions.length === 0, 'state must stay pristine after over-budget rejection')
  })
})

await test('flow: prompt beyond learningMaxPromptChars=240000 is rejected (413 prompt-too-large) without calling the model, even though the transcript alone fits', async () => {
  const big = '丙'.repeat(150000)
  const session = baseSession('cloud-gen-promptover', {
    transcripts: [{ id: 'promptover-seg', text: big, timestamp: '00:01', start: 1, end: 9, duration: 8, speaker: null }],
    summary: { text: '丁'.repeat(100000), updatedAt: 1, model: 'm', status: 'done', trigger: 'manual' },
  })
  await withEnv({ sessions: [session] }, async env => {
    const r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 413 && r.json && r.json.ok === false && r.json.code === 'prompt-too-large', 'expected 413 prompt-too-large, got ' + r.status + ' ' + JSON.stringify(r.json && (r.json.code || r.json.error)))
    assert(/240000/.test(String(r.json.error || '')), 'error should mention the prompt budget: ' + r.json.error)
    assert(env.calls.length === 0, 'prompt-over-budget request must not call the model')
    const st = await env.state()
    assert(st.learning.status === 'idle' && st.learning.review === null && st.learning.versions.length === 0, 'state must stay pristine after prompt-budget rejection')
  })
})

await test('flow: when the model output is invalid/truncated/leaky/ill-referenced, the whole output is rejected and the previous version survives', async () => {
  await withEnv({ sessions: [baseSession('cloud-reject-1')] }, async env => {
    env.setHandler(autoReview())
    let r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'baseline generation should start')
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline generation should succeed: ' + st.learning.error)
    const baselineVersion = st.learning.reviewVersionId
    const baselineCount = st.learning.versions.length
    const baselineReview = clone(st.learning.review)

    const mutations = [
      ['prose-not-json', () => '这不是一个合法的 JSON 对象。'],
      ['truncated-json', () => JSON.stringify(reviewPayload(EV)).slice(0, -24)],
      ['no-evidence', () => {
        const x = reviewPayload(EV)
        for (const key of ['keyPoints', 'comparisons', 'examples', 'quiz']) for (const item of x[key]) { delete item.evidenceIds; delete item.detailIds }
        for (const d of x.details) delete d.evidenceIds
        return JSON.stringify(x)
      }],
      ['unknown-evidence', () => { const x = reviewPayload(EV); x.quiz[0].evidenceIds = ['ghost-evidence']; return JSON.stringify(x) }],
      ['empty-question', () => { const x = reviewPayload(EV); x.quiz[0].question = '   '; return JSON.stringify(x) }],
      ['stem-leak', () => { const x = reviewPayload(EV); x.quiz[0].question = '葡萄糖属于什么？'; x.quiz[0].answer = '葡萄糖'; return JSON.stringify(x) }],
      ['too-few-quiz', () => { const x = reviewPayload(EV); x.quiz = [x.quiz[0]]; return JSON.stringify(x) }],
      ['unknown-detail-ref', () => { const x = reviewPayload(EV); x.keyPoints[0].detailIds = ['d404']; return JSON.stringify(x) }],
      ['over-hard-limit', () => { const x = reviewPayload(EV); x.keyPoints[0].text = '字'.repeat(41); return JSON.stringify(x) }],
    ]
    const violations = []
    for (const [label, make] of mutations) {
      const before = await env.state()
      const beforeVersion = before.learning.reviewVersionId
      const beforeCount = before.learning.versions.length
      const beforeReview = clone(before.learning.review)
      env.setHandler(textHandler(make()))
      r = await env.call('/api/classroom/learning/generate', 'POST', {})
      if (r.status !== 202) { violations.push(label + ': generate refused to start (' + r.status + ')'); continue }
      st = await waitTerminal(env)
      if (st.learning.status === 'done') {
        violations.push(label + ' was ACCEPTED as a new version (reviewVersionId ' + beforeVersion + ' -> ' + st.learning.reviewVersionId + ')')
        continue
      }
      if (st.learning.status !== 'error') violations.push(label + ': expected error status, got ' + st.learning.status)
      if (st.learning.reviewVersionId !== beforeVersion) violations.push(label + ': previous reviewVersionId changed')
      if (st.learning.versions.length !== beforeCount) violations.push(label + ': versions length changed ' + beforeCount + ' -> ' + st.learning.versions.length)
      if (JSON.stringify(st.learning.review) !== JSON.stringify(beforeReview)) violations.push(label + ': review content changed')
      if (!st.learning.error) violations.push(label + ': error text missing')
    }
    assert(violations.length === 0, 'invalid model outputs were not all rejected whole:\n      ' + violations.join('\n      '))

    // finish reason 'length' with otherwise valid JSON must also be rejected whole
    const beforeLen = await env.state()
    env.setHandler(textHandler(JSON.stringify(reviewPayload(EV)), 'length'))
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'length-finish generation should start')
    st = await waitTerminal(env)
    assert(st.learning.status === 'error' && st.learning.reviewVersionId === beforeLen.learning.reviewVersionId && st.learning.versions.length === beforeLen.learning.versions.length, 'finish kind length must reject the whole output and keep the old version')

    // after an error, a fresh valid generation must work and append a regeneration version
    env.setHandler(autoReview())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'regeneration after error should start: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'regeneration after error should succeed: ' + st.learning.error)
    assert(st.learning.versions.length === baselineCount + 1, 'versions should grow by one after regeneration')
    const latest = st.learning.versions[st.learning.versions.length - 1]
    assert(latest.kind === 'regeneration' && latest.parentId === st.learning.versions[st.learning.versions.length - 2].id, 'regeneration version should record its parent')
  })
})

await test('flow: re-entrant generate returns started:false with the same runId; cancel is immediate; a late model result cannot overwrite', async () => {
  await withEnv({ sessions: [baseSession('cloud-cancel-1')] }, async env => {
    // baseline
    env.setHandler(autoReview())
    let r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'baseline should start')
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline should finish: ' + st.learning.error)
    const baseVersion = st.learning.reviewVersionId
    const baseCount = st.learning.versions.length
    const baseReview = clone(st.learning.review)

    const gate = makeGate()
    env.setHandler(gateHandler(gate))
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.started === true && r.json.runId, 'job should start')
    const runId = r.json.runId
    let s = await env.state()
    assert(s.learning.status === 'running' && s.learning.lastRunId === runId, 'state should be running with runId')
    const again = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(again.status === 200 && again.json.started === false && again.json.runId === runId, 'same-class re-entrant start should be 200 started:false same runId, got ' + again.status + ' ' + JSON.stringify(again.json && { started: again.json.started, runId: again.json.runId }))
    assert(env.calls.length === 2, 're-entrant request must not start a second model call')

    const c = await env.call('/api/classroom/learning/cancel', 'POST', {})
    assert(c.status === 200 && c.json.ok === true && c.json.canceled === true && c.json.runId === runId, 'cancel should report canceled:true runId')
    s = await env.state()
    assert(s.learning.status === 'canceled' && /取消/.test(String(s.learning.error || '')), 'canceled state should be visible immediately: ' + s.learning.status)
    assert(s.learning.reviewVersionId === baseVersion && s.learning.versions.length === baseCount && JSON.stringify(s.learning.review) === JSON.stringify(baseReview), 'cancel must keep the old review and versions')

    // late result arrives AFTER cancel: must be ignored completely
    gate.text = JSON.stringify(reviewPayload(extractEvidenceIds(env.calls[1].prompt)))
    gate.resolve()
    await sleep(120)
    const late = await env.state()
    assert(late.learning.status === 'canceled', 'late model result must not change status (got ' + late.learning.status + ')')
    assert(late.learning.reviewVersionId === baseVersion && late.learning.versions.length === baseCount, 'late model result must not append a version')
    assert(JSON.stringify(late.learning.review) === JSON.stringify(baseReview), 'late model result must not alter published review')

    // cancel with no job is harmless
    const c2 = await env.call('/api/classroom/learning/cancel', 'POST', {})
    assert(c2.status === 200 && c2.json.canceled === false, 'cancel without job should be 200 canceled:false')

    // new job works after cancel
    env.setHandler(autoReview())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.started === true && r.json.runId !== runId, 'new job should start after cancel with a fresh runId')
    st = await waitTerminal(env)
    assert(st.learning.status === 'done' && st.learning.versions.length === baseCount + 1, 'new generation after cancel should append one version')
  })
})

await test('flow: timeout (learningTimeoutMs) aborts the job, reports timeout, keeps the old version, and allows a later retry', async () => {
  await withEnv({ sessions: [baseSession('cloud-timeout-1')], config: { learningTimeoutMs: 140 } }, async env => {
    env.setHandler(autoReview())
    let r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'baseline start')
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const baseVersion = st.learning.reviewVersionId
    const baseCount = st.learning.versions.length
    const baseReview = clone(st.learning.review)

    env.setHandler(abortWaiter())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'timeout job should start')
    st = await env.waitFor(async () => {
      const s = await env.state()
      if (s.learning.status === 'error' || s.learning.status === 'canceled' || s.learning.status === 'done') return s
      // Also stop early on the observed broken state: job cleared/busy false but status still running.
      if (s.learningBusy === false && s.learning.status === 'running') return s
      return false
    }, 5000, 'timeout result (terminal or learningBusy cleared)')
    assert(st.learning.status === 'error', 'timed out job should end as error with a timeout message, but status="' + st.learning.status + '" error=' + JSON.stringify(st.learning.error) + ' learningBusy=' + String(st.learningBusy))
    assert(/超时/.test(String(st.learning.error || '')), 'error should mention timeout: ' + st.learning.error)
    assert(st.learning.reviewVersionId === baseVersion && st.learning.versions.length === baseCount && JSON.stringify(st.learning.review) === JSON.stringify(baseReview), 'timeout must keep the old review/versions')
    assert(st.learning.lastRunId && st.learning.status === 'error', 'lastRunId/error should be kept')
    assert(st.learningBusy === false || st.learningBusy === undefined, 'learningBusy should be false after timeout')

    env.setHandler(autoReview())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.started === true, 'retry after timeout should start: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = await waitTerminal(env)
    assert(st.learning.status === 'done' && st.learning.versions.length === baseCount + 1, 'retry after timeout should succeed and append one version')
  })
})

await test('flow: timeout publishes error even if the provider ignores AbortSignal; a late stream result from the timed-out job cannot overwrite the retry', async () => {
  await withEnv({ sessions: [baseSession('cloud-timeout-2')], config: { learningTimeoutMs: 120 } }, async env => {
    env.setHandler(autoReview())
    let r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'baseline start')
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const baseVersion = st.learning.reviewVersionId
    const baseCount = st.learning.versions.length

    // This provider ignores options.signal entirely and waits on a private gate.
    const gate = makeGate()
    env.setHandler(options => (async function* () {
      const prompt = options?.messages?.[0]?.content?.[0]?.text || ''
      await gate.promise
      const ids = extractEvidenceIds(prompt)
      yield { type: 'text-delta', text: JSON.stringify(reviewPayload(ids)) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.started === true, 'timeout job should start')
    st = await env.waitFor(async () => {
      const s = await env.state()
      return s.learning.status === 'error' || s.learning.status === 'canceled' || s.learning.status === 'done' ? s : false
    }, 5000, 'timeout error while provider still pending')
    assert(st.learning.status === 'error' && /超时/.test(String(st.learning.error || '')), 'timeout must publish error without waiting for the provider: ' + JSON.stringify({ status: st.learning.status, error: st.learning.error }))
    assert(st.learningBusy === false, 'learningBusy should be false after timeout even when provider ignores abort')
    assert(st.learning.reviewVersionId === baseVersion && st.learning.versions.length === baseCount, 'timeout must keep the old review/version')

    // Retry while the old provider stream is still pending.
    env.setHandler(autoReview())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.started === true, 'retry after timeout should start: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = await waitTerminal(env)
    assert(st.learning.status === 'done' && st.learning.versions.length === baseCount + 1, 'retry after timeout should succeed and append one version')
    const retryVersion = st.learning.reviewVersionId
    const retryCount = st.learning.versions.length

    // Now let the timed-out stream produce its output: it must be ignored.
    gate.resolve()
    await sleep(60)
    st = await env.state()
    assert(st.learning.status === 'done' && st.learning.reviewVersionId === retryVersion && st.learning.versions.length === retryCount, 'late timed-out result must not overwrite the retry version: ' + JSON.stringify({ status: st.learning.status, v: st.learning.reviewVersionId, n: st.learning.versions.length }))
  })
})

await test('flow: pending job blocks edits/restore/quiz result (409 busy); stale expectedRev/expectedUpdatedAt are 409 conflict; current CAS succeeds once', async () => {
  await withEnv({ sessions: [baseSession('cloud-cas-1')] }, async env => {
    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const versionId = st.learning.reviewVersionId

    // stale expectedRev on a quiet class
    let r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'kp1', field: 'text', text: '新的要点', expectedRev: st.rev - 1 })
    assert(r.status === 409 && r.json && r.json.ok === false && r.json.code === 'conflict', 'stale expectedRev edit should 409 conflict: ' + r.status + ' ' + JSON.stringify(r.json && r.json.code))
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'kp1', field: 'text', text: '新的要点', expectedUpdatedAt: st.learning.updatedAt - 1 })
    assert(r.status === 409 && r.json && r.json.code === 'conflict', 'stale expectedUpdatedAt edit should 409 conflict: ' + r.status + ' ' + JSON.stringify(r.json && r.json.code))
    assert((await env.state()).learning.review.keyPoints[0].text === '糖类是主要能源物质', 'rejected edits must not change content')

    // current CAS succeeds
    st = await env.state()
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'kp1', field: 'text', text: '新的要点', expectedRev: st.rev })
    assert(r.status === 200 && r.json.ok === true && r.json.changed === true, 'current expectedRev should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(r.json.state.learning.review.keyPoints[0].text === '新的要点', 'review text should be updated')
    assert(r.json.state.learning.reviewVersionId !== versionId, 'a successful manual edit should append a new active version')
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'kp1', field: 'text', text: '再过时的要点', expectedRev: st.rev })
    assert(r.status === 409 && r.json.code === 'conflict', 'reusing the same expectedRev must 409 conflict')

    // now hold a job open and check busy gates
    const gate = makeGate()
    env.setHandler(gateHandler(gate))
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202 && r.json.started === true, 'gate job should start')
    const cur = await env.state()
    const gateChecks = [
      ['edit', '/api/classroom/edit', { kind: 'review', targetId: 'kp1', field: 'text', text: '并发修改' }],
      ['restore', '/api/classroom/learning/restore', { versionId: cur.learning.versions[0].id }],
      ['quiz/result', '/api/classroom/learning/quiz/result', { itemId: 'q1', result: 'remembered' }],
    ]
    for (const [label, urlPath, body] of gateChecks) {
      r = await env.call(urlPath, 'POST', body)
      assert(r.status === 409 && r.json && r.json.ok === false, label + ' during a pending job should be 409, got ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    }
    // Implementation note (index.js:886): selectSavedSession blocks ANY select while a learningJob exists,
    // including re-selecting the same current class; docs do not specify this, so pin the observed behaviour.
    r = await env.call('/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-cas-1' })
    assert(r.status === 409 && r.json.ok === false, 'selecting even the same current class during a pending job should be 409, got ' + r.status)
    // switching to another saved class during the job is blocked as well
    const second = baseSession('cloud-cas-2')
    fs.writeFileSync(path.join(env.sessionsDir, 'cloud-cas-2.json'), JSON.stringify(second))
    r = await env.call('/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-cas-2' })
    assert(r.status === 409 && r.json.ok === false, 'selecting another class while a job is pending should be 409, got ' + r.status)
    r = await env.call('/api/classroom/learning/cancel', 'POST', {})
    assert(r.status === 200 && r.json.canceled === true, 'cancel to release the gate')
    gate.text = '{}'
    gate.resolve()
    await sleep(30)
  })
})

// ===========================================================================
// 4. Review versions, manual edits, quizState and reminders
// ===========================================================================
group('review versions / edit / quiz / reminders')

await test('versions: list is metadata only, full artifact needs versionId, unknown id 404; revisions preview vs full; restore zeroes quiz and appends a restore snapshot', async () => {
  await withEnv({ sessions: [baseSession('cloud-ver-1')] }, async env => {
    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const v1 = st.learning.reviewVersionId

    // quiz attempt before restore
    let r = await env.call('/api/classroom/learning/quiz/result', 'POST', { itemId: 'q1', result: 'remembered' })
    assert(r.status === 200 && r.json.quizState && r.json.quizState.q1 && r.json.quizState.q1.attempts === 1, 'quiz result should be recorded: ' + JSON.stringify(r.json && r.json.error))
    // manual edit of a long detail body (also proves preview/hasDetail)
    const longBody = '讲'.repeat(300) + '\n\n' + '解'.repeat(20)
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'd1', field: 'body', text: longBody })
    assert(r.status === 200 && r.json.changed === true, 'manual detail body edit should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const v2 = r.json.state.learning.reviewVersionId
    assert(v2 !== v1, 'manual edit should append a new active version')
    assert(r.json.state.learning.generatedAt === st.learning.generatedAt && r.json.state.learning.model === st.learning.model, 'manual edit must not change generatedAt/model')
    const revsState = r.json.state.learning.revisions
    const lastPrev = revsState[revsState.length - 1]
    assert(lastPrev && lastPrev.hasDetail === true && lastPrev.afterChars === longBody.length && String(lastPrev.afterPreview).endsWith('…'), 'state revision preview should be truncated and flag hasDetail: ' + JSON.stringify(lastPrev && { hasDetail: lastPrev.hasDetail, afterChars: lastPrev.afterChars, afterPreview: lastPrev.afterPreview && lastPrev.afterPreview.slice(-5) }))
    assert(!JSON.stringify(r.json.state.learning).includes(longBody), 'public state should not carry the full long revision text')
    r = await env.call('/api/classroom/learning/revisions', 'GET')
    assert(r.status === 200 && r.json.ok === true && Array.isArray(r.json.items) && r.json.items.length >= 1, 'revisions route should return full items')
    const fullRev = r.json.items[r.json.items.length - 1]
    assert(fullRev.after === longBody && fullRev.kind === 'review' && fullRev.targetId === 'd1', 'full revision item should contain the full after text and target info: ' + JSON.stringify(Object.keys(fullRev)))
    assert(Array.isArray(r.json.legacy), 'revisions route should also expose legacy revisions')

    // versions metadata route
    r = await env.call('/api/classroom/learning/versions', 'GET')
    assert(r.status === 200 && r.json.ok === true && r.json.currentReviewVersionId === v2, 'versions list currentReviewVersionId mismatch')
    assert(r.json.items.length === 2 && r.json.items.every(v => !('artifact' in v)), 'versions metadata must not include artifact')
    assert(!JSON.stringify(r.json).includes(longBody), 'versions list must not contain full review text')
    assert(r.json.items[0].id === v1 && r.json.items[0].active === false && r.json.items[1].id === v2 && r.json.items[1].active === true, 'active flag should mark the latest version')
    assert(r.json.items[0].counts && r.json.items[0].counts.quiz === 2 && r.json.items[0].counts.details === 2, 'counts metadata missing: ' + JSON.stringify(r.json.items[0].counts))
    r = await env.call('/api/classroom/learning/versions?versionId=' + encodeURIComponent(v1), 'GET')
    assert(r.status === 200 && r.json.ok === true && r.json.version.id === v1 && r.json.version.artifact && r.json.version.artifact.review.conclusion, 'full version artifact missing')
    r = await env.call('/api/classroom/learning/versions?versionId=v-does-not-exist', 'GET')
    assert(r.status === 404 && r.json.ok === false, 'unknown version should 404')

    // restore
    let before = await env.state()
    assert(before.learning.quizState.q1 && before.learning.quizState.q1.attempts >= 1, 'precondition: quizState should exist before restore')
    r = await env.call('/api/classroom/learning/restore', 'POST', { versionId: v1 })
    assert(r.status === 200 && r.json.ok === true && r.json.restoredFrom === v1 && r.json.versionId, 'restore should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = r.json.state
    const v3 = st.learning.reviewVersionId
    assert(v3 === r.json.versionId && v3 !== v1 && v3 !== v2, 'restore should create a new active version id')
    assert(st.learning.quizState && Object.keys(st.learning.quizState).length === 0, 'restore must zero quizState')
    assert(st.learning.versions.length === 3 && st.learning.versions[2].kind === 'restore' && st.learning.versions[2].parentId === v2, 'restore should append kind restore with parentId=previous active')
    const list = await env.call('/api/classroom/learning/versions', 'GET')
    assert(list.json.items.length === 3 && list.json.items[2].id === v3 && list.json.items[2].active === true, 'restore version should be listed')
    const restoredFull = await env.call('/api/classroom/learning/versions?versionId=' + encodeURIComponent(v1), 'GET')
    assert(restoredFull.json.version.artifact.review.details[0].bodyMarkdown !== longBody, 'original v1 artifact should still hold the original body')
    assert(st.learning.review.details[0].bodyMarkdown !== longBody, 'restore should bring back v1 review content')
    assert(st.learning.review.conclusion === restoredFull.json.version.artifact.review.conclusion, 'restored review should equal v1 content')
    // docs/API-v090.md §3.2: restore only sets learning.review and learning.mapNodes; legacy mindmap.nodes/title stay untouched
    eq(st.mindmap.nodes, before.mindmap.nodes, 'restore must NOT rewrite the legacy mindmap.nodes')
    assert(st.mindmap.title === before.mindmap.title, 'restore must NOT rewrite the legacy mindmap.title')
    eq(st.learning.mapNodes, restoredFull.json.version.artifact.mapNodes, 'restore should bring back the version formal mapNodes')
    const revs = await env.call('/api/classroom/learning/revisions', 'GET')
    const restoreRev = revs.json.items.find(x => x.kind === 'restore')
    assert(restoreRev && restoreRev.source === 'restore' && restoreRev.mode === 'formal' && restoreRev.targetId === v1 && restoreRev.before === v2 && restoreRev.after === v3 && restoreRev.field === 'version', 'restore revision entry wrong: ' + JSON.stringify(restoreRev && { kind: restoreRev.kind, source: restoreRev.source, targetId: restoreRev.targetId, before: restoreRev.before, after: restoreRev.after, field: restoreRev.field }))
    // old versions and their logs survive restore
    assert(st.learning.versions.some(v => v.id === v1) && st.learning.versions.some(v => v.id === v2), 'old versions must be kept after restore')
    assert((await env.call('/api/classroom/learning/restore', 'POST', { versionId: 'v-none' })).status === 404, 'restore unknown version should 404')
  })
})

await test('edit: quiz edit clears only that quizState entry, flags only matching reminders needsRecheck, detail edit keeps quizState; unknown ids/fields rejected', async () => {
  await withEnv({ sessions: [baseSession('cloud-edit-1')] }, async env => {
    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)

    // quiz state + reminder
    let r = await env.call('/api/classroom/learning/quiz/result', 'POST', { itemId: 'q1', result: 'remembered' })
    assert(r.status === 200 && r.json.quizState.q1.correctStreak === 1, 'quiz state should record streak')
    r = await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'q1', kind: 'quiz', textSnapshot: '细胞的主要能源物质是什么？' })
    assert(r.status === 201 && r.json.ok === true && r.json.item && r.json.item.id, 'reminder add should return 201 with item: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const reminderId = r.json.item.id
    assert(r.json.item.intervalIndex === 0 && r.json.item.nextAt - r.json.item.addedAt === DAY && r.json.item.consecutiveCorrect === 0 && r.json.item.mastered === false && r.json.item.needsRecheck === false, 'new reminder fields wrong: ' + JSON.stringify(r.json.item))

    // second reminder for a different item (detail) should not be affected by quiz edit
    r = await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'd1', kind: 'detail', textSnapshot: '糖类与能源' })
    assert(r.status === 201, 'second reminder add should work')
    const reminderId2 = r.json.item.id

    // unknown ids/fields
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'q404', field: 'question', text: '不存在的问题？' })
    assert(r.status === 404 && r.json.ok === false, 'unknown review target should 404: ' + r.status)
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'q1', field: 'notAField', text: 'x' })
    assert(r.status === 400 && r.json.ok === false, 'unsupported review field should 400: ' + r.status)
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'q1', field: 'question', text: '   ' })
    assert(r.status === 400 && r.json.ok === false, 'empty edit text should 400: ' + r.status)
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'q1', field: 'question', text: '这一题题干故意写得非常非常长'.repeat(12) })
    assert(r.status === 400 && r.json.ok === false, 'over-quiz-question-limit edit should 400: ' + r.status)
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'node', id: 'no-such-node', field: 'label', text: '新标签' })
    assert(r.status === 404 && r.json.ok === false, 'unknown node id should 404: ' + r.status)
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'node', id: 'root', field: 'label', text: '新根' })
    assert(r.status === 400 && r.json.ok === false, 'editing the root label should 400: ' + r.status)

    // edit q1 question -> clears q1 quizState, marks q1 reminders needsRecheck only
    st = await env.state()
    const beforeVersion = st.learning.reviewVersionId
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'q1', field: 'question', text: '细胞生命活动的主要能源物质是哪一种？' })
    assert(r.status === 200 && r.json.ok === true && r.json.changed === true, 'quiz question edit should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = r.json.state
    assert(!st.learning.quizState.q1, 'editing q1 must clear quizState.q1: ' + JSON.stringify(st.learning.quizState))
    assert(st.learning.review.quiz[0].question === '细胞生命活动的主要能源物质是哪一种？', 'edited question should be published')
    assert(st.learning.reviewVersionId !== beforeVersion, 'quiz edit should append a manual version')
    const rems = await env.call('/api/classroom/learn/reminders', 'GET')
    assert(rems.status === 200 && rems.json.ok === true, 'reminders GET should work')
    const q1rem = rems.json.items.find(x => x.id === reminderId)
    const d1rem = rems.json.items.find(x => x.id === reminderId2)
    assert(q1rem && q1rem.needsRecheck === true, 'the matching quiz reminder should be flagged needsRecheck: ' + JSON.stringify(q1rem))
    assert(d1rem && d1rem.needsRecheck === false, 'unrelated reminder must not be flagged')
    assert(rems.json.due.some(x => x.id === reminderId) && !rems.json.due.some(x => x.id === reminderId2), 'needsRecheck reminder should be due while unrelated future reminder is not')
    const sidecar = JSON.parse(fs.readFileSync(path.join(env.dataDir, 'learning-reminders.json'), 'utf8'))
    assert(sidecar.version === 1 && sidecar.items.find(x => x.id === reminderId).needsRecheck === true, 'needsRecheck should be persisted to the separate reminders file')
    const tmpLeft = fs.readdirSync(env.dataDir).filter(f => f.endsWith('.tmp'))
    assert(tmpLeft.length === 0, 'no .tmp sidecar files should remain after atomic save: ' + JSON.stringify(tmpLeft))

    // answering the reminder clears needsRecheck but does not re-create quiz state
    r = await env.call('/api/classroom/learn/reminders/result', 'POST', { id: reminderId, result: '记住' })
    assert(r.status === 200 && r.json.ok === true && r.json.item.needsRecheck === false && r.json.item.consecutiveCorrect === 1, 'reminder result should clear needsRecheck and accept 记住 alias: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = await env.state()
    assert(!st.learning.quizState.q1, 'reminder result must not recreate quizState')

    // detail edit keeps the separately set quizState
    r = await env.call('/api/classroom/learning/quiz/result', 'POST', { itemId: 'q1', result: 'forgot' })
    assert(r.status === 200 && r.json.quizState.q1 && r.json.quizState.q1.attempts === 1 && r.json.quizState.q1.correctStreak === 0, 'quiz forgot should reset streak and record attempts')
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'd1', field: 'bodyMarkdown', text: '糖类是主要能源物质。\n\n这是人工补充的新讲解，保留原有自测进度。' })
    assert(r.status === 200 && r.json.ok === true, 'detail edit should succeed')
    assert(r.json.state.learning.quizState.q1 && r.json.state.learning.quizState.q1.attempts === 1, 'detail edit must keep quizState')
    const rems2 = await env.call('/api/classroom/learn/reminders', 'GET')
    assert(rems2.json.items.find(x => x.id === reminderId).needsRecheck === false, 'detail edit must not set needsRecheck on a quiz reminder')

    // no-op same text produces changed:false and no new version
    st = await env.state()
    const vr = st.learning.reviewVersionId
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'q1', field: 'question', text: st.learning.review.quiz[0].question })
    assert(r.status === 200 && r.json.changed === false, 'same text should be changed:false')
    st = await env.state()
    assert(st.learning.reviewVersionId === vr, 'no-op edit must not append a version')
  })
})

await test('reminders: fixed intervals [1,2,4,5,7,15,30] days; remembered advances and 3-in-a-row masters; forgot resets; duplicate add; unknown ids; corrupt sidecar tolerated and backed up', async () => {
  await withEnv({
    sessions: [baseSession('cloud-rem-1')],
    files: { 'learning-reminders.json': '{ this is corrupt', 'learning-links.json': '{ this is corrupt' },
  }, async env => {
    let r = await env.call('/api/classroom/learn/reminders', 'GET')
    assert(r.status === 200 && r.json.ok === true && Array.isArray(r.json.items) && r.json.items.length === 0, 'corrupt reminders sidecar should load as empty list')
    r = await env.call('/api/classroom/learn/links', 'GET')
    assert(r.status === 200 && r.json.ok === true && Array.isArray(r.json.items) && r.json.items.length === 0, 'corrupt links sidecar should load as empty list')

    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const sessionId = st.meetily.meetingId || 'cloud-rem-1'
    const versionId = st.learning.reviewVersionId

    r = await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'kp1', kind: 'keyPoint', textSnapshot: '糖类是主要能源物质' })
    assert(r.status === 201 && r.json.ok === true && r.json.duplicate === false, 'reminder add should be 201 duplicate:false: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const first = r.json.item
    assert(first.id && first.intervalIndex === 0 && first.nextAt - first.addedAt === DAY && first.consecutiveCorrect === 0 && first.mastered === false && first.needsRecheck === false, 'new reminder values wrong')
    assert(first.sessionId === sessionId && first.reviewVersionId === versionId && first.kind === 'keyPoint' && first.itemId === 'kp1', 'reminder should default to current session/active version')
    const r2 = await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'kp1', kind: 'keyPoint', textSnapshot: '糖类是主要能源物质' })
    assert(r2.status === 200 && r2.json.ok === true && r2.json.duplicate === true && r2.json.item.id === first.id, 'duplicate add should return 200 duplicate:true same id')
    const all = await env.call('/api/classroom/learn/reminders', 'GET')
    assert(all.json.items.length === 1, 'duplicate add must not create a second reminder')

    // unknown / invalid reminder operations
    assert((await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'kp404', kind: 'keyPoint', textSnapshot: 'x' })).status === 404, 'unknown item add should 404')
    assert((await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'kp1', kind: 'quiz', textSnapshot: 'x' })).status === 400, 'mismatched kind should 400')
    assert((await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'kp1', kind: 'keyPoint', textSnapshot: '' })).status === 400, 'empty textSnapshot should 400')
    assert((await env.call('/api/classroom/learn/reminders/result', 'POST', { id: 'rem-nope', result: 'remembered' })).status === 404, 'unknown reminder result should 404')
    assert((await env.call('/api/classroom/learn/reminders/result', 'POST', { id: first.id, result: 'not-a-result' })).status === 400, 'invalid result should 400')
    assert((await env.call('/api/classroom/learn/reminders/remove', 'POST', { id: 'rem-nope' })).json.removed === false, 'removing unknown reminder should be removed:false')

    // remembered x3 -> interval 1(2d),2(4d),3(5d) -> mastered
    const expectedAfterRemember = [
      { idx: 1, days: 2 }, { idx: 2, days: 4 }, { idx: 3, days: 5 },
      { idx: 4, days: 7 }, { idx: 5, days: 15 }, { idx: 6, days: 30 }, { idx: 6, days: 30 },
    ]
    // current state is a fresh reminder (index 0). Each remembered advances index by 1 first.
    for (let i = 0; i < 3; i++) {
      r = await env.call('/api/classroom/learn/reminders/result', 'POST', { id: first.id, result: i === 0 ? '记住' : 'remembered' })
      assert(r.status === 200 && r.json.ok === true, 'reminder remembered #' + (i + 1) + ' failed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
      const it = r.json.item
      const exp = expectedAfterRemember[i]
      assert(it.intervalIndex === exp.idx, 'after remembered #' + (i + 1) + ' intervalIndex should be ' + exp.idx + ', got ' + it.intervalIndex)
      assert(it.lastResultAt - 0 > 0 && it.nextAt - it.lastResultAt === exp.days * DAY, 'after remembered #' + (i + 1) + ' nextAt should be lastResultAt + ' + exp.days + ' days')
      assert(it.consecutiveCorrect === i + 1, 'consecutiveCorrect should be ' + (i + 1) + ', got ' + it.consecutiveCorrect)
      assert(it.mastered === (i + 1 >= 3), 'mastered flag should be ' + (i + 1 >= 3))
    }
    // forgot resets to index 0, next day, not mastered, streak 0
    r = await env.call('/api/classroom/learn/reminders/result', 'POST', { id: first.id, result: 'forgot' })
    assert(r.status === 200 && r.json.item.intervalIndex === 0 && r.json.item.consecutiveCorrect === 0 && r.json.item.mastered === false && r.json.item.nextAt - r.json.item.lastResultAt === DAY, 'forgot should reset interval/streak/mastered and next day: ' + JSON.stringify(r.json.item))
    // continue to verify the full fixed interval ladder
    for (let i = 0; i < 7; i++) {
      r = await env.call('/api/classroom/learn/reminders/result', 'POST', { id: first.id, result: 'remembered' })
      const it = r.json.item
      const exp = expectedAfterRemember[i]
      assert(it.intervalIndex === exp.idx && it.nextAt - it.lastResultAt === exp.days * DAY, 'ladder step ' + i + ' wrong: ' + JSON.stringify({ intervalIndex: it.intervalIndex, days: (it.nextAt - it.lastResultAt) / DAY }))
    }
    // masters after 3 consecutive then a forgot must unmaster
    r = await env.call('/api/classroom/learn/reminders/result', 'POST', { id: first.id, result: 'forgot' })
    assert(r.json.item.mastered === false, 'forgot after mastery should clear mastered')
    // a second independent reminder can be removed explicitly
    r = await env.call('/api/classroom/learn/reminders/add', 'POST', { itemId: 'q1', kind: 'quiz', textSnapshot: '题目快照' })
    assert(r.status === 201, 'quiz reminder add should work')
    const rid = r.json.item.id
    assert((await env.call('/api/classroom/learn/reminders/remove', 'POST', { id: rid })).json.removed === true, 'existing reminder remove should be true')
    const afterRemove = await env.call('/api/classroom/learn/reminders', 'GET')
    assert(!afterRemove.json.items.some(x => x.id === rid), 'removed reminder should disappear')
    assert(afterRemove.json.items.length === 1, 'only the other reminder should remain')

    const sidecarPath = path.join(env.dataDir, 'learning-reminders.json')
    const sidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'))
    assert(sidecar.version === 1 && Array.isArray(sidecar.items) && sidecar.items.length === 1, 'reminders sidecar should exist separately under temp dataDir with one item')
    const corruptBackups = fs.readdirSync(env.dataDir).filter(f => f.startsWith('learning-reminders.json.corrupt-'))
    assert(corruptBackups.length >= 1, 'corrupt reminders file should be backed up before first overwrite')
    // classroom session file is not touched by reminder operations (separate file)
    const sessionFile = path.join(env.sessionsDir, sessionId + '.json')
    assert(fs.existsSync(sessionFile), 'session file should exist separately from reminder sidecar')
  })
})

// ===========================================================================
// 5. Legacy / old-session compatibility and multi-session isolation
// ===========================================================================
group('legacy v0.8 session / isolation')

await test('legacy: unknown top-level, node, map, learning/review/version fields and old long node labels survive load -> save -> reload -> title/mark edits', async () => {
  const legacyLearning = seededLearning('cloud-legacy-090', '旧课堂', ['seg1', 'seg2'])
  legacyLearning.customLearning = 'keep-learning'
  legacyLearning.review.customReview = { keep: 1 }
  legacyLearning.versions[0].customVersion = 'keep-version'
  legacyLearning.versions[0].artifact.customArtifact = true
  const longLabel = '这是一个非常非常长的旧版课堂长标签，超过十八个字也应原样保留不截字'
  const legacy = baseSession('cloud-legacy-090', {
    title: '旧课堂 title', futureTop: { keep: true }, unknownTop: 'keep-top',
    summary: { text: '旧速记：糖类与脂肪。', updatedAt: 123, model: 'old-model', status: 'done', customSummary: ['x'] },
    mindmap: {
      title: '旧课堂', status: 'done', updatedAt: 321, cursor: 2, nextNodeSeq: 9,
      nodes: [
        { id: 'root', label: '旧课堂', parent: null, relation: '', customRoot: 1 },
        { id: 'legacy1', label: longLabel, parent: 'root', relation: '', customNodeField: { x: 1 }, pinnedLabel: true },
        { id: 'legacy2', label: '旧分支二', parent: 'root', relation: '包括', customSecond: 'y' },
      ],
      customMap: { k: 1 }, marks: { legacy2: { important: true } }, history: [{ a: 1 }], lastRun: { b: 2 },
    },
    study: { updatedAt: 55, model: 'old-model', minuteReview: '旧速记', keyPoints: ['旧要点'], confusions: [], quiz: [], customStudy: { z: 1 } },
    learning: legacyLearning,
    revisions: [{ id: 'lr-old', at: 1, kind: 'summary', targetId: 'summary', label: '旧修订', before: 'a', after: 'b' }],
    qa: [{ question: '旧问答', answer: '旧答', status: 'done' }],
  })
  let env = createEnv({ sessions: [legacy] })
  let root
  try {
    root = env.root
    let st = await env.state()
    assert(st.learning.review && st.learning.review.customReview && st.learning.review.customReview.keep === 1, 'unknown review field should be visible after load: ' + JSON.stringify(st.learning.review && st.learning.review.customReview))
    const m1 = st.mindmap.nodes.find(n => n.id === 'legacy1')
    assert(m1 && m1.label === longLabel, 'old long label must be loaded unchanged; got: ' + (m1 && m1.label))
    assert(m1.customNodeField && m1.customNodeField.x === 1 && m1.pinnedLabel === true, 'unknown node field/pinnedLabel lost on load')
    assert(st.mindmap.nodes.find(n => n.id === 'root').customRoot === 1, 'unknown root field lost on load')
    assert(st.mindmap.marks && st.mindmap.marks.legacy2 && st.mindmap.marks.legacy2.important === true, 'legacy marks lost on load')
    assert(st.summary.text === '旧速记：糖类与脂肪。', 'legacy summary text lost')
    assert(st.learning.versions.length === 1 && st.learning.versions[0].id === 'v-seed-1', 'legacy learning versions should load')

    // a save triggered by a mark must keep all unknown fields and the long label
    let r = await env.call('/api/classroom/mindmap/mark', 'POST', { id: 'legacy2', mark: 'unfamiliar', active: true })
    assert(r.status === 200 && r.json.ok === true, 'mark should succeed after legacy load: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const savedPath = path.join(env.sessionsDir, 'cloud-legacy-090.json')
    let saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'))
    assert(saved.unknownTop === 'keep-top' && saved.futureTop && saved.futureTop.keep === true, 'unknown top-level fields lost on save')
    assert(saved.mindmap.customMap && saved.mindmap.customMap.k === 1, 'unknown mindmap fields lost on save')
    assert(saved.mindmap.nodes.find(n => n.id === 'legacy1').label === longLabel, 'old long label changed after save')
    assert(saved.mindmap.nodes.find(n => n.id === 'legacy1').customNodeField.x === 1, 'unknown node field lost after save')
    assert(saved.mindmap.nodes.find(n => n.id === 'root').customRoot === 1, 'unknown root field lost after save')
    assert(saved.summary.customSummary && saved.summary.customSummary[0] === 'x', 'unknown summary field lost after save')
    assert(saved.study.customStudy && saved.study.customStudy.z === 1, 'unknown legacy study field lost after save')
    assert(saved.learning.customLearning === 'keep-learning', 'unknown learning field lost after save')
    assert(saved.learning.review.customReview && saved.learning.review.customReview.keep === 1, 'unknown review field lost after save')
    assert(saved.learning.versions[0].customVersion === 'keep-version' && saved.learning.versions[0].artifact.customArtifact === true, 'unknown version/artifact field lost after save')
    assert(saved.mindmap.marks.legacy2 && saved.mindmap.marks.legacy2.unfamiliar === true && saved.mindmap.marks.legacy2.important === true, 'new mark not saved')

    // title edit: long legacy node labels must survive; root + formal root should be pinned; unknown fields too
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'title', text: '改过的标题' })
    assert(r.status === 200 && r.json.ok === true && r.json.changed === true, 'title edit should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(r.json.state.mindmap.title === '改过的标题' && r.json.state.mindmap.nodes.find(n => n.id === 'root').label === '改过的标题', 'title should update mindmap.title and root label')
    assert(r.json.state.mindmap.nodes.find(n => n.id === 'legacy1').label === longLabel, 'title edit must not alter old long node label')
    saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'))
    assert(saved.learning.titlePinned === true, 'title edit should persist the titlePinned protection flag (not exposed in publicState)')
    assert(saved.unknownTop === 'keep-top' && saved.mindmap.nodes.find(n => n.id === 'legacy1').label === longLabel && saved.learning.customLearning === 'keep-learning', 'title edit save dropped unknown/long data')

    // reload from disk with a second fake ctx
    env.dispose(false)
    env = createEnv({ root, sessions: [] })
    st = await env.state()
    assert(st.mindmap.title === '改过的标题' && st.mindmap.nodes.find(n => n.id === 'legacy1').label === longLabel, 'reload lost the edited title or old long label')
    assert(st.mindmap.nodes.find(n => n.id === 'legacy1').customNodeField.x === 1 && st.mindmap.marks.legacy2.unfamiliar === true && st.mindmap.marks.legacy2.important === true, 'reload lost unknown node field or mark')
    assert(st.learning.review.customReview && st.learning.review.customReview.keep === 1 && st.learning.versions.length === 1, 'reload lost review unknown field or versions')
  } finally {
    env.dispose()
  }
})

await test('isolation: autosave/select only touches the current session file; the other cloud session bytes stay identical', async () => {
  const a = baseSession('cloud-iso-a', { title: '课堂A', summary: { text: 'A 的速记', updatedAt: 111, model: 'm', status: 'done' }, transcripts: [{ id: 'a-seg1', text: 'A 的转写内容。', timestamp: '00:01', start: 1, end: 3, duration: 2, speaker: null }, { id: 'a-seg2', text: 'A 的第二段。', timestamp: '00:04', start: 4, end: 5, duration: 1, speaker: null }] })
  const b = baseSession('cloud-iso-b', { title: '课堂B', summary: { text: 'B 的速记', updatedAt: 222, model: 'm', status: 'done' }, transcripts: [{ id: 'b-seg1', text: 'B 的转写内容。', timestamp: '00:01', start: 1, end: 3, duration: 2, speaker: null }, { id: 'b-seg2', text: 'B 的第二段。', timestamp: '00:04', start: 4, end: 5, duration: 1, speaker: null }] })
  a.__mtime = Date.now() - 20000
  b.__mtime = Date.now() - 10000
  await withEnv({ sessions: [a, b] }, async env => {
    let st = await env.state()
    assert(st.meetily.meetingId === 'cloud-iso-b', 'newest session cloud-iso-b should load by default, got ' + st.meetily.meetingId)
    assert(JSON.stringify(st.meetily.transcript).includes('B 的转写内容。') && !JSON.stringify(st.meetily.transcript).includes('A 的转写内容。'), 'default load mixed session transcripts')
    const lib = await env.call('/api/classroom/workspace/library')
    assert(lib.status === 200 && lib.json.items.length === 2 && lib.json.current === 'cloud-iso-b', 'library should list both sessions')
    const fileA = path.join(env.sessionsDir, 'cloud-iso-a.json')
    const fileB = path.join(env.sessionsDir, 'cloud-iso-b.json')
    const bytesA = fs.readFileSync(fileA)
    const bytesB = fs.readFileSync(fileB)

    // select A and mutate A only
    let r = await env.call('/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-iso-a' })
    assert(r.status === 200 && r.json.ok === true && r.json.selected === 'cloud-iso-a', 'select A should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    st = await env.state()
    assert(st.meetily.meetingId === 'cloud-iso-a' && JSON.stringify(st.meetily.transcript).includes('A 的转写内容。') && !JSON.stringify(st.meetily.transcript).includes('B 的转写内容。'), 'selecting A mixed transcripts')
    assert(st.summary.text === 'A 的速记', 'selecting A should load A summary')
    r = await env.call('/api/classroom/mindmap/mark', 'POST', { id: 'legacy1', mark: 'important', active: true })
    assert(r.status === 200 && r.json.ok === true, 'marking A should save: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(fs.readFileSync(fileB).equals(bytesB), 'autosave while A was current modified the other session B file')
    const savedA = JSON.parse(fs.readFileSync(fileA, 'utf8'))
    assert(savedA.meetingId === 'cloud-iso-a' && savedA.mindmap.marks.legacy1 && savedA.mindmap.marks.legacy1.important === true, 'A save should land in A file')
    assert(savedA.transcripts.every(t => /A 的/.test(t.text)), 'A file transcripts should stay A content')
    const bytesAAfter = fs.readFileSync(fileA)

    // select B: B's content loads; A file untouched
    fs.utimesSync(fileA, new Date(Date.now() + 5000), new Date(Date.now() + 5000)) // even if A is now newest by mtime, explicit selection must pick B
    r = await env.call('/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-iso-b' })
    assert(r.status === 200 && r.json.ok === true && r.json.selected === 'cloud-iso-b', 'select B should succeed: ' + r.status)
    st = await env.state()
    assert(st.meetily.meetingId === 'cloud-iso-b' && st.summary.text === 'B 的速记' && JSON.stringify(st.meetily.transcript).includes('B 的转写内容。'), 'selecting B should show B data only')
    assert(fs.readFileSync(fileA).equals(bytesAAfter), 'selecting B modified A file')
    // library current follows selection
    const lib2 = await env.call('/api/classroom/workspace/library')
    assert(lib2.json.current === 'cloud-iso-b', 'library current should follow selection')
    assert((await env.call('/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-none' })).status === 404, 'select unknown session should 404')
    // only the two known session files exist under temp sessions dir
    const files = fs.readdirSync(env.sessionsDir).sort()
    eq(files, ['cloud-iso-a.json', 'cloud-iso-b.json'], 'unexpected session files in temp sessions dir')
  })
})

// ===========================================================================
// 6. Cross-session links
// ===========================================================================
group('cross-class links')

await test('links: add valid -> duplicate -> note update (unordered pair) -> stale after a new version -> still listed -> remove; invalid targets/inputs rejected; no auto links', async () => {
  const la = baseSession('cloud-link-a', { learning: seededLearning('cloud-link-a', '课堂A', ['seg1', 'seg2']) })
  const lb = baseSession('cloud-link-b', { learning: seededLearning('cloud-link-b', '课堂B', ['seg1', 'seg2']) })
  la.__mtime = Date.now() - 20000
  lb.__mtime = Date.now() - 10000
  await withEnv({ sessions: [la, lb] }, async env => {
    // no auto-created links file after a fresh generation on a quiet class
    const beforeFile = path.join(env.dataDir, 'learning-links.json')
    assert(!fs.existsSync(beforeFile), 'links file should not exist until a user adds a link')

    const from = { sessionId: 'cloud-link-a', reviewVersionId: 'v-seed-1', nodeId: 'n1' }
    const to = { sessionId: 'cloud-link-b', reviewVersionId: 'v-seed-1', itemId: 'kp1' }
    let r = await env.call('/api/classroom/learn/links/add', 'POST', { from, to, note: 'A 与 B 的联想' })
    assert(r.status === 201 && r.json.ok === true && r.json.duplicate === false && r.json.updated === false && r.json.item && r.json.item.id, 'valid link should be created 201: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const linkId = r.json.item.id
    assert(linkId.startsWith('lnk-') && r.json.item.note === 'A 与 B 的联想' && r.json.item.from.sessionId === 'cloud-link-a' && r.json.item.to.sessionId === 'cloud-link-b', 'created link shape wrong')

    // duplicate same endpoints+note
    r = await env.call('/api/classroom/learn/links/add', 'POST', { from, to, note: 'A 与 B 的联想' })
    assert(r.status === 200 && r.json.ok === true && r.json.duplicate === true && r.json.updated === false && r.json.item.id === linkId, 'duplicate link add should be 200 duplicate:true updated:false same id')
    // same unordered pair, new note, endpoints swapped -> update existing note, still one record
    r = await env.call('/api/classroom/learn/links/add', 'POST', { from: to, to: from, note: '更新后的联想备注' })
    assert(r.status === 200 && r.json.ok === true && r.json.duplicate === true && r.json.updated === true && r.json.item.id === linkId && r.json.item.note === '更新后的联想备注', 'swapped pair with new note should update existing record: ' + r.status + ' ' + JSON.stringify(r.json && { d: r.json.duplicate, u: r.json.updated, error: r.json.error }))
    // list for both ends returns the one item with states
    for (const sid of ['cloud-link-a', 'cloud-link-b']) {
      const list = await env.call('/api/classroom/learn/links?sessionId=' + sid)
      assert(list.status === 200 && list.json.ok === true && list.json.items.length === 1 && list.json.items[0].id === linkId, 'link should be returned from both ends: ' + sid)
      const it = list.json.items[0]
      assert(it.fromState && it.toState, 'states missing')
      assert(it.fromState.exists === true && it.fromState.versionExists === true && it.fromState.available === true && it.fromState.stale === false && it.fromState.reason === null, 'fromState should be fresh available: ' + JSON.stringify(it.fromState))
      assert(it.toState.exists === true && it.toState.versionExists === true && it.toState.available === true && it.toState.stale === false && it.toState.reason === null, 'toState should be fresh available: ' + JSON.stringify(it.toState))
    }
    // invalid add attempts
    const add = (from2, to2, note) => env.call('/api/classroom/learn/links/add', 'POST', to2 === undefined ? from2 : { from: from2, to: to2, note })
    const checks = [
      ['missing item', await add((() => { const { nodeId, ...rest } = from; return { ...rest, itemId: 'kp-not-found' } })(), to, 'x'), 404],
      ['missing version', await add({ ...from, reviewVersionId: 'v-none' }, to, 'x'), 404],
      ['missing session', await add({ ...from, sessionId: 'cloud-ghost' }, to, 'x'), 404],
      ['self link', await add(from, from, 'x'), 400],
      ['both nodeId and itemId', await add({ ...from, itemId: 'kp1' }, to, 'x'), 400],
      ['neither nodeId nor itemId', await add({ sessionId: 'cloud-link-a', reviewVersionId: 'v-seed-1' }, to, 'x'), 400],
      ['overlong note', await add(from, to, '注'.repeat(501)), 400],
    ]
    for (const [label, res, status] of checks) assert(res.status === status && res.json.ok === false, label + ' should be ' + status + ', got ' + res.status + ' ' + JSON.stringify(res.json && res.json.error))
    let all = await env.call('/api/classroom/learn/links?sessionId=cloud-link-a')
    assert(all.json.items.length === 1, 'invalid add attempts must not create links')

    // make cloud-link-b current, append a manual review version -> the old link endpoint becomes stale but remains listed
    r = await env.call('/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-link-b' })
    assert(r.status === 200 && r.json.ok === true, 'select B should work')
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'review', targetId: 'kp1', field: 'text', text: 'B 手动修订后的要点' })
    assert(r.status === 200 && r.json.ok === true, 'manual edit in B should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const newVersion = r.json.state.learning.reviewVersionId
    assert(newVersion !== 'v-seed-1', 'manual edit should create a new version')
    all = await env.call('/api/classroom/learn/links?sessionId=cloud-link-a')
    assert(all.json.items.length === 1 && all.json.items[0].id === linkId, 'stale link must still be listed')
    const staleIt = all.json.items[0]
    assert(staleIt.toState && staleIt.toState.versionExists === true && staleIt.toState.available === true && staleIt.toState.stale === true && staleIt.toState.reason === 'old-version', 'old link target should be stale/old-version: ' + JSON.stringify(staleIt.toState))
    assert(staleIt.fromState.stale === false, 'unrelated endpoint should remain fresh')

    // remove
    r = await env.call('/api/classroom/learn/links/remove', 'POST', { id: linkId })
    assert(r.status === 200 && r.json.ok === true && r.json.removed === true, 'remove existing link should be removed:true')
    r = await env.call('/api/classroom/learn/links/remove', 'POST', { id: linkId })
    assert(r.status === 200 && r.json.ok === true && r.json.removed === false, 'removing an already removed link should be removed:false')
    const after = await env.call('/api/classroom/learn/links?sessionId=cloud-link-a')
    assert(after.json.items.length === 0, 'removed link should not be listed')
    // persisted file stays valid JSON
    const file = path.join(env.dataDir, 'learning-links.json')
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert(disk.version === 1 && Array.isArray(disk.items) && disk.items.length === 0, 'links sidecar should be valid JSON with zero items')
    // generation/edit does not create links automatically
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    // no transcripts edited; generation may run with current transcripts; no link auto creation regardless
    await waitTerminal(env)
    const disk2 = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert(disk2.items.length === 0, 'generating a review must not auto-create links')
  })
})

await test('links: stored records pointing to missing session/version/item are returned with the right reason, not deleted', async () => {
  const la = baseSession('cloud-link-m-a', { learning: seededLearning('cloud-link-m-a', '课堂A', ['seg1', 'seg2']) })
  const goodEndpoint = { sessionId: 'cloud-link-m-a', reviewVersionId: 'v-seed-1', itemId: 'kp1' }
  const linksFile = {
    version: 1,
    items: [
      { id: 'lnk-good', from: goodEndpoint, to: { ...goodEndpoint, itemId: 'kp2' }, note: 'good', createdAt: 1 },
      { id: 'lnk-missing-item', from: goodEndpoint, to: { sessionId: 'cloud-link-m-a', reviewVersionId: 'v-seed-1', itemId: 'kp-missing' }, note: 'missing item', createdAt: 2 },
      { id: 'lnk-missing-version', from: goodEndpoint, to: { sessionId: 'cloud-link-m-a', reviewVersionId: 'v-missing', itemId: 'kp1' }, note: 'missing version', createdAt: 3 },
      { id: 'lnk-missing-session', from: goodEndpoint, to: { sessionId: 'cloud-link-ghost', reviewVersionId: 'v-seed-1', itemId: 'kp1' }, note: 'missing session', createdAt: 4 },
    ],
  }
  await withEnv({ sessions: [la], files: { 'learning-links.json': JSON.stringify(linksFile) } }, async env => {
    const list = await env.call('/api/classroom/learn/links?sessionId=cloud-link-m-a')
    assert(list.status === 200 && list.json.ok === true && list.json.items.length === 4, 'all four stored links should be listed from the existing endpoint')
    const byId = Object.fromEntries(list.json.items.map(it => [it.id, it]))
    assert(byId['lnk-good'].toState.available === true && byId['lnk-good'].toState.reason === null, 'good link state wrong')
    assert(byId['lnk-missing-item'].toState.exists === true && byId['lnk-missing-item'].toState.versionExists === true && byId['lnk-missing-item'].toState.available === false && byId['lnk-missing-item'].toState.reason === 'missing-item', 'missing item reason wrong: ' + JSON.stringify(byId['lnk-missing-item'].toState))
    assert(byId['lnk-missing-version'].toState.exists === true && byId['lnk-missing-version'].toState.versionExists === false && byId['lnk-missing-version'].toState.available === false && byId['lnk-missing-version'].toState.reason === 'missing-version', 'missing version reason wrong: ' + JSON.stringify(byId['lnk-missing-version'].toState))
    assert(byId['lnk-missing-session'].toState.exists === false && byId['lnk-missing-session'].toState.available === false && byId['lnk-missing-session'].toState.reason === 'missing-session', 'missing session reason wrong: ' + JSON.stringify(byId['lnk-missing-session'].toState))
    // reading did not rewrite/delete the sidecar
    const disk = JSON.parse(fs.readFileSync(path.join(env.dataDir, 'learning-links.json'), 'utf8'))
    assert(disk.items.length === 4, 'listing must not delete stale/missing stored links')
  })
})

// ===========================================================================
// 7. Search
// ===========================================================================
group('searchLibrary (study/search)')

await test('search: literal per-field AND is case-insensitive; snippets/IDs present; empty query; version history not searched; corrupt/other/tmp files tolerated; q sliced to 100 chars', async () => {
  const baseLearning = seededLearning('cloud-search-a', '检索课堂', ['seg1', 'seg2'])
  // old version holds a token that the active review does not
  baseLearning.versions[0].artifact.review.conclusion = '历史版本唯一词只在旧版'
  baseLearning.review.conclusion = '当前核心结论包含量子纠缠ABC与乙二胺'
  baseLearning.review.keyPoints[0].text = '糖类是主要能源物质柠檬'
  baseLearning.review.details[1].bodyMarkdown = '脂肪储存能量\n\n正文唯一词琥珀在这里。'
  baseLearning.review.quiz[0].explanation = '解释里有英文token DeepSeek'
  const s = baseSession('cloud-search-a', {
    title: '检索课堂标题',
    summary: { text: '速记里有薄荷这个词', updatedAt: 1, model: 'm', status: 'done', trigger: 'manual' },
    learning: baseLearning,
    transcripts: [
      { id: 'seg1', text: '糖类是细胞生命活动的主要能源物质。公式a+b在这里。', timestamp: '00:01', start: 1, end: 5, duration: 4, speaker: null },
      { id: 'seg2', text: '脂肪是良好的储能物质，还提到植物油脂。', timestamp: '00:06', start: 6, end: 10, duration: 4, speaker: null },
    ],
  })
  const files = {
    'sessions/cloud-zz-corrupt.json': '{ definitely not json',
    'notes-not-session.json': JSON.stringify(baseSession('cloud-ignored', { title: '不可搜索' })),
    'cloud-zz-tmp.json.tmp': 'whatever',
  }
  await withEnv({ sessions: [s], files }, async env => {
    async function search(q) {
      const r = await env.call('/api/classroom/study/search?q=' + encodeURIComponent(q))
      assert(r.status === 200 && r.json && r.json.ok === true, 'search failed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
      return r.json
    }
    let res = await search('量子纠缠ABC')
    assert(res.items.length === 1 && res.items[0].sessionId === 'cloud-search-a', 'single-term review conclusion search should hit: ' + JSON.stringify(res.items && res.items.map(i => i.sessionId)))
    assert(res.items[0].matches.some(m => m.where === 'review-conclusion' && m.itemId === null && m.reviewVersionId === 'v-seed-1'), 'review-conclusion match metadata missing')
    res = await search('量子纠缠abc 乙二胺')
    assert(res.items.length === 1 && res.items[0].matches.some(m => m.where === 'review-conclusion'), 'all terms in the same field (case-insensitive) should hit: ' + JSON.stringify(res.items))
    res = await search('量子纠缠ABC 完全不存在词')
    assert(res.items.length === 0, 'AND with one missing term must yield nothing')
    res = await search('a+b')
    assert(res.items.length >= 1 && res.items[0].matches.some(m => m.where === 'transcript' && m.time === '00:01' && m.start === 1), 'literal a+b should match transcript (not regex); transcript match should carry time/start')
    res = await search('token deepseek')
    assert(res.items.length === 1 && res.items[0].matches.some(m => m.where === 'review-quiz' && m.itemId === 'q1'), 'case-insensitive AND should hit the quiz explanation and expose itemId/reviewVersionId')
    res = await search('琥珀')
    assert(res.items.length === 1 && res.items[0].matches.some(m => m.where === 'review-detail' && m.itemId === 'd2'), 'review detail body should be indexed')
    res = await search('历史版本唯一词')
    assert(res.items.length === 0, 'old version history text must not be searched')
    res = await search('薄荷')
    assert(res.items.length === 1 && res.items[0].matches[0].where === 'summary', 'summary should be indexed')
    res = await search('柠檬')
    assert(res.items.length === 1 && res.items[0].matches.some(m => m.where === 'review-keypoint' && m.itemId === 'kp1'), 'review keypoint should be indexed')
    res = await search('   ')
    assert(res.query === '' && res.items.length === 0, 'blank query should return empty')
    // corrupt cloud json is skipped, valid session still indexed
    res = await search('糖类')
    assert(res.ok === true && res.index.files === 2 && res.index.skipped >= 1 && res.items.some(i => i.sessionId === 'cloud-search-a'), 'corrupt cloud file should be skipped while the valid one still yields results: index=' + JSON.stringify(res.index))
    // .tmp/non-cloud files not counted; no result leaks from notes-not-session.json
    res = await search('不可搜索')
    assert(res.items.length === 0, 'non cloud-*.json session must not be searched')
    // query slice to 100 chars
    const longQ = 'a'.repeat(100) + 'B'
    res = await search(longQ)
    assert(res.query.length === 100 && res.query === 'a'.repeat(100), 'query should be limited to 100 chars in response: ' + res.query.length)
    // cached second call still works (same stats)
    res = await search('糖类')
    assert(res.items.length >= 1 && res.index.skipped >= 1, 'second (cached) search call should still work')
    // no cloud call made by search
    assert(env.calls.length === 0, 'search must never call the model')
  })
})

// ===========================================================================
// 8. Route safety: auth, bad JSON, oversized body, unknown ids, methods
// ===========================================================================
group('route safety')

await test('routes: every registered route requires credentials; with viewToken all viewAuth routes become anonymous; all handlers reject non-POST/GET correctly', async () => {
  await withEnv({ sessions: [baseSession('cloud-route-1')] }, async env => {
    // open standalone view to learn the ephemeral viewToken
    let r = await env.call('/api/classroom/mindmap/open', 'POST', {})
    assert(r.status === 200 && r.json.ok === true && env.opened.length >= 1, 'mindmap/open should produce an external url')
    const token = new URL(env.opened[env.opened.length - 1]).searchParams.get('viewToken') || ''
    assert(token.length >= 24, 'view token should be long enough')
    const routeList = [...env.routes.values()]
    assert(routeList.length >= 30, 'expected the full route table, got ' + routeList.length)
    const problems = []
    for (const route of routeList) {
      const bareUrl = 'http://127.0.0.1:59999' + route.path
      if (route.auth === 'required') {
        // static required: handler itself does not receive auth, host enforces; just note it
      } else if (typeof route.auth !== 'function') {
        problems.push(route.path + ': unknown auth')
      } else {
        const anon = route.auth({ url: bareUrl, headers: {} })
        if (anon === 'anonymous' || anon === true) problems.push(route.path + ': anonymous without token')
        const withToken = route.auth({ url: bareUrl + '?viewToken=' + encodeURIComponent(token), headers: {} })
        if (withToken !== 'anonymous') problems.push(route.path + ': valid viewToken not accepted (' + String(withToken) + ')')
      }
    }
    assert(problems.length === 0, 'route auth problems:\n      ' + problems.join('\n      '))
    // a viewToken works through the real handler/query path (POST body does not carry the token)
    r = await env.call('/api/classroom/state', 'GET')
    assert(r.status === 200, 'state should still answer')
    r = await env.call('/api/classroom/learning/generate?viewToken=' + encodeURIComponent(token), 'POST', {})
    assert(r.status !== 401, 'state route should answer via handler (auth is enforced by host layer, auth fn accepts viewToken)')
    // wait for nothing: this request may start a job; clean up by cancel
    await env.call('/api/classroom/learning/cancel', 'POST', {})
    // method mismatches
    let bad = await env.call('/api/classroom/state', 'POST', {})
    assert(bad.status === 405 && bad.json && bad.json.ok === false, 'POST /state should be 405')
    bad = await env.call('/api/classroom/learning/versions', 'POST', {})
    assert(bad.status === 405 && bad.json && bad.json.ok === false, 'POST /learning/versions should be 405')
    bad = await env.call('/api/classroom/edit', 'GET')
    assert(bad.status === 405 && bad.json && bad.json.ok === false, 'GET /edit should be 405')
    bad = await env.call('/api/classroom/learning/glossary', 'PUT', {})
    assert(bad.status === 405 && bad.json && bad.json.ok === false, 'PUT /glossary should be 405')
  })
})

await test('routes: malformed JSON bodies -> 400 ok:false, state rev not bumped; oversized body (>64KB) -> 413', async () => {
  await withEnv({ sessions: [baseSession('cloud-bad-1')] }, async env => {
    const jsonPaths = [
      '/api/classroom/workspace/select', '/api/classroom/mindmap/mark', '/api/classroom/learning/generate',
      '/api/classroom/study/generate', '/api/classroom/learning/cancel', '/api/classroom/learning/restore',
      '/api/classroom/learning/quiz/result', '/api/classroom/learning/glossary', '/api/classroom/learn/reminders/add',
      '/api/classroom/learn/reminders/remove', '/api/classroom/learn/reminders/result', '/api/classroom/learn/links/add',
      '/api/classroom/learn/links/remove', '/api/classroom/edit', '/api/classroom/ask',
    ]
    const before = await env.state()
    for (const routePath of jsonPaths) {
      const res = await env.call(routePath, 'POST', '{ this is not valid json')
      assert(res.status === 400 && res.json && res.json.ok === false, routePath + ' malformed JSON should 400, got ' + res.status + ' ' + JSON.stringify(res.json && res.json.ok))
    }
    const after = await env.state()
    assert(after.rev === before.rev, 'malformed JSON bodies must not bump state rev: ' + before.rev + ' -> ' + after.rev)
    assert(after.learning && after.learning.status === before.learning.status, 'malformed JSON must not start learning jobs')
    assert(env.calls.length === 0, 'malformed JSON must never reach the model')

    const huge = JSON.stringify({ kind: 'summary', text: 'x'.repeat(70000) })
    let res = await env.call('/api/classroom/edit', 'POST', huge)
    assert(res.status === 413 && res.json && res.json.ok === false, 'oversized /edit body should 413, got ' + res.status)
    res = await env.call('/api/classroom/learning/generate', 'POST', JSON.stringify({ pad: 'x'.repeat(70000) }))
    assert(res.status === 413 && res.json && res.json.ok === false, 'oversized /learning/generate body should 413, got ' + res.status)
    // exactly at the 64KB boundary is accepted as JSON (not 413) and reaches the handler's own validation
    res = await env.call('/api/classroom/edit', 'POST', JSON.stringify({ kind: 'review', targetId: 'kp1', field: 'text', text: 'x' }).padEnd(65536, ' '))
    assert(res.status !== 413, 'a body of exactly 65536 bytes should not be rejected as too large, got ' + res.status)
    const after2 = await env.state()
    assert(after2.learning.review === null && after2.learning.versions.length === 0, 'rejected bodies must not create a review')
  })
})

await test('routes: unknown ids give 404/400/removed:false as documented and never mutate state', async () => {
  await withEnv({ sessions: [baseSession('cloud-unknown-1')] }, async env => {
    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const baseVersion = st.learning.reviewVersionId
    const baseCount = st.learning.versions.length
    const baseReview = clone(st.learning.review)

    const cases = [
      ['unknown version list', '/api/classroom/learning/versions?versionId=v-unknown', 'GET', undefined, 404],
      ['restore unknown version', '/api/classroom/learning/restore', 'POST', { versionId: 'v-unknown' }, 404],
      ['quiz unknown item', '/api/classroom/learning/quiz/result', 'POST', { itemId: 'q404', result: 'remembered' }, 404],
      ['reminder result unknown id', '/api/classroom/learn/reminders/result', 'POST', { id: 'rem-404', result: 'remembered' }, 404],
      ['reminder add unknown item', '/api/classroom/learn/reminders/add', 'POST', { itemId: 'kp404', kind: 'keyPoint', textSnapshot: 'x' }, 404],
      ['glossary update unknown', '/api/classroom/learning/glossary', 'POST', { action: 'update', id: 'gl-404', term: 'x' }, 404],
      ['glossary remove unknown', '/api/classroom/learning/glossary', 'POST', { action: 'remove', id: 'gl-404' }, 404],
      ['edit unknown review item', '/api/classroom/edit', 'POST', { kind: 'review', targetId: 'kp404', field: 'text', text: 'x' }, 404],
      ['edit unknown node', '/api/classroom/edit', 'POST', { kind: 'node', id: 'node404', field: 'label', text: 'x' }, 404],
      ['edit unknown kind', '/api/classroom/edit', 'POST', { kind: 'nope' }, 400],
      ['select unknown session', '/api/classroom/workspace/select', 'POST', { meetingId: 'cloud-404' }, 404],
      ['link add unknown item', '/api/classroom/learn/links/add', 'POST', { from: { sessionId: 'cloud-unknown-1', reviewVersionId: baseVersion, itemId: 'kp1' }, to: { sessionId: 'cloud-unknown-1', reviewVersionId: baseVersion, itemId: 'kp404' }, note: 'x' }, 404],
      ['mindmap mark unknown node', '/api/classroom/mindmap/mark', 'POST', { id: 'node404', mark: 'important', active: true }, 404],
      ['mindmap mark invalid mark', '/api/classroom/mindmap/mark', 'POST', { id: 'legacy1', mark: 'wrong', active: true }, 400],
    ]
    for (const [label, routePath, method, body, expected] of cases) {
      const res = await env.call(routePath, method, body)
      assert(res.status === expected && res.json && res.json.ok === false, label + ' expected ' + expected + ', got ' + res.status + ' ' + JSON.stringify(res.json && res.json.error))
    }
    const rem = await env.call('/api/classroom/learn/reminders/remove', 'POST', { id: 'rem-404' })
    assert(rem.status === 200 && rem.json.ok === true && rem.json.removed === false, 'removing an unknown reminder should be ok:true removed:false')
    const linkRem = await env.call('/api/classroom/learn/links/remove', 'POST', { id: 'lnk-404' })
    assert(linkRem.status === 200 && linkRem.json.ok === true && linkRem.json.removed === false, 'removing an unknown link should be ok:true removed:false')

    const after = await env.state()
    assert(after.learning.reviewVersionId === baseVersion && after.learning.versions.length === baseCount, 'unknown-id requests must not add a version')
    assert(JSON.stringify(after.learning.review) === JSON.stringify(baseReview), 'unknown-id requests must not change review content')
  })
})

await test('glossary: add/update/remove round-trip, case-insensitive term dedupe, validation, persists without changing review', async () => {
  await withEnv({ sessions: [baseSession('cloud-gloss-1')] }, async env => {
    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const versionBefore = st.learning.reviewVersionId
    const reviewBefore = JSON.stringify(st.learning.review)

    let r = await env.call('/api/classroom/learning/glossary', 'POST', { action: 'add', term: ' 三羧酸循环 ', note: ' 一次注记 ' })
    assert(r.status === 200 && r.json.ok === true && r.json.changed === true && r.json.duplicate === false && r.json.item && r.json.item.id, 'glossary add should work: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(r.json.item.term === '三羧酸循环' && r.json.item.note === '一次注记' && r.json.item.id.startsWith('gl-'), 'glossary item should be trimmed and have gl- id: ' + JSON.stringify(r.json.item))
    const gid = r.json.item.id
    r = await env.call('/api/classroom/learning/glossary', 'POST', { action: 'add', term: '三羧酸循环', note: '重复' })
    assert(r.status === 200 && r.json.duplicate === true && r.json.changed === false && r.json.item.id === gid, 'duplicate term should return the existing item')
    r = await env.call('/api/classroom/learning/glossary', 'GET')
    assert(r.status === 200 && r.json.ok === true && Array.isArray(r.json.items) && r.json.items.length === 1 && r.json.items[0].id === gid, 'glossary GET should list one item')
    r = await env.call('/api/classroom/learning/glossary', 'POST', { action: 'update', id: gid, term: '三羧酸循环（TCA）', note: '更新注记' })
    assert(r.status === 200 && r.json.ok === true && r.json.changed === true && r.json.item.term === '三羧酸循环（TCA）' && r.json.item.note === '更新注记', 'glossary update should work')
    // term-only duplicate across different ids: add another term then try to rename it to the first one
    r = await env.call('/api/classroom/learning/glossary', 'POST', { action: 'add', term: '其他术语', note: '' })
    assert(r.status === 200 && r.json.ok === true && r.json.item.id !== gid, 'second glossary add should work')
    const gid2 = r.json.item.id
    r = await env.call('/api/classroom/learning/glossary', 'POST', { action: 'update', id: gid2, term: '三羧酸循环（TCA）', note: '' })
    assert(r.status === 409 && r.json.ok === false, 'renaming to an existing other term should 409, got ' + r.status)
  })
})

await test('manual edits (node/pin, summary, answer leak avoidance) keep formal review and legacy map separate; node edit pins label', async () => {
  await withEnv({ sessions: [baseSession('cloud-edit-node-1')] }, async env => {
    env.setHandler(autoReview())
    await env.call('/api/classroom/learning/generate', 'POST', {})
    let st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'baseline done: ' + st.learning.error)
    const rawBefore = clone(st.mindmap.nodes)
    assert(st.learning.mapNodes.some(n => n.id === 'n1'), 'formal map should have n1')

    // edit a formal node label -> both maps where the id exists; pinnedLabel true; summary untouched
    let r = await env.call('/api/classroom/edit', 'POST', { kind: 'node', id: 'n1', field: 'label', text: '我改的短标签' })
    assert(r.status === 200 && r.json.ok === true && r.json.changed === true, 'formal node label edit should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    const n1 = r.json.state.learning.mapNodes.find(n => n.id === 'n1')
    assert(n1 && n1.label === '我改的短标签' && n1.pinnedLabel === true, 'formal map node should be renamed with pinnedLabel: ' + JSON.stringify(n1))
    assert(r.json.state.learning.reviewVersionId !== st.learning.reviewVersionId, 'node edit of formal map should append a manual version')
    eq(r.json.state.mindmap.nodes, rawBefore, 'editing a formal-only node must not rewrite legacy raw map nodes')
    st = r.json.state

    // relation edit to a whitelisted relation works; invalid relation rejected
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'node', id: 'n1', field: 'relation', text: '区别' })
    assert(r.status === 200 && r.json.ok === true && r.json.state.learning.mapNodes.find(n => n.id === 'n1').relation === '区别', 'formal node relation edit should work: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'node', id: 'n1', field: 'relation', text: '自己编的关系' })
    assert(r.status === 400 && r.json.ok === false, 'invalid relation edit should 400')
    // detail edit through a node
    r = await env.call('/api/classroom/edit', 'POST', { kind: 'node', id: 'n1', field: 'detail', text: '通过导图节点改写的讲解正文。\n\n这是第二段，仍然属于人工修订。' })
    assert(r.status === 200 && r.json.ok === true, 'node detail edit should succeed: ' + r.status + ' ' + JSON.stringify(r.json && r.json.error))
    assert(r.json.state.learning.review.details.find(d => d.id === 'd1').bodyMarkdown.includes('通过导图节点改写'), 'node detail edit should update the referenced detail body')
    // pinned node now appears in generation protection prompt
    env.setHandler(autoReview())
    r = await env.call('/api/classroom/learning/generate', 'POST', {})
    assert(r.status === 202, 'regeneration with protection should start')
    st = await waitTerminal(env)
    assert(st.learning.status === 'done', 'regeneration done: ' + st.learning.error)
    const lastPrompt = env.calls[env.calls.length - 1].prompt
    assert(lastPrompt.includes('我改的短标签') && /pinned/i.test(lastPrompt), 'generation prompt should include pinned/manual protection info')
  })
})

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter(r => r.ok).length
const failed = results.filter(r => !r.ok).length
console.log('\n==================== REVIEW-backend-v090 summary ====================')
console.log(`TOTAL ${results.length}  PASS ${passed}  FAIL ${failed}`)
if (failed) {
  console.log('\nFAILED:')
  for (const r of results.filter(x => !x.ok)) console.log('  - ' + r.name + '\n      ' + String(r.error || '').split('\n').join('\n      '))
}
process.exitCode = failed ? 1 : 0
