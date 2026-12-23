// Isolated regression test for the all-cloud classroom recorder and its local
// incremental mind-map worker. Uses a sandbox directory and fake services only.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { apply, defaultClassroomDataDir, parseStudyJson } from './index.js'
import { applyMindmapOps, MINDMAP_OPS_SCHEMA } from './mindmap-engine.mjs'
import {
  parseLearningJson, sanitizeLearningReview, buildLearningMap, applyReminderResult,
  newReminderRecord, normalizeLearning, emptyLearning, DAY_MS, REMINDER_INTERVALS,
} from './learning-core.mjs'

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'classroom-assistant-cloud-selftest-'))
const dataDir = path.join(sandbox, 'data')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
let passed = 0
const check = (condition, message) => {
  if (!condition) throw new Error('FAIL: ' + message)
  passed += 1
  console.log('ok  ' + message)
}
async function until(predicate, message, timeout = 8000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await predicate()) return
    await wait(20)
  }
  throw new Error('TIMEOUT: ' + message)
}

// ---- portable default storage for other people's machines -----------------
{
  const home = path.join(sandbox, 'other-user')
  check(
    defaultClassroomDataDir({}, home) === path.resolve(home, '.dsh', 'classroom-assistant-data'),
    'default data directory stays in the user DSH home instead of beside the installed package',
  )
  const customHome = path.join(sandbox, 'custom-dsh-home')
  check(
    defaultClassroomDataDir({ DSH_HOME: customHome }, home) === path.resolve(customHome, 'classroom-assistant-data'),
    'default data directory follows a custom DSH_HOME',
  )
}

// ---- pure incremental graph validator -------------------------------------
{
  const base = {
    title: '呼吸', nodes: [
      { id: 'root', label: '呼吸', parent: null },
      { id: 'm1', label: '第一阶段', parent: 'root' },
      { id: 'm2', label: '第二阶段', parent: 'root' },
    ],
  }
  const result = applyMindmapOps(base, { ops: [
    { op: 'rename', id: 'm1', label: '第一阶段（糖酵解）' },
    { op: 'move', id: 'm2', parent: 'm1' },
    { op: 'add', id: 'tmp', parent: 'm1', label: '产物' },
    { op: 'add', parent: 'tmp', label: '丙酮酸' },
    { op: 'add', parent: 'm1', label: '产物' },
    { op: 'move', id: 'm1', parent: 'm2' },
    { op: 'merge', id: 'm1', parent: 'm2' },
  ] }, { nextNodeSeq: 1, maxNodes: 20, maxDepth: 4, maxOps: 10 })
  check(result.nodes.length === 5 && result.nextNodeSeq === 5 && result.applied.length === 4, 'incremental engine adds only validated nodes and advances stable ids')
  check(result.nodes.find(n => n.id === 'm1').label === '第一阶段（糖酵解）' && result.nodes.find(n => n.id === 'm2').parent === 'm1', 'rename and move preserve permanent node ids')
  check(result.nodes.find(n => n.id === 'm3').parent === 'm1' && result.nodes.find(n => n.id === 'm4').parent === 'm3', 'same-batch temporary references resolve through aliases')
  check(result.reused.length === 1 && result.reused[0].id === 'm3' && result.applied.some(x => x.op === 'add' && x.id === 'm3'), 'same-parent duplicate label reuses existing node instead of duplicating')
  check(result.rejected.some(x => x.reason.includes('循环')) && result.rejected.some(x => x.reason.includes('不支持')), 'cycles and unknown operations are rejected without touching the graph')
  check(base.nodes.find(n => n.id === 'm1').label === '第一阶段', 'input graph is never mutated by the validator')
  const depth = applyMindmapOps(base, { ops: [{ op: 'add', id: 'tmp', parent: 'm1', label: '二级' }, { op: 'add', parent: 'tmp', label: '三级' }] }, { nextNodeSeq: 1, maxDepth: 2 })
  check(depth.nodes.length === 4 && depth.rejected.length === 1 && depth.rejected[0].reason.includes('最大 2 层'), 'depth limit rejects deeper nodes while keeping permitted modifications')
  const limit = applyMindmapOps(base, { ops: [{ op: 'add', parent: 'root', label: 'A' }, { op: 'add', parent: 'root', label: 'B' }, { op: 'add', parent: 'root', label: 'C' }] }, { nextNodeSeq: 1, maxNodes: 4, maxOps: 2 })
  check(limit.nodes.length === 4 && limit.rejected.length === 2 && limit.rejected.some(x => x.reason.includes('最多 4 个节点')) && limit.rejected.some(x => x.reason.includes('单批最多')), 'node and per-batch limits bound local cost and graph growth')
  check(MINDMAP_OPS_SCHEMA.required.join(',') === 'ops' && applyMindmapOps(base, { ops: [] }, {}).nodes.length === 3, 'empty ops leave the previous graph unchanged')
  const byLabel = applyMindmapOps({ title: '本课', nodes: [{ id: 'root', label: '本课', parent: null }] }, { ops: [
    { op: 'rename', id: 'root', label: '有氧呼吸' },
    { op: 'add', parent: 'root', label: '有氧呼吸' },
    { op: 'add', parent: '有氧呼吸', label: '第一阶段' },
    { op: 'add', parent: '第一阶段', label: '细胞质基质' },
  ] }, { nextNodeSeq: 1 })
  check(byLabel.nodes.length === 4 && byLabel.rejected.length === 1 && byLabel.rejected[0].reason.includes('固定容器') && byLabel.applied.length === 3, 'observed 4B root-rename is rejected while its topic branch and label-based children still apply')
  const ambiguous = applyMindmapOps({ title: '本课', nodes: [
    { id: 'root', label: '本课', parent: null },
    { id: 'm1', label: '例子', parent: 'root' },
    { id: 'm2', label: '例子', parent: 'root' },
  ] }, { ops: [{ op: 'add', parent: '例子', label: '歧义子节点' }] }, { nextNodeSeq: 3 })
  check(ambiguous.nodes.length === 3 && ambiguous.rejected.length === 1, 'duplicate visible labels are never guessed as an id target')

  check(MINDMAP_OPS_SCHEMA.properties.ops.items.required.includes('relation') && MINDMAP_OPS_SCHEMA.properties.ops.items.properties.relation.type === 'string', '2B structured-output schema requires a relation string on every incremental operation')
  const longOldLabel = '这是旧版本留下的超长知识点标签内容不应被截断'
  const shortBase = { title: '有氧呼吸', nodes: [
    { id: 'root', label: '有氧呼吸', parent: null, customRoot: 1 },
    { id: 'm1', label: '线粒体', parent: 'root', relation: '包括', pinnedLabel: true, customNode: 'keep-me' },
    { id: 'm2', label: '第三阶段', parent: 'root', relation: '作用', customOther: { b: 2 } },
    { id: 'legacy', label: longOldLabel, parent: 'root', relation: '', oldField: [1, 2] },
  ] }
  const shortResult = applyMindmapOps(shortBase, { ops: [
    { op: 'add', id: 'newA', parent: 'root', label: '主要场所', relation: '导致' },
    { op: 'add', parent: 'root', label: '产物', relation: '胡说' },
    { op: 'add', parent: 'root', label: '一'.repeat(19), relation: '' },
    { op: 'add', parent: 'root', label: '有氧呼吸分为三个阶段。', relation: '' },
    { op: 'rename', id: 'm1', label: '线粒体（人工确认）', relation: '' },
    { op: 'rename', id: 'm2', label: '第三阶段（糖）', relation: '' },
    { op: 'move', id: 'm2', parent: 'm1' },
    { op: 'rename', id: 'root', label: '改名根', relation: '' },
  ] }, { nextNodeSeq: 3, maxNodes: 20, maxOps: 12 })
  check(shortResult.nodes.some(n => n.id === 'm3' && n.label === '主要场所' && n.relation === '导致' && n.parent === 'root'), 'incremental add persists an allowed relation and a short label')
  check(shortResult.nodes.filter(n => n.id !== 'root').length === 4 && shortResult.rejected.some(x => x.reason.includes('关系词')) && shortResult.rejected.some(x => x.reason.includes('最多 18 个字符')) && shortResult.rejected.some(x => x.reason.includes('带句末标点')), 'invalid relation and overlong or sentence labels are rejected without truncation')
  check(shortResult.nodes.find(n => n.id === 'm1').label === '线粒体' && shortResult.nodes.find(n => n.id === 'm1').pinnedLabel === true && shortResult.rejected.some(x => x.reason.includes('锁定')), 'pinned manual labels are not overwritten by automatic rename')
  check(shortResult.nodes.find(n => n.id === 'm2').label === '第三阶段（糖）' && shortResult.nodes.find(n => n.id === 'm2').parent === 'm1' && shortResult.nodes.find(n => n.id === 'm2').relation === '' && shortResult.nodes.find(n => n.id === 'm2').customOther.b === 2, 'moving to a new parent clears the old relation while rename keeps it and unknown node fields survive')
  check(shortResult.nodes.find(n => n.id === 'legacy').label === longOldLabel && shortResult.nodes.find(n => n.id === 'legacy').oldField.length === 2 && shortResult.nodes.find(n => n.id === 'root').customRoot === 1 && shortResult.rejected.some(x => x.reason.includes('固定容器')), 'legacy long labels and unknown fields load unchanged; fixed root cannot be renamed')
}

const fakeStudyCard = {
  minuteReview: '本课从线粒体、细胞质基质到线粒体内膜，串起有氧呼吸的主要场所和三个阶段。',
  keyPoints: ['有氧呼吸的主要场所是线粒体', '第三阶段在线粒体内膜上进行'],
  confusions: ['细胞质基质不是线粒体基质。'],
  quiz: [
    { question: '有氧呼吸第一阶段主要在哪里进行？', answer: '细胞质基质', explanation: '第二段转写明确提到第一阶段在细胞质基质中进行。' },
    { question: '有氧呼吸第三阶段主要在哪里进行？', answer: '线粒体内膜', explanation: '第三段转写明确提到第三阶段在线粒体内膜上进行。' },
  ],
}

function makeFormalReview(evidenceIds) {
  const ev = evidenceIds.length ? evidenceIds : []
  const evidence = (...indexes) => indexes.map(i => ev[i % ev.length]).filter(Boolean)
  return {
    conclusion: '有氧呼吸的主要场所是线粒体，分为三个阶段。',
    keyPoints: [
      { id: 'kp1', text: '有氧呼吸的主要场所是线粒体', detailIds: ['d1', 'd2'], evidenceIds: evidence(0) },
      { id: 'kp2', text: '第三阶段在线粒体内膜进行', detailIds: ['d1'], evidenceIds: evidence(1) },
    ],
    comparisons: [
      {
        id: 'cmp1', left: '细胞质基质', right: '线粒体基质', dimension: '所属结构',
        difference: '两者是不同场所', detailIds: ['d1', 'd2'], evidenceIds: evidence(1, 2),
      },
    ],
    examples: [
      { id: 'ex1', kind: 'example', text: '有氧呼吸的例子贯穿三个阶段。', detailIds: ['d1'], evidenceIds: evidence(0, 2) },
      { id: 'ex2', kind: '易错点', text: '不要把细胞质基质和线粒体基质混淆。', detailIds: ['d2'], evidenceIds: evidence(1) },
    ],
    quiz: [
      {
        id: 'q1', question: '有氧呼吸的第一阶段主要发生在哪里？', answer: '细胞质基质',
        explanation: '转写第二段说明第一阶段在细胞质基质中进行。', detailIds: ['d1'], evidenceIds: evidence(1),
      },
      {
        id: 'q2', question: '合成大量ATP主要与哪一阶段有关？', answer: '第三阶段',
        explanation: '转写第三段提到第三阶段在线粒体内膜上进行并合成大量ATP。', detailIds: ['d1'], evidenceIds: evidence(2),
      },
    ],
    keywords: ['有氧呼吸', '线粒体', '关键词暗号alpha'],
    details: [
      {
        id: 'd1', title: '三个阶段',
        bodyMarkdown: '有氧呼吸分为三个阶段。第一阶段在细胞质基质中进行，这一阶段不需要氧气参与，并且会产生少量能量。第二阶段在线粒体基质中进行，第三阶段在线粒体内膜上进行并释放大量能量。',
        evidenceIds: evidence(0, 1, 2),
      },
      {
        id: 'd2', title: '主要场所',
        bodyMarkdown: '有氧呼吸的主要场所是线粒体；老师最后补充，这一课还提到释放大量能量。线粒体内膜向内折叠形成嵴，增大了进行有氧呼吸相关反应的膜面积，所以它是细胞进行有氧呼吸的主要场所。',
        evidenceIds: evidence(0, 3),
      },
    ],
    uncertainties: [{ id: 'u1', text: '听不清暗号beta', detailIds: ['d1'], evidenceIds: evidence(3) }],
    focusQuestions: [{ id: 'fq1', text: '为什么第三阶段在线粒体内膜？', detailIds: ['d1'], evidenceIds: evidence(2) }],
    emphasis: [{ id: 'em1', text: '不要混淆细胞质基质与线粒体基质。', detailIds: ['d2'], evidenceIds: evidence(1) }],
    mapSkeleton: [
      { clientKey: 'root', parentKey: '', label: '有氧呼吸', relation: '', detailIds: ['d1'] },
      { clientKey: 'k1', parentKey: 'root', label: '三个阶段', relation: '包括', detailIds: ['d1'] },
      { clientKey: 'k2', parentKey: 'k1', label: '主要场所', relation: '作用', detailIds: ['d2'] },
    ],
  }
}

// ---- pure formal review, map, and spaced-repetition contracts -------------
{
  const ids = ['cloud-seg-1', 'cloud-seg-2', 'cloud-seg-3', 'cloud-seg-4']
  const raw = makeFormalReview(ids)
  const parsed = parseLearningJson('```json\n' + JSON.stringify(raw) + '\n```', { title: '有氧呼吸', transcriptIds: ids })
  check(parsed.review.keyPoints.length === 2 && parsed.review.quiz.length === 2 && parsed.review.examples[1].kind === 'pitfall' && parsed.review.details.length === 2, 'formal review accepts one JSON fence and normalizes hidden-answer quiz and example kinds')
  check(parsed.mapNodes.length === 3 && parsed.mapNodes[0].id === 'root' && parsed.mapNodes[0].parent === null && parsed.mapNodes.find(n => n.label === '三个阶段')?.relation === '包括' && parsed.mapSource === 'model', 'formal mapSkeleton yields a validated short tree with whitelisted relations')
  const omittedEvidence = structuredClone(raw)
  delete omittedEvidence.keyPoints[0].evidenceIds
  const filled = sanitizeLearningReview(omittedEvidence, { transcriptIds: ids })
  check(filled.keyPoints[0].evidenceIds.length >= 1 && filled.keyPoints[0].evidenceIds.every(id => ids.includes(id)), 'missing evidenceIds are backfilled only from cited details, never invented prose')
  let badEvidence = false
  try { sanitizeLearningReview({ ...structuredClone(raw), keyPoints: [{ ...raw.keyPoints[0], evidenceIds: ['no-such-segment'] }, raw.keyPoints[1]] }, { transcriptIds: ids }) } catch { badEvidence = true }
  check(badEvidence, 'formal review rejects an invented evidence id')
  let badProse = false
  try { parseLearningJson('好的，以下是复习版：\n' + JSON.stringify(raw), { title: '有氧呼吸', transcriptIds: ids }) } catch { badProse = true }
  check(badProse, 'formal review rejects surrounding prose and extra non-JSON output')
  let truncated = false
  const cut = JSON.stringify(raw).slice(0, -40)
  try { parseLearningJson(cut, { title: '有氧呼吸', transcriptIds: ids }) } catch { truncated = true }
  check(truncated, 'formal review rejects truncated JSON without repairing it')
  let tooFew = false
  try { sanitizeLearningReview({ ...structuredClone(raw), keyPoints: [raw.keyPoints[0]], quiz: [raw.quiz[0]] }, { transcriptIds: ids }) } catch { tooFew = true }
  check(tooFew, 'formal review enforces 2–4 key points and 2–5 quizzes')
  let emptyDetailEvidence = false
  const rawNoDetailEvidence = structuredClone(raw)
  rawNoDetailEvidence.details.push({ id: 'd3', title: '无证据补充', bodyMarkdown: raw.details[1].bodyMarkdown, evidenceIds: [] })
  try { sanitizeLearningReview(rawNoDetailEvidence, { transcriptIds: ids }) } catch (error) { emptyDetailEvidence = /bodyMarkdown|evidenceIds/.test(error.message) && /evidenceIds/.test(error.message) }
  check(emptyDetailEvidence, 'formal review rejects an unreferenced detail with no transcript evidence')
  let emptyRequiredEvidence = false
  const rawNoPointEvidence = structuredClone(raw)
  rawNoPointEvidence.keyPoints[0] = { ...rawNoPointEvidence.keyPoints[0], detailIds: [], evidenceIds: [] }
  try { sanitizeLearningReview(rawNoPointEvidence, { transcriptIds: ids }) } catch (error) { emptyRequiredEvidence = /evidenceIds/.test(error.message) }
  check(emptyRequiredEvidence, 'formal review rejects a required item whose evidence stays empty after detail backfill')
  let shortDetail = false
  const rawShortDetail = structuredClone(raw)
  rawShortDetail.details[0].bodyMarkdown = '内容一'
  try { sanitizeLearningReview(rawShortDetail, { transcriptIds: ids }) } catch (error) { shortDetail = /bodyMarkdown/.test(error.message) }
  check(shortDetail, 'formal review rejects placeholder or trivially short detail prose')
  const badMap = structuredClone(raw)
  badMap.mapSkeleton[1].relation = '随便写的关系'
  const fallback = parseLearningJson(JSON.stringify(badMap), { title: '有氧呼吸', transcriptIds: ids })
  check(fallback.mapSource === 'fallback' && fallback.mapNodes.length === 3 && fallback.mapNodes.every(n => n.id === 'root' || n.label === '三个阶段' || n.label === '主要场所') && fallback.mapNote.includes('mapSkeleton'), 'invalid mapSkeleton falls back to short nodes derived only from valid details')
  check(fallback.mapNodes.filter(n => n.id !== 'root').every(n => n.parent === 'root' && n.relation === '') && fallback.review.details[0].bodyMarkdown === raw.details[0].bodyMarkdown, 'map fallback does not alter or fabricate review detail content')

  const now = 1_700_000_000_000
  let reminder = newReminderRecord({ id: 'rem-x', sessionId: 's', reviewVersionId: 'v', itemId: 'kp1', kind: 'keyPoint', textSnapshot: 'short' }, now)
  check(REMINDER_INTERVALS.join(',') === '1,2,4,5,7,15,30' && reminder.nextAt === now + DAY_MS && reminder.intervalIndex === 0 && reminder.mastered === false, 'new reminder schedules the next day with fixed spaced-repetition intervals')
  let r1 = applyReminderResult(reminder, '记住', now + DAY_MS)
  let r2 = applyReminderResult(r1, 'remembered', now + 2 * DAY_MS)
  let r3 = applyReminderResult(r2, 'remembered', now + 3 * DAY_MS)
  check(r1.intervalIndex === 1 && r2.intervalIndex === 2 && r3.intervalIndex === 3 && r3.consecutiveCorrect === 3 && r3.mastered === true && r3.nextAt === now + 3 * DAY_MS + 5 * DAY_MS, 'three consecutive remembered results advance each interval and mark a reminder mastered')
  const forgotten = applyReminderResult(r3, '没记住', now + 4 * DAY_MS)
  check(forgotten.intervalIndex === 0 && forgotten.consecutiveCorrect === 0 && forgotten.mastered === false && forgotten.needsRecheck === false && forgotten.nextAt === now + 5 * DAY_MS, 'a forgotten result resets the schedule to the first interval and clears mastery')
  const loaded = normalizeLearning({ ...emptyLearning('loaded'), customTop: { keep: true }, status: 'running', review: { ...parsed.review, customReview: 7 }, versions: [{ id: 'v-old', artifact: { review: parsed.review, customArtifact: true }, customVersion: 'keep' }], customNested: { a: 1 } })
  check(loaded.status === 'error' && loaded.error.includes('中断') && loaded.customTop.keep === true && loaded.customNested.a === 1 && loaded.review.customReview === 7 && loaded.versions[0].customVersion === 'keep' && loaded.versions[0].artifact.customArtifact === true, 'loading a stale running learning state reports interruption while preserving unknown top-level, review, and version fields')
}

// ---- strict study-card parser ---------------------------------------------
{
  const parsed = parseStudyJson('```json\n' + JSON.stringify(fakeStudyCard) + '\n```')
  check(parsed.keyPoints.length === 2 && parsed.quiz.length === 2 && parsed.quiz[0].id === 'q1', 'study-card parser accepts a fenced JSON object and gives stable question ids')
  let rejected = false
  try { parseStudyJson('{"minuteReview":"太少","keyPoints":[],"quiz":[]}') } catch { rejected = true }
  check(rejected, 'study-card parser rejects an incomplete response instead of displaying an empty quiz')
}

const routes = new Map()
const disposers = []
const calls = []
const asrCalls = []
const ollamaCalls = []
const fakeTranscripts = [
  '第一段：有氧呼吸的主要场所是线粒体。',
  '第二段：第一阶段在细胞质基质中进行。',
  '第三段：第三阶段在线粒体内膜上进行，合成大量ATP。',
  '第四段：最后补充，第三阶段释放大量能量。',
]
let asrDelayMs = 25
let failNextAsr = false
let asrSuccessCount = 0
let ollamaDelayMs = 25
let badNextOllama = false
let badNextCloud = false
let badNextStudy = false
let formalNextMode = 'normal'
let formalDelayMs = 0
let formalLastError = ''
let asrOverrideText = null
let unexpectedRealFetch = 0
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  unexpectedRealFetch += 1
  throw new Error('unexpected real network fetch from classroom backend: ' + String(url).slice(0, 120))
}
const logLines = []
const speechController = {
  async transcribe(options, signal) {
    const wav = Buffer.from(options.audioBase64, 'base64')
    const info = {
      options: { providerId: options.providerId, language: options.language },
      bytes: wav.length,
      riff: wav.toString('ascii', 0, 4),
      wave: wav.toString('ascii', 8, 12),
      fmt: wav.readUInt32LE(16),
      format: wav.readUInt16LE(20),
      channels: wav.readUInt16LE(22),
      sampleRate: wav.readUInt32LE(24),
      bits: wav.readUInt16LE(34),
      dataTag: wav.toString('ascii', 36, 40),
      dataBytes: wav.readUInt32LE(40),
      totalBytes: wav.readUInt32LE(4) + 8,
    }
    asrCalls.push(info)
    await wait(asrDelayMs)
    if (signal?.aborted) throw signal.reason || new Error('aborted')
    if (failNextAsr) { failNextAsr = false; throw new Error('mock cloud ASR outage') }
    const text = asrOverrideText ?? fakeTranscripts[asrSuccessCount++ % fakeTranscripts.length]
    return { text, audioSeconds: 1, inferenceSeconds: 0.03 }
  },
}

const manualOps = [
  { op: 'rename', id: 'm1', label: '线粒体（主要场所）' },
  { op: 'add', id: 'tmpA', parent: 'root', label: '第三阶段' },
  { op: 'add', id: 'tmpB', parent: 'tmpA', label: '线粒体内膜' },
  { op: 'move', id: 'm2', parent: 'tmpA' },
]
async function fakeOllamaFetch(url, init) {
  const body = JSON.parse(init.body)
  ollamaCalls.push({ url: String(url), ...body })
  await wait(ollamaDelayMs)
  if (init.signal?.aborted) throw new Error('aborted')
  let content
  const prompt = body.messages[1].content
  if (badNextOllama) {
    badNextOllama = false
    content = '这不是一个合法的 JSON 修改列表。'
  } else if (body.model === 'qwen3.5:4b') {
    content = JSON.stringify({ ops: manualOps })
  } else if (prompt.includes('第四段：')) {
    content = JSON.stringify({ ops: [{ op: 'add', id: 'last', parent: 'root', label: '释放大量能量' }] })
  } else if (prompt.includes('第三段：')) {
    content = JSON.stringify({ ops: [{ op: 'add', id: 'stage3', parent: 'root', label: '第三阶段' }] })
  } else if (prompt.includes('第二段：')) {
    content = JSON.stringify({ ops: [{ op: 'add', id: 'matrix', parent: 'root', label: '细胞质基质' }] })
  } else if (prompt.includes('第一段：')) {
    content = JSON.stringify({ ops: [
      { op: 'add', id: 'mito', parent: 'root', label: '线粒体' },
    ] })
  } else {
    content = JSON.stringify({ ops: [] })
  }
  return {
    ok: true, status: 200,
    text: async () => JSON.stringify({
      message: { role: 'assistant', content }, done_reason: 'stop',
      eval_count: 18, prompt_eval_count: 44,
    }),
  }
}

const ctx = {
  logger: {
    info: message => logLines.push(String(message)),
    warn: message => logLines.push(String(message)),
    error: message => logLines.push(String(message)),
  },
  effect(effect) {
    const dispose = effect()
    if (typeof dispose === 'function') disposers.push(dispose)
  },
  get(name) { return name === 'speechController' ? speechController : undefined },
  webServer: {
    register(route) { routes.set(route.path, route); return () => routes.delete(route.path) },
    getOrigin() { return 'http://127.0.0.1:59999' },
  },
  llm: {
    stream(options) {
      const prompt = options.messages[0].content[0].text
      const isQA = options.maxTokens === 3000
      const isMap = options.maxTokens === 4000
      const isStudy = options.maxTokens === 2800
      const isLearning = options.maxTokens === 16000
      const kind = isLearning ? 'learning' : isQA ? 'qa' : isMap ? 'mindmap' : isStudy ? 'study' : 'summary'
      calls.push({ ...options, kind })
      const learningMode = formalNextMode
      const learningDelay = formalDelayMs
      return (async function* () {
        await wait(isLearning ? learningDelay : 30)
        if (options.signal?.aborted) {
          yield { type: 'finish', reason: { kind: 'aborted' } }
          return
        }
        let text
        if (isLearning) {
          const transcriptSection = prompt.split('【完整转写】').pop() || ''
          const evidence = []
          for (const line of transcriptSection.split('\n')) {
            const match = /^\[[^\]\n]*\|\s*([^\]\n]+)\]\s/.exec(line)
            if (match) evidence.push(match[1].trim())
          }
          let review = makeFormalReview(evidence)
          if (learningMode === 'badJson') text = '这不是一个完整合法的正式复习版 JSON。'
          else if (learningMode === 'badRef') {
            review.keyPoints[0].evidenceIds = ['invented-segment']
            text = JSON.stringify(review)
          } else if (learningMode === 'tooFew') {
            review.keyPoints = [review.keyPoints[0]]
            review.quiz = [review.quiz[0]]
            text = JSON.stringify(review)
          } else if (learningMode === 'invalidMap') {
            review.mapSkeleton[1].relation = '随便写的关系'
            text = JSON.stringify(review)
          } else if (learningMode === 'truncated') {
            text = JSON.stringify(review).slice(0, -30)
          } else if (learningMode === 'fenced') {
            text = '```json\n' + JSON.stringify(review) + '\n```'
          } else {
            text = JSON.stringify(review)
          }
        } else if (isStudy) {
          if (badNextStudy) {
            badNextStudy = false
            text = '这不是一个合法的复习卡 JSON。'
          } else text = JSON.stringify(fakeStudyCard)
        } else if (isQA) text = '模拟回答：第一阶段在细胞质基质中进行。'
        else if (isMap) {
          if (badNextCloud) {
            badNextCloud = false
            text = '这不是一个合法的 JSON 导图。'
          } else text = JSON.stringify({ ops: manualOps })
        } else text = `## 本节主线\n模拟滚动笔记第 ${calls.filter(c => c.kind === 'summary').length} 版。\n\n上下文：${prompt.includes('第三阶段') ? '已到第三阶段' : prompt.includes('第二阶段') ? '已到第二阶段' : '已到第一阶段'}`
        yield { type: 'text-delta', text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  },
}

async function request(routePath, method = 'GET', body) {
  const route = routes.get(routePath.split('?')[0])
  if (!route) throw new Error('route missing: ' + routePath)
  const req = new PassThrough()
  req.method = method
  req.url = routePath
  req.headers = { host: '127.0.0.1:59999' }
  const result = { status: null, headers: {}, json: null, raw: '' }
  const res = {
    writeHead(status, headers) { result.status = status; if (headers) result.headers = headers },
    end(text) { result.raw = text || ''; try { result.json = JSON.parse(result.raw) } catch {} },
  }
  const pending = route.handler(req, res)
  if (body !== undefined) req.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
  else req.end()
  await pending
  return result
}
const state = async () => (await request('/api/classroom/state')).json
const pcmBase64 = seconds => Buffer.alloc(Math.round(16000 * seconds) * 2).toString('base64')
let r
let openedUrls = []
const appConfig = {
  dataDir, provider: 'test', model: 'fake-cloud',
  summaryIntervalMs: 5000, mindmapIntervalMs: 500, mindmapCooldownMs: 60,
  mindmapAutoMaxSegments: 2, mindmapManualMaxSegments: 2, mindmapAutoMaxChars: 500, mindmapManualMaxChars: 500,
  mindmapMaxOps: 8, mindmapMaxTokens: 600, mindmapTimeoutMs: 2000, mindmapMaxDepth: 4, maxMindmapNodes: 20,
  mindmapAutoModel: 'qwen3.5:2b', mindmapManualMaxTokens: 4000,
  ollamaUrl: 'http://127.0.0.1:11434', ollamaFetch: fakeOllamaFetch,
  speechProvider: 'deepseek-asr', speechLanguage: 'zh',
  asrTimeoutMs: 2000, maxAudioChunkSeconds: 30, enableMeetilyBridge: false,
  finalizeGraceMs: 1000, bootstrapExisting: false,
  openExternal: async url => { openedUrls.push(url) },
}

try {
  const app = apply(ctx, appConfig)
  await wait(1380) // allow the one-shot speech capability setup in start() to finish
  let st = await state()
  check(st.ok === true && st.cloud && st.cloud.recording === false && st.summary.text === '', 'starts idle with cloud state')
  check(st.mindmap.status === 'idle' && st.mindmap.nodes.length === 0 && st.mindmapIntervalSec === 1 && st.mindmap.pendingSegments === 0, 'mind map starts empty with its interval and pending count')
  r = await request('/api/classroom/mindmap-view', 'GET')
  check(r.status === 200 && /text\/html/.test(r.headers['Content-Type']) && r.raw.includes('课堂实时思维导图'), 'standalone mind-map page is served by the host')
  check(r.raw.includes('拖拽平移') && r.raw.includes("addEventListener('wheel'") && r.raw.includes("addEventListener('pointerdown'") && r.raw.includes('zoomAt('), 'standalone view includes pointer drag panning and cursor-anchored wheel zoom')
  check(r.raw.includes('★ 重点') && r.raw.includes('? 待复习') && r.raw.includes('/api/classroom/mindmap/mark') && r.raw.includes('aria-pressed') && r.raw.includes('node-badge'), 'standalone view renders persistent important and review marks with toggle controls')
  r = await request('/api/classroom/mindmap/open', 'POST', {})
  const openedUrl = new URL(openedUrls[0] || 'http://127.0.0.1/')
  const viewToken = openedUrl.searchParams.get('viewToken') || ''
  check(r.status === 200 && r.json.ok === true && r.json.opened === true && openedUrls.length === 1 && openedUrl.origin === 'http://127.0.0.1:59999' && openedUrl.pathname === '/api/classroom/mindmap-view' && viewToken.length >= 24, 'host opens a standalone mind-map window with an ephemeral view token')
  const viewRoute = routes.get('/api/classroom/mindmap-view')
  const mapStateRoute = routes.get('/api/classroom/mindmap-state')
  check(viewRoute.auth({ url: new URL(openedUrls[0]) }) === 'anonymous' && viewRoute.auth({ url: new URL('http://127.0.0.1:59999/api/classroom/mindmap-view') }) === 'required' && mapStateRoute.auth({ url: new URL(openedUrls[0]) }) === 'anonymous' && mapStateRoute.auth({ url: new URL('http://127.0.0.1:59999/api/classroom/mindmap-state'), headers: {} }) === 'required', 'standalone view accepts only its ephemeral token or normal authenticated DSH session')
  r = await request('/api/classroom/mindmap-state?viewToken=' + encodeURIComponent(viewToken))
  check(r.status === 200 && r.json.ok === true && r.json.meetily.transcriptCount === 0 && r.json.mindmap && r.json.summary === undefined && r.json.meetily.transcript === undefined, 'standalone view receives a slim state without transcript or QA content')
  r = await request('/api/classroom/workspace/open', 'POST', {})
  const workspaceUrl = new URL(openedUrls[1] || 'http://127.0.0.1/')
  check(r.status === 200 && r.json.ok === true && r.json.opened === true && openedUrls.length === 2 && workspaceUrl.pathname === '/api/classroom/workspace' && workspaceUrl.searchParams.get('viewToken') === viewToken, 'host opens the fused workspace with the same ephemeral local view credential')
  const workspaceRoute = routes.get('/api/classroom/workspace')
  check(workspaceRoute.auth({ url: workspaceUrl }) === 'anonymous' && workspaceRoute.auth({ url: new URL('http://127.0.0.1:59999/api/classroom/workspace') }) === 'required', 'fused workspace page requires either its ephemeral token or a normal DSH session')
  r = await request('/api/classroom/workspace?viewToken=' + encodeURIComponent(viewToken))
  check(r.status === 200 && /text\/html/.test(r.headers['Content-Type']) && r.raw.includes('课堂助教 · 总结与思维导图') && r.raw.includes('我的课堂') && r.raw.includes('学习复习') && r.raw.includes('reviewTab') && r.raw.includes('向助教追问') && r.raw.includes('开始听课'), 'fused workspace serves the single-window dated library, formal review, summary, Q&A, recording and mind-map layout')
  check(r.raw.includes('拖动平移 · 滚轮缩放 · 点节点定位 · 悬停标重点/待复习') && r.raw.includes("addEventListener('wheel'") && r.raw.includes("addEventListener('pointerdown'") && r.raw.includes('selectMapNode') && r.raw.includes('selectBlock') && r.raw.includes('bestTranscriptSegment'), 'workspace map supports cursor-anchored wheel zoom, drag panning, summary linkage and transcript evidence matching')
  check(r.raw.includes('★ 重点') && r.raw.includes('? 待复习') && r.raw.includes('/api/classroom/mindmap/mark') && r.raw.includes('origin.hidden = false') && r.raw.includes('立即更新笔记') && r.raw.includes('课堂问答'), 'workspace exposes persistent learning marks, linked original-transcript drawer, cloud note update and in-pane Q&A')
  r = await request('/api/classroom/workspace/library?viewToken=' + encodeURIComponent(viewToken))
  check(r.status === 200 && r.json.ok === true && Array.isArray(r.json.items) && r.json.items.length === 0 && r.json.current === (await state()).meetily.meetingId, 'empty dated library is returned without inventing saved lectures')
  r = await request('/api/classroom/mindmap', 'POST', {})
  check(r.status === 400 && r.json.ok === false && r.json.started === false, 'manual mind map waits for a transcript')

  r = await request('/api/classroom/record/start', 'POST', {})
  check(r.status === 202 && r.json.ok === true && r.json.state.cloud.recording === true, 'start recording switches to cloud-mic state')
  st = await state()
  check(st.meetily.source === 'cloud-mic' && st.meetily.recordingActive === true && st.meetily.chars === 0, 'new lecture starts with an empty transcript')
  check(/^课堂录音 /.test(st.meetily.title), 'recording gets a timestamped title')
  check(st.mindmap.status === 'idle' && st.mindmap.nodes.length === 0 && st.mindmap.nextRunAt === null, 'new lecture starts with an empty mind map')

  r = await request('/api/classroom/record/start', 'POST', {})
  check(r.status === 200 && r.json.started === false && (await state()).meetily.meetingId === st.meetily.meetingId, 'double start is idempotent')
  r = await request('/api/classroom/audio', 'POST', { chunkId: 'bad', pcmBase64: 'not@base64!' })
  check(r.status === 400 && r.json.ok === false, 'invalid audio payload is rejected')
  r = await request('/api/classroom/summary', 'POST', {})
  check(r.status === 400 && r.json.started === false, 'summary waits until a transcript exists')

  r = await request('/api/classroom/audio', 'POST', { chunkId: 'c1', pcmBase64: pcmBase64(1) })
  check(r.status === 200 && r.json.ok === true && r.json.transcript.text === fakeTranscripts[0], 'first cloud ASR chunk returns a transcript')
  check(asrCalls.length === 1 && asrCalls[0].options.providerId === 'deepseek-asr' && asrCalls[0].options.language === 'zh', 'configured cloud provider and language reach speech controller')
  check(asrCalls[0].riff === 'RIFF' && asrCalls[0].wave === 'WAVE' && asrCalls[0].fmt === 16 && asrCalls[0].format === 1 && asrCalls[0].channels === 1 && asrCalls[0].sampleRate === 16000 && asrCalls[0].bits === 16 && asrCalls[0].dataTag === 'data' && asrCalls[0].dataBytes === 32000 && asrCalls[0].totalBytes === asrCalls[0].bytes, 'host builds canonical 44-byte PCM16 WAV from browser PCM')
  st = await state()
  check(st.meetily.transcript.length === 1 && st.cloud.audioSeconds === 1 && st.meetily.chars === fakeTranscripts[0].length, 'first transcript and audio cursor are visible in state')
  check(st.mindmap.status === 'idle' && st.mindmap.pendingSegments === 1 && st.mindmap.nextRunAt > st.now && ollamaCalls.length === 0, 'first transcript schedules a cooled local update instead of calling a model immediately')
  const lectureId = st.meetily.meetingId
  await until(async () => (await state()).mindmap.status === 'done' && (await state()).mindmap.cursor === 1, 'first local incremental mind map completes')
  st = await state()
  check(ollamaCalls.length === 1 && ollamaCalls[0].model === 'qwen3.5:2b' && ollamaCalls[0].think === false && ollamaCalls[0].stream === false && ollamaCalls[0].url === 'http://127.0.0.1:11434/api/chat', 'automatic map calls local qwen3.5:2b via Ollama with thinking disabled')
  check(ollamaCalls[0].format?.properties?.ops?.type === 'array' && ollamaCalls[0].options.num_ctx === 8192 && ollamaCalls[0].options.num_thread === 4 && ollamaCalls[0].options.num_predict === 600 && ollamaCalls[0].keep_alive === '2m', 'Ollama request pins structured JSON schema and bounded local inference options')
  check(ollamaCalls[0].messages[1].content.includes('只整理') && ollamaCalls[0].messages[1].content.includes(fakeTranscripts[0]) && ollamaCalls[0].messages[1].content.includes('{"ops":['), 'automatic local map prompt contains only the new transcript and incremental ops contract')
  check(st.mindmap.trigger === 'auto' && st.mindmap.model === 'ollama/qwen3.5:2b' && st.mindmap.cursor === 1 && st.mindmap.nodes.length === 2 && st.mindmap.nodes.some(n => n.id === 'root' && n.label === '本课') && st.mindmap.nodes.some(n => n.id === 'm1' && n.parent === 'root' && n.label === '线粒体'), 'automatic local map keeps a fixed root and adds a lecture-grounded child with a stable id')
  check(st.mindmap.lastRun?.added === 1 && st.mindmap.lastRun?.renamed === 0 && st.mindmap.lastRun?.evalCount === 18 && st.mindmap.nextRunAt > st.mindmap.updatedAt, 'last map run records changed nodes, local counters and next budget window')
  check(calls.length === 0, 'local mind-map update makes no DeepSeek cloud model call')

  r = await request('/api/classroom/audio', 'POST', { chunkId: 'c1', pcmBase64: pcmBase64(1) })
  check(r.status === 200 && r.json.duplicate === true && asrCalls.length === 1 && ollamaCalls.length === 1, 'duplicate audio is answered without calling ASR or the local map again')
  st = await state()
  check(st.meetily.transcript.length === 1 && st.cloud.processedChunks === 1, 'duplicate does not duplicate transcript or change audio cursor')

  await wait(Math.max(0, st.mindmap.nextRunAt - Date.now()) + 20)
  r = await request('/api/classroom/audio', 'POST', { chunkId: 'c2', pcmBase64: pcmBase64(2) })
  check(r.status === 200 && r.json.ok === true, 'second chunk accepted')
  await until(async () => { const s = await state(); return s.mindmap.status === 'done' && s.mindmap.cursor === 2 }, 'second local incremental map completes')
  st = await state()
  check(st.meetily.transcript.length === 2 && st.meetily.transcript[1].start === 1 && st.meetily.transcript[1].end === 3 && st.cloud.audioSeconds === 3, 'second transcript carries contiguous audio timing')
  check(ollamaCalls.length === 2 && ollamaCalls[1].messages[1].content.includes(fakeTranscripts[1]) && !ollamaCalls[1].messages[1].content.includes(fakeTranscripts[0]), 'next local update sends only the new transcript delta plus the existing graph')
  check(st.mindmap.cursor === 2 && st.mindmap.nodes.some(n => n.id === 'm1' && n.label === '线粒体') && st.mindmap.nodes.some(n => n.id === 'm2' && n.label === '细胞质基质'), 'rolling local map retains earlier node ids and appends the new concept')

  r = await request('/api/classroom/mindmap/mark?viewToken=' + encodeURIComponent(viewToken), 'POST', { id: 'm1', mark: 'important', active: true })
  check(r.status === 200 && r.json.state.mindmap.marks.m1.important === true, 'a knowledge node can be marked as important')
  r = await request('/api/classroom/mindmap/mark?viewToken=' + encodeURIComponent(viewToken), 'POST', { id: 'm2', mark: 'unfamiliar', active: true })
  check(r.status === 200 && r.json.state.mindmap.marks.m2.unfamiliar === true, 'a knowledge node can be marked for later review')
  r = await request('/api/classroom/mindmap/mark?viewToken=' + encodeURIComponent(viewToken), 'POST', { id: 'missing', mark: 'important', active: true })
  check(r.status === 404 && r.json.ok === false && (await request('/api/classroom/mindmap/mark?viewToken=' + encodeURIComponent(viewToken), 'POST', { id: 'm1', mark: 'wrong', active: true })).status === 400, 'unknown node and invalid mark are rejected')

  r = await request('/api/classroom/audio', 'POST', { chunkId: 'c3', pcmBase64: pcmBase64(1) })
  check(r.status === 200 && r.json.ok === true, 'third chunk accepted while its local map update is pending')
  st = await state()
  check(st.meetily.transcript.length === 3 && st.meetily.transcript[2].start === 3 && st.mindmap.pendingSegments === 1 && ollamaCalls.length === 2, 'third transcript advances timeline without being included in the previous local map')
  badNextCloud = true
  r = await request('/api/classroom/mindmap?viewToken=' + encodeURIComponent(viewToken), 'POST', {})
  check(r.status === 202 && r.json.started === true && r.json.state.mindmap.trigger === 'manual' && r.json.state.mindmap.backend === 'cloud' && r.json.state.mindmap.model === 'test/fake-cloud', 'manual map action starts immediately with a cloud 4B review')
  await until(async () => (await state()).mindmap.status === 'error', 'malformed cloud review output is reported')
  st = await state()
  const firstReview = calls.filter(c => c.kind === 'mindmap')[0]
  check(st.mindmap.nodes.length === 3 && st.mindmap.cursor === 2 && st.mindmap.error.includes('不是可解析的 JSON') && st.mindmap.marks.m1.important && st.mindmap.marks.m2.unfamiliar, 'malformed cloud review keeps the previous map, pending delta and marks')
  check(firstReview?.maxTokens === 4000 && firstReview?.provider === 'test' && firstReview?.model === 'fake-cloud' && fakeTranscripts.slice(0, 3).every(t => firstReview.messages[0].content[0].text.includes(t)), 'manual review sends all transcribed context to the configured cloud 4B route for a full diagram audit')
  check(ollamaCalls.length === 2, 'manual cloud review does not run the automatic local model')
  r = await request('/api/classroom/mindmap?viewToken=' + encodeURIComponent(viewToken), 'POST', {})
  check(r.status === 202 && r.json.started === true, 'manual cloud review can retry after an error')
  await until(async () => { const s = await state(); return s.mindmap.status === 'done' && s.mindmap.trigger === 'manual' && s.mindmap.cursor === 3 }, 'manual cloud review completes')
  st = await state()
  const manualCalls = calls.filter(c => c.kind === 'mindmap')
  check(manualCalls.length === 2 && manualCalls[1].maxTokens === 4000 && st.mindmap.backend === 'cloud' && st.mindmap.model === 'test/fake-cloud' && ollamaCalls.length === 2, 'manual review success stays on the cloud route rather than replacing it with local 4B')
  check(st.mindmap.nodes.length === 5 && st.mindmap.nodes.find(n => n.id === 'm1').label === '线粒体（主要场所）' && st.mindmap.nodes.find(n => n.id === 'm2').parent === 'm3' && st.mindmap.nodes.filter(n => n.label === '第三阶段' || n.label === '线粒体内膜').length === 2, 'manual update applies validated rename, move and alias-based additions to the existing graph')
  check(st.mindmap.error === null && st.mindmap.lastRun?.added === 2 && st.mindmap.lastRun?.renamed === 1 && st.mindmap.lastRun?.moved === 1 && st.mindmap.lastRun?.backend === 'cloud' && st.mindmap.marks.m1.important === true && st.mindmap.marks.m2.unfamiliar === true, 'manual review records changed nodes and cloud backend while preserving marks across rename and move')
  check(st.mindmap.history.length === 6 && st.mindmap.history.some(x => x.op === 'rename' && x.id === 'm1') && st.mindmap.history.some(x => x.op === 'move' && x.id === 'm2'), 'node-level change history is retained for inspecting what changed')
  check(calls.filter(c => c.kind === 'mindmap').length === 2 && ollamaCalls.every(x => x.model === 'qwen3.5:2b') && ollamaCalls.filter(c => c.think === false).length === 2, 'only explicit manual reviews use cloud; every automatic map call remains local 2B with thinking disabled')
  const revAfterTwo = st.rev

  r = await request('/api/classroom/summary', 'POST', {})
  check(r.status === 202 && r.json.started === true, 'manual rolling note accepted during recording')
  await until(async () => (await state()).summary.status === 'done', 'manual summary completes')
  st = await state()
  const firstSummaryCall = calls.find(c => c.kind === 'summary')
  check(st.summary.text.includes('第 1 版') && firstSummaryCall.provider === 'test' && firstSummaryCall.model === 'fake-cloud', 'summary uses configured cloud model and latest transcript')
  check(st.rev > revAfterTwo && st.qa.length === 0, 'state revision advances and Q&A starts empty')

  r = await request('/api/classroom/ask', 'POST', { question: '老师刚才说第一阶段在哪里进行？' })
  check(r.status === 202 && r.json.accepted === true, 'question accepted while cloud recording is active')
  await until(async () => (await state()).qa[0]?.status === 'done', 'answer completes')
  st = await state()
  const qaCall = calls.find(c => c.kind === 'qa')
  const qaPrompt = qaCall.messages.flatMap(m => m.content || []).map(c => c.text || '').join('\n')
  check(st.qa[0].answer.includes('细胞质基质') && qaCall.maxTokens === 3000 && qaPrompt.includes('细胞质基质') && qaPrompt.includes('线粒体'), 'answer is grounded in the growing lecture context')

  r = await request('/api/classroom/audio', 'POST', { chunkId: 'c4', pcmBase64: pcmBase64(1) })
  check(r.status === 200 && r.json.ok === true, 'last chunk accepted before stopping')
  st = await state()
  check(st.meetily.transcript.length === 4 && st.mindmap.pendingSegments === 1 && st.mindmap.nodes.length === 5, 'last chunk remains pending for final automatic local update')
  const revBeforeStop = st.rev
  r = await request('/api/classroom/record/stop', 'POST', {})
  check(r.status === 200 && r.json.stopped === true && r.json.state.cloud.recording === false, 'stop ends cloud recording')
  check(r.json.state.rev >= revBeforeStop, 'state revision remains monotonic at stop')
  await until(async () => { const s = await state(); return s.cloud.finalizing === false && s.summary.status === 'done' && s.summary.text.includes('第 2 版') }, 'final cloud summary completes after stop')
  await until(async () => { const s = await state(); return s.mindmap.status === 'done' && s.mindmap.cursor === 4 && s.mindmap.trigger === 'final' }, 'final local incremental map completes after stop')
  st = await state()
  check(st.meetily.recordingActive === false && st.meetily.transcript.length === 4 && st.summary.text.includes('第 2 版') && st.qa.length === 1, 'final notes include last chunk and preserve Q&A')
  const summaryCalls = calls.filter(c => c.kind === 'summary')
  check(summaryCalls.length === 2 && summaryCalls[1].maxTokens === 6000, 'stop triggers exactly one cloud final-summary call')
  check(ollamaCalls.length === 3 && ollamaCalls[2].model === 'qwen3.5:2b' && ollamaCalls[2].messages[1].content.includes(fakeTranscripts[3]) && !ollamaCalls[2].messages[1].content.includes(fakeTranscripts[2]) && st.mindmap.nodes.length === 6 && st.mindmap.nodes.some(n => n.id === 'm5' && n.label.includes('能量')), 'stop uses cooled local 2B model to process only the final pending delta')
  check(st.mindmap.nodes.some(n => n.id === 'm1' && n.label === '线粒体（主要场所）') && st.mindmap.nodes.some(n => n.id === 'm2' && n.parent === 'm3') && st.mindmap.marks.m1.important && st.mindmap.marks.m2.unfamiliar, 'final local update preserves stable nodes, structure and user marks')
  const ollamaCallsAtStop = ollamaCalls.length
  check(st.meetily.meetingId === lectureId, 'same lecture id survives stop/finalization')
  const saved = path.join(dataDir, 'sessions', lectureId + '.json')
  check(fs.existsSync(saved), 'completed lecture is persisted locally')
  const savedData = JSON.parse(fs.readFileSync(saved, 'utf8'))
  check(savedData.version === 2 && savedData.transcripts.length === 4 && savedData.qa.length === 1 && savedData.summary.text.includes('第 2 版') && savedData.mindmap.nodes.length === 6 && savedData.mindmap.cursor === 4 && savedData.mindmap.trigger === 'final', 'persisted session contains transcript, cloud summary, Q&A and incremental map cursor')
  check(savedData.mindmap.nextNodeSeq === 6 && savedData.mindmap.marks.m1.important && savedData.mindmap.marks.m2.unfamiliar && savedData.mindmap.history.length === 7 && savedData.mindmap.lastRun?.trigger === 'final', 'persisted map includes stable id counter, node marks, history and last-run audit')
  r = await request('/api/classroom/workspace/library?viewToken=' + encodeURIComponent(viewToken))
  check(r.status === 200 && r.json.items.length === 1 && r.json.items[0].id === lectureId && r.json.items[0].nodes === 5 && r.json.items[0].marked === 2 && r.json.items[0].summaryChars === savedData.summary.text.length && r.json.items[0].current === true, 'dated library summarizes saved lecture duration, nodes, marks and summary without exposing transcript text')
  r = await request('/api/classroom/workspace/select?viewToken=' + encodeURIComponent(viewToken), 'POST', { meetingId: lectureId })
  check(r.status === 200 && r.json.selected === lectureId && r.json.state.mindmap.marks.m1.important && r.json.state.mindmap.marks.m2.unfamiliar && r.json.state.qa.length === 1 && r.json.state.summary.text.includes('第 2 版'), 'switching from the library to the current lecture returns its full summary, Q&A, map and marks without changing them')
  r = await request('/api/classroom/workspace/select?viewToken=' + encodeURIComponent(viewToken), 'POST', { meetingId: 'cloud-not-a-real-lecture' })
  check(r.status === 404 && r.json.ok === false, 'selecting an unknown library entry is harmless')

  // Formal learning layer: strict full-lesson generation, local full-text
  // search, manual review edits/version history and legacy compatibility.
  const formalCallsBefore = calls.filter(c => c.kind === 'learning').length
  formalNextMode = 'badJson'
  r = await request('/api/classroom/learning/generate?viewToken=' + encodeURIComponent(viewToken), 'POST', {})
  check(r.status === 202 && r.json.started === true && r.json.state.learningBusy === true && r.json.state.learningRun?.runId === r.json.runId && r.json.state.learning.status === 'running' && r.json.state.studyBusy === false, 'formal generation starts as an asynchronously tracked current-lecture job')
  await until(async () => (await state()).learning.status === 'error', 'malformed formal review is reported')
  st = await state()
  check(st.learningBusy === false && st.learning.review === null && st.learning.versions.length === 0 && st.learning.mapNodes.length === 0 && /JSON/.test(st.learning.error) && st.learning.error.includes('上一版保持不变'), 'malformed formal JSON is rejected without replacing the current review or map')
  check(calls.filter(c => c.kind === 'learning').length === formalCallsBefore + 1 && st.study.status === 'idle' && st.study.quiz.length === 0, 'rejected JSON does not fall back to an old minute card or hide the error')

  formalNextMode = 'normal'
  r = await request('/api/classroom/study/generate?viewToken=' + encodeURIComponent(viewToken), 'POST', {})
  check(r.status === 202 && r.json.started === true, 'the legacy study/generate alias starts the same formal job after a validation error')
  await until(async () => { const s = await state(); return s.learning.status === 'done' && !s.learningBusy }, 'formal review completes')
  st = await state()
  const formalCalls = calls.filter(c => c.kind === 'learning')
  const formalCall = formalCalls.at(-1)
  const formalPrompt = formalCall.messages[0].content[0].text
  const firstVersionId = st.learning.reviewVersionId
  check(formalCalls.length === formalCallsBefore + 2 && formalCalls.every(c => c.maxTokens === 16000 && c.provider === 'test') && formalCall.messages[0].content[0].text.includes('"mapSkeleton"'), 'failed and successful formal calls stay on the configured cloud route with the strict JSON contract')
  check(st.learning.status === 'done' && st.learning.error === null && st.learning.generatedAt > 0 && st.learning.model === 'test/fake-cloud' && st.learning.reviewVersionId === firstVersionId && st.learning.activeReviewId === firstVersionId, 'successful formal generation publishes current review metadata and its active version')
  check(st.learning.review.keyPoints.length === 2 && st.learning.review.quiz.length === 2 && st.learning.review.details.length === 2 && st.learning.review.quiz[0].question !== st.learning.review.quiz[0].answer && st.learning.review.quiz[0].answer === '细胞质基质' && st.learning.review.examples[1].kind === 'pitfall', 'formal review persists structured conclusion, key points, comparisons, examples, separate quiz question and answer, keywords, details and uncertainties')
  check(st.learning.mapNodes.length === 3 && st.learning.mapNodes[0].id === 'root' && st.learning.mapNodes[0].parent === null && st.learning.mapNodes.find(n => n.label === '三个阶段')?.relation === '包括' && st.learning.mapSource === 'model', 'formal success atomically publishes the short model map with validated relations')
  check(st.learning.versions.length === 1 && st.learning.versions[0].id === firstVersionId && st.learning.versions[0].kind === 'model' && st.learning.versions[0].active === true && st.learning.versions[0].counts.details === 2, 'formal version metadata is exposed without embedding full history in state polling')
  check(st.learning.versions.every(v => v.artifact === undefined) && st.learning.revisions.every(rev => rev.before === undefined && rev.after === undefined) && Array.isArray(st.learningRevisions) && !('versions' in st.study), 'publicState learning avoids shipping full version artifacts or long revision bodies')
  check(fakeTranscripts.every(text => formalPrompt.includes(text)) && formalPrompt.includes('【本课标题】') && formalPrompt.includes(st.summary.text) && formalPrompt.includes('【当前原始导图') && formalPrompt.includes('【当前正式复习版') && formalPrompt.includes('人工保护项与术语表'), 'formal prompt contains all transcript text plus the current lecture title, summary, raw map, previous review and protection section')
  check(st.learning.inputCoverage.mode === 'full' && st.learning.inputCoverage.truncated === false && st.learning.inputCoverage.transcriptChars === fakeTranscripts.reduce((n, text) => n + text.length, 0) && st.learning.inputCoverage.transcriptSegments === 4 && st.learning.inputFingerprint?.length === 64, 'full-coverage metadata records all transcript characters with a SHA-256 input fingerprint')

  const beforeSearchCalls = calls.length
  r = await request('/api/classroom/study/search?viewToken=' + encodeURIComponent(viewToken) + '&q=' + encodeURIComponent('第三阶段'), 'GET')
  check(r.status === 200 && r.json.ok === true && r.json.items.length === 1 && r.json.items[0].id === lectureId && r.json.items[0].matches.some(m => m.where === 'summary') && r.json.items[0].matches.some(m => m.where === 'mindmap') && r.json.items[0].matches.some(m => m.where === 'transcript' && m.time) && r.json.items[0].matches.some(m => m.where === 'review-keypoint' && m.itemId === 'kp2' && m.reviewVersionId === firstVersionId), 'local AND search returns saved summary, map, timestamped transcript and formal review snippets together')
  r = await request('/api/classroom/study/search?viewToken=' + encodeURIComponent(viewToken) + '&q=' + encodeURIComponent('完全不存在词'), 'GET')
  check(r.status === 200 && r.json.items.length === 0 && calls.length === beforeSearchCalls && r.json.index?.queries === 1, 'local search never calls a model and invents no hits')
  const formalSearchCases = [
    ['review-conclusion', '有氧呼吸的主要场所是线粒体，分为三个阶段', null],
    ['review-comparison', '两者是不同场所', 'cmp1'],
    ['review-example', '贯穿三个阶段', 'ex1'],
    ['review-quiz', '合成大量ATP主要与哪一阶段有关', 'q2'],
    ['review-detail', '第一阶段在细胞质基质中进行', 'd1'],
    ['review-keyword', '关键词暗号alpha', null],
    ['review-uncertainty', '听不清暗号beta', 'u1'],
    ['review-focus', '为什么第三阶段在线粒体内膜', 'fq1'],
    ['review-emphasis', '不要混淆细胞质基质与线粒体基质', 'em1'],
  ]
  for (const [where, query, itemId] of formalSearchCases) {
    r = await request('/api/classroom/study/search?viewToken=' + encodeURIComponent(viewToken) + '&q=' + encodeURIComponent(query), 'GET')
    const hit = r.json?.items?.find(item => item.id === lectureId)?.matches?.find(match => match.where === where && (itemId === null || match.itemId === itemId))
    check(r.status === 200 && hit && hit.kind === where && typeof hit.text === 'string' && hit.text.length > 0 && hit.reviewVersionId === firstVersionId, `local search finds formal ${where} content`)
  }
  check(calls.length === beforeSearchCalls && unexpectedRealFetch === 0 && !logLines.some(line => line.includes('关键词暗号alpha') || line.includes('听不清暗号beta')), 'search indexes formal content locally without model calls, outbound fetch, or logging query words')
  const originalSummary = st.summary.text
  r = await request('/api/classroom/edit?viewToken=' + encodeURIComponent(viewToken), 'POST', { kind: 'title', text: '有氧呼吸（人工修订标题）' })
  check(r.status === 200 && r.json.changed === true && r.json.state.mindmap.title === '有氧呼吸（人工修订标题）' && r.json.state.meetily.title.startsWith('课堂录音'), 'manual title edit updates the visible lecture title while retaining original recording metadata')
  r = await request('/api/classroom/edit?viewToken=' + encodeURIComponent(viewToken), 'POST', { kind: 'summary', text: '## 本节主线\n人工修订稿：有氧呼吸三个阶段。\n\n## 展开看详细解释\n保留的原始细节。' })
  check(r.status === 200 && r.json.state.summary.text.includes('人工修订稿') && r.json.state.summary.trigger === 'manual-edit' && r.json.state.revisions[1]?.kind === 'summary' && r.json.state.revisions[1].before === originalSummary && r.json.state.revisions[1].after.includes('人工修订稿'), 'manual summary edit records both the model original and the edited version')
  r = await request('/api/classroom/edit?viewToken=' + encodeURIComponent(viewToken), 'POST', { kind: 'node', id: 'm1', text: '线粒体（已人工核对）' })
  check(r.status === 200 && r.json.state.mindmap.nodes.find(n => n.id === 'm1').label === '线粒体（已人工核对）' && r.json.state.mindmap.marks.m1.important && r.json.state.revisions[2]?.before === '线粒体（主要场所）' && r.json.state.revisions[2]?.after === '线粒体（已人工核对）', 'manual node rename records the old and new labels while preserving permanent id and learning marks')
  r = await request('/api/classroom/edit?viewToken=' + encodeURIComponent(viewToken), 'POST', { kind: 'summary', text: '   ' })
  const rootEdit = await request('/api/classroom/edit?viewToken=' + encodeURIComponent(viewToken), 'POST', { kind: 'node', id: 'root', text: '不存在的改名' })
  check(r.status === 400 && rootEdit.status === 400 && (await state()).revisions.length === 3, 'empty summary and fixed-root rename are rejected without changing revision history')
  r = await request('/api/classroom/edit?viewToken=' + encodeURIComponent(viewToken), 'POST', { kind: 'summary', text: '## 本节主线\n人工修订稿：有氧呼吸三个阶段。\n\n## 展开看详细解释\n保留的原始细节。' })
  check(r.status === 200 && r.json.changed === false && (await state()).revisions.length === 3, 'saving an identical edit does not create duplicate revision records')
  const stateBeforeReload = await state()

  // Simulate DSH plugin reload: the next instance must reload the saved local graph
  // without launching any new model call or moving its cursor.
  for (const dispose of disposers.splice(0)) dispose()
  await wait(80)
  routes.clear()
  const activeApp = apply(ctx, appConfig)
  await wait(120)
  st = await state()
  check(st.mindmap.status === 'done' && st.mindmap.nodes.length === 6 && st.mindmap.cursor === 4 && st.mindmap.nextNodeSeq === 6 && st.mindmap.updatedAt === stateBeforeReload.mindmap.updatedAt && st.mindmap.marks.m1.important && st.mindmap.marks.m2.unfamiliar && st.mindmap.history.length === 7, 'plugin reload restores incremental graph, cursor, id counter, marks and history')
  check(ollamaCalls.length === ollamaCallsAtStop && st.summary.text.includes('人工修订稿') && st.qa.length === 1 && st.qa[0].status === 'done', 'restore makes no local inference and preserves manually edited notes and Q&A')
  check(st.mindmap.title === '有氧呼吸（人工修订标题）' && st.mindmap.nodes.find(n => n.id === 'm1').label === '线粒体（已人工核对）' && st.mindmap.nodes.find(n => n.id === 'm1').pinnedLabel === true && st.learning.status === 'done' && st.learning.review.quiz.length === 2 && st.learning.review.keyPoints.length === 2 && st.learning.versions.length === 2 && st.learning.revisions.length === 3 && st.learningRevisions.length === 3 && st.revisions.length === 3 && st.revisions[1].before === originalSummary, 'reload restores the formal review, pinned manual node edit, version history and original-versus-edited legacy records')

  const withToken = routePath => routePath + '?viewToken=' + encodeURIComponent(viewToken)
  const postToken = routePath => withToken(routePath)
  const rawBeforeRestore = JSON.stringify(st.mindmap)
  r = await request(withToken('/api/classroom/learning/versions'), 'GET')
  check(r.status === 200 && r.json.ok === true && r.json.items.length === 2 && r.json.items.every(v => v.artifact === undefined) && r.json.items.some(v => v.active === true), 'version list returns metadata only and marks the active review version')
  r = await request(withToken('/api/classroom/learning/versions') + '&versionId=' + encodeURIComponent(firstVersionId), 'GET')
  check(r.status === 200 && r.json.version.id === firstVersionId && r.json.version.artifact.review.quiz[1].question.includes('哪一阶段') && r.json.version.artifact.review.keyPoints.length === 2 && r.json.version.artifact.mapNodes.length === 3, 'requesting one version by id returns its full artifact without bloating polling')
  r = await request(withToken('/api/classroom/learning/versions') + '&versionId=v-does-not-exist', 'GET')
  check(r.status === 404 && r.json.ok === false, 'unknown version id returns a clear 404')

  r = await request(postToken('/api/classroom/learn/reminders/add'), 'POST', { sessionId: lectureId, reviewVersionId: firstVersionId, itemId: 'kp1', kind: 'keyPoint', textSnapshot: '有氧呼吸的主要场所是线粒体' })
  const kpReminder = r.json?.item?.id
  check(r.status === 201 && r.json.ok === true && kpReminder && r.json.item.nextAt > Date.now() + 23 * 3600 * 1000 && r.json.item.intervalIndex === 0 && r.json.item.consecutiveCorrect === 0, 'adding a point reminder starts at the next day in interval level zero')
  r = await request(postToken('/api/classroom/learn/reminders/add'), 'POST', { sessionId: lectureId, reviewVersionId: firstVersionId, itemId: 'q2', kind: 'quiz', textSnapshot: '合成大量ATP主要与哪一阶段有关？' })
  const quizReminder = r.json?.item?.id
  check(r.status === 201 && r.json.ok === true && quizReminder && r.json.item.nextAt > Date.now() + 23 * 3600 * 1000, 'a separate quiz reminder can be added locally')
  const reminderFile = path.join(dataDir, 'learning-reminders.json')
  const reminderSaved = JSON.parse(fs.readFileSync(reminderFile, 'utf8'))
  check(reminderSaved.items.length === 2 && reminderSaved.items.every(i => i.textSnapshot.length <= 300 && i.review === undefined && i.details === undefined) && !reminderSaved.items[0].answer, 'reminders persist atomically in a sidecar with only item snapshots, not full review content')
  r = await request(postToken('/api/classroom/learn/reminders'), 'GET')
  check(r.status === 200 && r.json.ok === true && r.json.items.length === 2 && r.json.due.length === 0, 'reminder list returns all items plus a due subset; freshly added items are not yet due')
  r = await request(postToken('/api/classroom/learn/reminders/add'), 'POST', { sessionId: lectureId, reviewVersionId: firstVersionId, itemId: 'kp1', kind: 'keyPoint', textSnapshot: '不应对同一卡重复创建' })
  check(r.status === 200 && r.json.duplicate === true && r.json.item.id === kpReminder && JSON.parse(fs.readFileSync(reminderFile, 'utf8')).items.length === 2, 'adding the same reminder twice is idempotent while keeping the original snapshot')
  r = await request(postToken('/api/classroom/learn/reminders/add'), 'POST', { sessionId: lectureId, reviewVersionId: firstVersionId, itemId: 'kp999', kind: 'keyPoint', textSnapshot: '伪造条目' })
  check(r.status === 404 && r.json.ok === false, 'a reminder must reference an actual formal review item')

  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'review', field: 'conclusion', text: '人工修订结论：有氧呼吸分三个阶段。', expectedRev: st.rev })
  const manualConclusionId = r.json?.state?.learning?.reviewVersionId
  check(r.status === 200 && r.json.state.learning.review.conclusion === '人工修订结论：有氧呼吸分三个阶段。' && r.json.state.learning.versions.length === 3 && r.json.state.learningRevisions.length === 4 && r.json.revision.before.startsWith('有氧呼吸的主要场所') && r.json.revision.after.startsWith('人工修订结论') && r.json.revision.source === 'manual' && r.json.revision.mode === 'formal' && r.json.revision.versionId === manualConclusionId, 'manual formal review edit stores before/after, source, mode, version id and appends a new version')
  const staleRev = st.rev
  st = r.json.state
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'review', field: 'conclusion', text: '不应覆盖已被更新的结论', expectedRev: staleRev })
  check(r.status === 409 && r.json.code === 'conflict' && (await state()).learning.review.conclusion.includes('人工修订结论'), 'stale expectedRev returns 409 without overwriting the newer edit')
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'review', field: 'conclusion', text: '人工修订结论：有氧呼吸分三个阶段。' })
  check(r.status === 200 && r.json.changed === false && (await state()).learning.versions.length === 3, 'an identical review edit is a no-op and adds no version')
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'review', field: 'conclusion', text: '   ' })
  check(r.status === 400 && r.json.ok === false, 'an empty formal conclusion is rejected')

  const editCases = [
    ['keyPoint', 'kp1', 'text', '人工：有氧呼吸第一阶段在细胞质基质', 1],
    ['comparison', 'cmp1', 'difference', '人工比较：场所与是否耗氧都不同', 1],
    ['example', 'ex1', 'text', '人工例子：乳酸菌只进行无氧呼吸', 1],
    ['quiz', 'q2', 'question', '人工问题：第三阶段主要在线粒体哪里进行？', 1],
    ['quiz', 'q2', 'answer', '线粒体内膜', 1],
    ['quiz', 'q2', 'explanation', '人工解析：第三阶段的酶位于线粒体内膜。', 1],
    ['detail', 'd1', 'title', '人工详情标题：第一阶段', 1],
    ['detail', 'd1', 'body', '人工详情正文：细胞质基质，不消耗氧气。', 1],
  ]
  for (const [editIndex, [kind, targetId, field, text]] of editCases.entries()) {
    r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'review', targetId, field, text })
    const rev = r.json?.state?.learning?.review
    let savedText = null
    if (kind === 'keyPoint') savedText = rev?.keyPoints?.find(i => i.id === targetId)?.text
    else if (kind === 'comparison') savedText = rev?.comparisons?.find(i => i.id === targetId)?.difference
    else if (kind === 'example') savedText = rev?.examples?.find(i => i.id === targetId)?.text
    else if (kind === 'quiz') savedText = rev?.quiz?.find(i => i.id === targetId)?.[field]
    else savedText = rev?.details?.find(i => i.id === targetId)?.[field === 'body' ? 'bodyMarkdown' : 'title']
    check(r.status === 200 && r.json.changed === true && savedText === text && r.json.state.learning.versions.length === 4 + editIndex, `manual edit of formal ${kind}.${field} persists and snapshots a version`)
  }
  st = await state()
  const quizRecheckSaved = JSON.parse(fs.readFileSync(reminderFile, 'utf8')).items.find(i => i.id === quizReminder)
  check(st.learning.review.quiz.find(i => i.id === 'q2').answer === '线粒体内膜' && quizRecheckSaved?.needsRecheck === true, 'editing a quiz question marks its existing local reminder for rechecking')
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'review', targetId: 'kp1', field: 'notAField', text: '非法字段' })
  check(r.status === 400 && r.json.ok === false, 'unknown formal review fields are rejected')

  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'node', id: 'k1', field: 'label', text: '三阶段' })
  check(r.status === 200 && r.json.state.learning.mapNodes.find(n => n.id === 'k1').label === '三阶段' && r.json.state.learning.mapNodes.find(n => n.id === 'k1').pinnedLabel === true && r.json.state.mindmap.nodes.find(n => n.id === 'm1').label === '线粒体（已人工核对）' && st.learning.versions.length + 1 === r.json.state.learning.versions.length, 'formal map node rename pins its short label and leaves the raw map unchanged')
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'node', id: 'k1', field: 'relation', text: '阶段' })
  check(r.status === 200 && r.json.state.learning.mapNodes.find(n => n.id === 'k1').relation === '阶段', 'formal map node relation can be edited with whitelist validation')
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'node', id: 'k1', field: 'relation', text: '随便写的关系' })
  check(r.status === 400 && r.json.ok === false && (await state()).learning.mapNodes.find(n => n.id === 'k1').relation === '阶段', 'invalid relation edit is rejected without changing the map')
  r = await request(postToken('/api/classroom/edit'), 'POST', { kind: 'node', id: 'k1', field: 'detail', text: '这是通过正式节点修订的详情。' })
  check(r.status === 200 && r.json.state.learning.review.details.find(d => d.id === 'd1').bodyMarkdown === '这是通过正式节点修订的详情。' && r.json.state.learning.mapNodes.find(n => n.id === 'k1').pinnedLabel === true, 'formal map node detail edit changes the referenced detail body while preserving its pin and id')

  st = await state()
  const beforeRestoreVersion = st.learning.reviewVersionId
  const savedRawMindmap = JSON.stringify(st.mindmap)
  const savedReviewVersions = st.learning.versions.length
  r = await request(postToken('/api/classroom/learning/restore'), 'POST', { versionId: firstVersionId })
  check(r.status === 200 && r.json.ok === true && r.json.restoredFrom === firstVersionId && r.json.versionId !== beforeRestoreVersion && r.json.state.learning.review.conclusion.startsWith('有氧呼吸的主要场所') && r.json.state.learning.mapNodes.find(n => n.id === 'k1').label === '三个阶段' && r.json.state.learning.review.versions === undefined, 'restoring the model original returns its review and short map snapshot')
  check(JSON.stringify(r.json.state.mindmap) === savedRawMindmap && r.json.state.mindmap.nodes.find(n => n.id === 'm1').label === '线粒体（已人工核对）', 'restoring a formal version does not overwrite the original mindmap, marks or pinned raw label')
  check(r.json.state.learning.versions.length === savedReviewVersions + 1 && r.json.state.learning.versions.at(-1).kind === 'restore' && r.json.state.learning.revisions.at(-1).kind === 'restore' && r.json.state.learning.revisions.at(-1).targetId === firstVersionId, 'restore appends a new version and an audit revision without deleting history')
  r = await request(postToken('/api/classroom/learning/restore'), 'POST', { versionId: manualConclusionId })
  check(r.status === 200 && r.json.state.learning.review.conclusion.startsWith('人工修订结论') && r.json.state.learning.versions.at(-1).kind === 'restore' && r.json.state.learning.versions.length === savedReviewVersions + 2, 'any earlier manual version can be restored and is itself recorded as a new restore version')
  r = await request(postToken('/api/classroom/learning/revisions'), 'GET')
  check(r.status === 200 && r.json.items.length >= 15 && r.json.items.at(-1).source === 'restore' && r.json.legacy.length >= 3 && typeof r.json.items[0].before === 'string' && r.json.items.some(i => i.kind === 'review' && i.after.includes('人工解析')), 'learning revision detail endpoint exposes audit records separately from polling metadata')

  r = await request(postToken('/api/classroom/learn/reminders/result'), 'POST', { id: kpReminder, result: '记住' })
  check(r.status === 200 && r.json.item.consecutiveCorrect === 1 && r.json.item.intervalIndex === 1 && r.json.item.nextAt > Date.now() + 2 * 3600 * 1000, 'remembered advances one interval level and increments the streak')
  r = await request(postToken('/api/classroom/learn/reminders/result'), 'POST', { id: kpReminder, result: '记住' })
  r = await request(postToken('/api/classroom/learn/reminders/result'), 'POST', { id: kpReminder, result: '记住' })
  check(r.status === 200 && r.json.item.consecutiveCorrect === 3 && r.json.item.mastered === true, 'three consecutive remembered results mark a point mastered')
  r = await request(postToken('/api/classroom/learn/reminders/result'), 'POST', { id: kpReminder, result: '没记住' })
  check(r.status === 200 && r.json.item.consecutiveCorrect === 0 && r.json.item.intervalIndex === 0 && r.json.item.mastered !== true && r.json.item.nextAt > Date.now() + 23 * 3600 * 1000, 'forgot resets to interval level zero and clears mastery')
  check(JSON.parse(fs.readFileSync(reminderFile, 'utf8')).items.find(i => i.id === kpReminder).intervalIndex === 0, 'reminder schedule changes persist across reloads')
  r = await request(postToken('/api/classroom/learn/reminders/remove'), 'POST', { id: quizReminder })
  check(r.status === 200 && r.json.removed === true && JSON.parse(fs.readFileSync(reminderFile, 'utf8')).items.length === 1, 'removing a reminder persists and does not change map marks')

  r = await request(postToken('/api/classroom/learn/links/add'), 'POST', { from: { sessionId: lectureId, reviewVersionId: st.learning.reviewVersionId, itemId: 'kp1' }, to: { sessionId: 'another-lecture', reviewVersionId: 'v-old', itemId: 'kp2' }, note: '连接另一课' })
  check(r.status === 404 && r.json.ok === false, 'a link to a missing lecture is rejected')
  const otherSessionId = 'lecture-other'
  // A synthetic second lecture file is enough for the local-only link sidecar and its readable reverse metadata.
  const otherFile = path.join(dataDir, 'sessions', otherSessionId + '.json')
  fs.mkdirSync(path.dirname(otherFile), { recursive: true })
  const savedLecture = JSON.parse(fs.readFileSync(saved, 'utf8'))
    savedLecture.meetingId = otherSessionId
    savedLecture.mindmap = { ...savedLecture.mindmap, title: '第二课：光合作用' }
    savedLecture.learning = { ...savedLecture.learning, review: { ...savedLecture.learning.review, conclusion: '第二课关于光合作用。' }, status: 'done' }
  savedLecture.learning.versions = [{ id: 'v-other', kind: 'model', at: Date.now(), artifact: { title: '第二课', review: savedLecture.learning.review, mapNodes: savedLecture.learning.mapNodes } }]
  savedLecture.learning.reviewVersionId = 'v-other'
  fs.writeFileSync(otherFile, JSON.stringify(savedLecture))
  r = await request(postToken('/api/classroom/learn/links/add'), 'POST', { from: { sessionId: lectureId, reviewVersionId: st.learning.reviewVersionId, itemId: 'kp1' }, to: { sessionId: otherSessionId, reviewVersionId: 'v-other', itemId: 'kp1' }, note: '第一课与第二课对照' })
  const linkId = r.json?.item?.id
  check(r.status === 201 && r.json.ok === true && linkId && r.json.item.from.sessionId === lectureId && r.json.item.to.sessionId === otherSessionId, 'valid cross-lecture link is saved in the local sidecar')
  r = await request(postToken('/api/classroom/learn/links/add'), 'POST', { from: { sessionId: otherSessionId, reviewVersionId: 'v-other', itemId: 'kp1' }, to: { sessionId: lectureId, reviewVersionId: st.learning.reviewVersionId, itemId: 'kp1' }, note: '第一课与第二课对照' })
  check(r.status === 200 && r.json.duplicate === true && r.json.item.id === linkId, 'the reversed duplicate link is normalized and deduplicated')
  r = await request(postToken('/api/classroom/learn/links'), 'GET')
  check(r.status === 200 && r.json.ok === true && r.json.items.length === 1 && r.json.items[0].fromState.available === true && r.json.items[0].toState.available === true && r.json.items[0].toState.session.title.includes('光合作用'), 'link list shows readable state for both endpoints')
  const linksFile = path.join(dataDir, 'learning-links.json')
  check(JSON.parse(fs.readFileSync(linksFile, 'utf8')).items.length === 1 && !JSON.stringify(JSON.parse(fs.readFileSync(linksFile, 'utf8')).items[0]).includes('keyPoints'), 'links persist as references and notes, not by copying review full text')
  r = await request(postToken('/api/classroom/learn/links/remove'), 'POST', { id: linkId })
  check(r.status === 200 && r.json.removed === true && JSON.parse(fs.readFileSync(linksFile, 'utf8')).items.length === 0, 'removing a link persists in the independent links file')

  // A provider may reject on abort (the reported regression) or ignore its
  // signal and resolve late. The job must become terminal either way.
  const beforeTimeout = await state()
  const versionsBeforeTimeout = beforeTimeout.learning.versions.length
  const reviewBeforeTimeout = JSON.stringify(beforeTimeout.learning.review)
  const callsBeforeTimeout = calls.filter(c => c.kind === 'learning').length
  activeApp.config.learningTimeoutMs = 120
  formalDelayMs = 800
  formalNextMode = 'normal'
  r = await request(postToken('/api/classroom/learning/generate'), 'POST', {})
  const timeoutRunId = r.json?.runId
  check(r.status === 202 && r.json.started === true && timeoutRunId, 'timeout regression job starts')
  await until(async () => { const s = await state(); return s.learningBusy === false && s.learning.status === 'error' }, 'timed out formal job publishes error')
  st = await state()
  check(/超时/.test(st.learning.error || '') && st.learning.lastRunId === timeoutRunId && st.learningRun === null && st.learningBusy === false, 'timeout publishes an error and releases the busy state')
  check(JSON.stringify(st.learning.review) === reviewBeforeTimeout && st.learning.versions.length === versionsBeforeTimeout && st.learning.reviewVersionId === beforeTimeout.learning.reviewVersionId, 'timeout keeps the prior review and all prior versions')
  formalDelayMs = 0
  r = await request(postToken('/api/classroom/learning/generate'), 'POST', {})
  check(r.status === 202 && r.json.started === true && r.json.runId !== timeoutRunId, 'formal generation can be retried immediately after timeout')
  await until(async () => { const s = await state(); return s.learningBusy === false && s.learning.status === 'done' && s.learning.reviewVersionId !== beforeTimeout.learning.reviewVersionId }, 'formal generation retry succeeds')
  st = await state()
  const retryVersionId = st.learning.reviewVersionId
  await wait(900)
  st = await state()
  check(st.learning.status === 'done' && !st.learning.error && st.learning.versions.length === versionsBeforeTimeout + 1 && st.learning.reviewVersionId === retryVersionId && calls.filter(c => c.kind === 'learning').length === callsBeforeTimeout + 2, 'late timed-out output cannot overwrite a later successful retry')
  activeApp.config.learningTimeoutMs = 180000

  r = await request('/api/classroom/audio', 'POST', { chunkId: 'late', pcmBase64: pcmBase64(1) })
  check(r.status === 409 && r.json.ok === false, 'audio after stop is rejected')
  r = await request('/api/classroom/record/stop', 'POST', {})
  check(r.status === 200 && r.json.stopped === false, 'double stop is harmless')
  await wait(300)
  st = await state()
  check(calls.filter(c => c.kind === 'summary').length === 2 && ollamaCalls.length === ollamaCallsAtStop, 'idle state causes no duplicate cloud or local model work')

  r = await request('/api/classroom/record/start', 'POST', {})
  check(r.status === 202 && r.json.ok === true, 'next lecture can start')
  st = await state()
  check(st.meetily.transcript.length === 0 && st.summary.text === '' && st.qa.length === 0 && st.cloud.audioSeconds === 0 && st.cloud.processedChunks === 0 && st.mindmap.nodes.length === 0 && st.mindmap.status === 'idle' && Object.keys(st.mindmap.marks).length === 0 && st.mindmap.history.length === 0 && st.mindmap.cursor === 0 && st.mindmap.nextNodeSeq === 1 && st.mindmap.nextRunAt === null && st.study.status === 'idle' && st.study.quiz.length === 0 && st.learning.status === 'idle' && st.learning.review === null && st.learning.versions.length === 0 && st.learning.revisions.length === 0 && st.learning.mapNodes.length === 0 && Object.keys(st.learning.quizState).length === 0 && st.learningRevisions.length === 0 && st.revisions.length === 0 && st.learningBusy === false && st.saveError === null, 'new lecture resets formal review, map, quiz state and revisions')
  check(st.meetily.meetingId !== lectureId && st.meetily.recordingActive === true, 'new lecture has an isolated id and active state')
  check(fs.existsSync(saved), 'previous lecture remains saved after starting a new one')

  failNextAsr = true
  r = await request('/api/classroom/audio', 'POST', { chunkId: 'f1', pcmBase64: pcmBase64(1) })
  check(r.status === 502 && r.json.ok === false && /mock cloud ASR outage/.test(r.json.error), 'transient ASR error is reported per chunk')
  st = await state()
  check(st.cloud.recording === true && st.cloud.pending === 0 && st.cloud.lastError.includes('mock cloud ASR outage') && st.meetily.transcript.length === 0, 'ASR failure keeps recorder alive and exposes error')
  r = await request('/api/classroom/audio', 'POST', { chunkId: 'f1', pcmBase64: pcmBase64(1) })
  check(r.status === 200 && r.json.ok === true && (await state()).meetily.transcript.length === 1, 'same failed chunk can be retried safely')
  check((await request('/api/classroom/record/stop', 'POST', {})).status === 200, 'cleanup stop succeeds')
  console.log(`PASS: ${passed} checks - classroom assistant all-cloud + local incremental map regression test`)
} finally {
  for (const dispose of disposers) { try { dispose() } catch {} }
  await wait(120)
  try { fs.rmSync(sandbox, { recursive: true, force: true }) } catch {}
}
