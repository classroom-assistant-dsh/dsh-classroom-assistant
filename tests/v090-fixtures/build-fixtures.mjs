// Build deterministic, validated, 100% synthetic v0.9 acceptance fixtures.
//   node classroom-assistant/tests/v090-fixtures/build-fixtures.mjs
// Reads only data/*.mjs and learning-core.mjs (to validate with the real parser).
// Writes only inside classroom-assistant/tests/v090-fixtures/.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { parseLearningResult, findReviewItem } from '../../learning-core.mjs'
import { publicState, buildLibrary, linkEndpointState } from './lib/build-state.mjs'
import neuro from './data/neuro-a.mjs'
import synapse from './data/synapse-b.mjs'
import { remindersFile as rawReminders, linksFile as rawLinks, searchQueries, nowAnchor } from './data/shared.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = (...parts) => path.join(HERE, ...parts)
const readJsonOr = (file, fallback) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
const clone = (v) => structuredClone(v)

function fail(message) { throw new Error('[v090-fixtures] ' + message) }
function assert(cond, message) { if (!cond) fail(message) }

function fingerprintOf(sessionId, transcripts) {
  return crypto.createHash('sha1').update(sessionId + '|' + transcripts.map(t => `${t.id}:${t.text}`).join('|'), 'utf8').digest('hex')
}

function buildSession(source, tag) {
  const transcriptIds = source.transcripts.map(t => t.id)
  assert(new Set(transcriptIds).size === transcriptIds.length, `${source.sessionId}: duplicate transcript ids`)
  const parsed = parseLearningResult({ ...source.modelReview, mapSkeleton: source.mapSkeleton }, { sessionId: source.sessionId, transcriptIds })
  assert(parsed.mapSource === 'model', `${source.sessionId}: mapSkeleton rejected by buildLearningMap (${parsed.mapNote || 'fallback'})`)
  assert(parsed.mapNodes.length === source.mapSkeleton.length, `${source.sessionId}: mapNodes lost nodes`)

  const generatedAt = Date.parse(source.generatedAt)
  const modelVersion = {
    id: `v-${tag}-model`, kind: 'model', at: generatedAt, parentId: null, model: source.modelName,
    artifact: { title: source.title, review: parsed.review, mapNodes: parsed.mapNodes },
  }
  const versions = [modelVersion]
  const revisions = []
  const quizState = clone(source.quizState)
  const clearedQuizIds = new Set(source.quizClearedByEdit || [])

  for (let i = 0; i < source.manualEdits.length; i++) {
    const edit = source.manualEdits[i]
    const previous = versions[versions.length - 1]
    const artifact = clone(previous.artifact)
    const at = Date.parse(edit.at)
    assert(Number.isFinite(at) && at > previous.at, `${source.sessionId}: manual edit ${i + 1} timestamp not increasing`)
    let before, after
    if (edit.kind === 'review') {
      const loc = findReviewItem(artifact.review, edit.targetId)
      assert(loc, `${source.sessionId}: review edit target ${edit.targetId} not found`)
      before = loc.item[edit.field]
      assert(before === edit.before, `${source.sessionId}: review edit ${edit.targetId}.${edit.field} before mismatch: ${JSON.stringify(before)}`)
      after = edit.after
      loc.item[edit.field] = after
      if (loc.kind === 'quiz' && ['question', 'answer', 'explanation'].includes(edit.field)) {
        delete quizState[edit.targetId]
        clearedQuizIds.add(edit.targetId)
      }
    } else if (edit.kind === 'node') {
      if (edit.field === 'detail') {
        const detail = artifact.review.details.find(d => d.id === edit.targetId)
        assert(detail, `${source.sessionId}: detail ${edit.targetId} not found`)
        before = detail.bodyMarkdown
        after = before + edit.append
        detail.bodyMarkdown = after
      } else {
        const node = artifact.mapNodes.find(n => n.id === edit.targetId)
        assert(node, `${source.sessionId}: node ${edit.targetId} not found`)
        before = node[edit.field]
        assert(before === edit.before, `${source.sessionId}: node edit ${edit.targetId}.${edit.field} before mismatch: ${JSON.stringify(before)}`)
        after = edit.after
        node[edit.field] = after
        if (edit.field === 'label') node.pinnedLabel = true
      }
    } else {
      fail(`${source.sessionId}: unsupported manual edit kind ${edit.kind}`)
    }
    const versionId = `v-${tag}-manual-${i + 1}`
    versions.push({
      id: versionId, kind: 'manual', at, parentId: previous.id, model: null,
      artifact,
    })
    revisions.push({
      id: `lr-${tag}-${String(i + 1).padStart(3, '0')}`, at, kind: edit.kind, targetId: edit.targetId,
      field: edit.field, label: edit.label, before, after, source: 'manual', mode: 'formal', versionId,
    })
  }

  const active = versions[versions.length - 1]
  const updatedAt = active.at
  assert(revisions.length === source.manualEdits.length, `${source.sessionId}: revision count mismatch`)
  for (const qid of clearedQuizIds) assert(!(qid in quizState), `${source.sessionId}: quizState.${qid} should be cleared after its quiz edit`)

  const transcriptChars = source.transcripts.reduce((n, t) => n + t.text.length, 0)
  const learning = {
    schemaVersion: 1,
    status: 'done',
    error: null,
    generatedAt,
    updatedAt,
    model: source.modelName,
    reviewId: `review-${source.sessionId}`,
    reviewVersionId: active.id,
    activeReviewId: active.id,
    inputFingerprint: fingerprintOf(source.sessionId, source.transcripts),
    inputCoverage: { segmentIds: transcriptIds, segmentCount: transcriptIds.length, chars: transcriptChars, complete: true },
    review: clone(active.artifact.review),
    mapNodes: clone(active.artifact.mapNodes),
    mapSource: parsed.mapSource,
    versions,
    revisions,
    quizState,
    glossary: clone(source.glossary),
    lastRunId: null,
    runStartedAt: null,
  }

  const mindmap = {
    ...clone(source.oldMindmap),
    cursor: source.transcripts.length,
    pendingSegments: 0,
    pendingChars: 0,
    lastRun: null,
    nextRunAt: null,
    lastAttemptAt: null,
    consecutiveFailures: 0,
    history: [],
    backend: null,
  }

  const session = {
    version: 2,
    synthetic: true,
    savedAt: updatedAt,
    meetingId: source.sessionId,
    folderPath: null,
    title: source.originalTitle,
    meetingCreatedAt: source.meetingCreatedAt,
    transcripts: clone(source.transcripts),
    summary: {
      text: source.oldSummary, status: 'done', error: null, updatedAt: Date.parse(source.summaryUpdatedAt),
      trigger: 'synthetic-seed', model: source.modelName,
    },
    mindmap,
    qa: [],
    study: { status: 'idle', error: null, updatedAt: null, model: null, minuteReview: null, keyPoints: [], confusions: [], quiz: [] },
    learning,
    revisions: [],
    fixture: {
      synthetic: true,
      generator: 'classroom-assistant/tests/v090-fixtures/build-fixtures.mjs',
      schema: 'v090-fixture@1',
      notice: '100% synthetic test data. No real classroom, recording, voiceprint, credential or personal record was used.',
    },
  }
  return session
}

const neuroSession = buildSession(neuro, 'neuro')
const synapseSession = buildSession(synapse, 'synapse')
const sessions = [neuroSession, synapseSession]
const byId = new Map(sessions.map(s => [s.meetingId, s]))
const currentVersionBySession = new Map(sessions.map(s => [s.meetingId, s.learning.reviewVersionId]))

// --- reminders --------------------------------------------------------------
const reminders = clone(rawReminders)
for (const r of reminders.items) {
  if (r.reviewVersionId === '@current') r.reviewVersionId = currentVersionBySession.get(r.sessionId)
  const session = byId.get(r.sessionId)
  assert(session, `reminder ${r.id}: unknown session`)
  const version = session.learning.versions.find(v => v.id === r.reviewVersionId)
  assert(version, `reminder ${r.id}: unknown version ${r.reviewVersionId}`)
  const loc = findReviewItem(version.artifact.review, r.itemId)
  assert(loc, `reminder ${r.id}: item ${r.itemId} not in version`)
  const kindMap = { keyPoint: 'keyPoints', comparison: 'comparisons', example: 'examples', detail: 'details', quiz: 'quiz' }
  assert(kindMap[r.kind] === loc.key, `reminder ${r.id}: kind ${r.kind} does not match item type ${loc.key}`)
  assert(typeof r.textSnapshot === 'string' && r.textSnapshot.length > 0 && r.textSnapshot.length <= 300, `reminder ${r.id}: invalid textSnapshot`)
  for (const k of ['addedAt', 'nextAt', 'intervalIndex', 'consecutiveCorrect']) assert(Number.isFinite(r[k]), `reminder ${r.id}: ${k} missing`)
  assert(typeof r.mastered === 'boolean' && typeof r.needsRecheck === 'boolean', `reminder ${r.id}: flags missing`)
  assert(r.nextAt > r.addedAt, `reminder ${r.id}: nextAt not after addedAt`)
  if (r.lastResultAt != null) assert(r.lastResultAt >= r.addedAt && r.lastResultAt <= r.nextAt, `reminder ${r.id}: implausible lastResultAt`)
  if (r.mastered) assert(r.consecutiveCorrect >= 3, `reminder ${r.id}: mastered without 3 correct in a row`)
}
const REMINDER_INTERVALS = [1, 2, 4, 5, 7, 15, 30]
const DAY_MS = 86400000
for (const r of reminders.items) {
  // Scheduling must be reproducible from the documented interval table.
  const base = r.lastResultAt != null ? r.lastResultAt : r.addedAt
  assert(r.nextAt === base + REMINDER_INTERVALS[r.intervalIndex] * DAY_MS, `reminder ${r.id}: nextAt does not equal base + interval[${r.intervalIndex}]`)
  if (r.lastResultAt == null) assert(r.intervalIndex === 0 && r.consecutiveCorrect === 0, `reminder ${r.id}: never reviewed but has progress`)
}
for (const s of sessions) {
  for (const r of reminders.items.filter(x => x.sessionId === s.meetingId)) {
    // the snapshot must still be derivable from the active review
    const loc = findReviewItem(s.learning.review, r.itemId)
    assert(loc, `reminder ${r.id}: active review no longer has ${r.itemId}`)
  }
}

// --- links ------------------------------------------------------------------
const links = clone(rawLinks)
for (const link of links.items) {
  for (const end of [link.from, link.to]) {
    if (end.reviewVersionId === '@current') end.reviewVersionId = currentVersionBySession.get(end.sessionId)
    const st = linkEndpointState(byId, end)
    assert(st.exists && st.versionExists && st.available, `link ${link.id}: endpoint unavailable ${JSON.stringify(end)} (${st.reason})`)
  }
  assert(!(link.from.sessionId === link.to.sessionId && link.from.reviewVersionId === link.to.reviewVersionId && link.from.nodeId === link.to.nodeId && link.from.itemId === link.to.itemId),
    `link ${link.id}: both ends identical`)
}

// --- search expectations: prove the fixture contains the literal query terms -
function flattenTexts(session) {
  const s = session.learning
  const out = [session.summary.text, session.mindmap.title, session.title]
  for (const n of session.mindmap.nodes) out.push(n.label || '', n.relation || '')
  for (const t of session.transcripts) out.push(t.text)
  const r = s.review
  out.push(r.conclusion || '')
  for (const k of ['keyPoints', 'examples', 'uncertainties', 'focusQuestions', 'emphasis']) for (const i of r[k] || []) out.push(i.text || '')
  for (const i of r.comparisons || []) out.push(i.left || '', i.right || '', i.dimension || '', i.difference || '')
  for (const i of r.quiz || []) out.push(i.question || '', i.answer || '', i.explanation || '')
  for (const i of r.details || []) out.push(i.title || '', i.bodyMarkdown || '')
  out.push(...(r.keywords || []))
  return out.join('\n').toLowerCase()
}
const texts = new Map(sessions.map(s => [s.meetingId, flattenTexts(s)]))
for (const q of searchQueries) {
  const terms = q.q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hit = sessions.filter(s => terms.every(term => texts.get(s.meetingId).includes(term))).map(s => s.meetingId).sort()
  assert(JSON.stringify(hit) === JSON.stringify([...q.sessions].sort()), `search expectation ${JSON.stringify(q.q)}: expected ${q.sessions}, got ${hit}`)
}

// --- derived expectations ---------------------------------------------------
const nowMs = Date.parse(nowAnchor)
const expectations = {
  schema: 'v090-fixture-expectations@1',
  synthetic: true,
  anchorNow: nowAnchor,
  courses: {},
  reminders: {
    ids: reminders.items.map(r => r.id),
    dueIds: reminders.items.filter(r => r.nextAt <= nowMs).map(r => r.id),
    futureIds: reminders.items.filter(r => r.nextAt > nowMs).map(r => r.id),
    needsRecheckIds: reminders.items.filter(r => r.needsRecheck).map(r => r.id),
    masteredIds: reminders.items.filter(r => r.mastered).map(r => r.id),
  },
  links: {
    ids: links.items.map(l => l.id),
    activeIds: links.items.filter(l => [l.from, l.to].every(e => e.reviewVersionId === currentVersionBySession.get(e.sessionId))).map(l => l.id),
    staleIds: links.items.filter(l => [l.from, l.to].some(e => e.reviewVersionId !== currentVersionBySession.get(e.sessionId))).map(l => l.id),
  },
  searchQueries,
}
for (const s of sessions) {
  const l = s.learning
  const r = l.review
  const current = l.versions.find(v => v.id === l.reviewVersionId)
  expectations.courses[s.meetingId] = {
    title: s.mindmap.title,
    originalTitle: s.title,
    transcripts: s.transcripts.length,
    transcriptChars: s.transcripts.reduce((n, t) => n + t.text.length, 0),
    generatedAt: l.generatedAt,
    updatedAt: l.updatedAt,
    activeVersionId: l.reviewVersionId,
    activeVersionIndex: l.versions.findIndex(v => v.id === l.reviewVersionId),
    versionIds: l.versions.map(v => v.id),
    versionKinds: l.versions.map(v => v.kind),
    revisionIds: l.revisions.map(x => x.id),
    revisionKinds: l.revisions.map(x => x.kind),
    counts: {
      keyPoints: r.keyPoints.length, comparisons: r.comparisons.length, examples: r.examples.length,
      quiz: r.quiz.length, details: r.details.length, uncertainties: r.uncertainties.length,
      focusQuestions: r.focusQuestions.length, emphasis: r.emphasis.length, keywords: r.keywords.length,
      mapNodes: l.mapNodes.length, glossary: l.glossary.length,
    },
    quizIds: r.quiz.map(q => q.id),
    masteredQuizIds: r.quiz.filter(q => l.quizState[q.id]?.mastered).map(q => q.id),
    unmasteredQuizIds: r.quiz.filter(q => l.quizState[q.id] && !l.quizState[q.id].mastered).map(q => q.id),
    quizIdsWithoutState: r.quiz.filter(q => !(q.id in l.quizState)).map(q => q.id),
    pendingMarkIds: Object.keys(s.mindmap.marks || {}).filter(id => s.mindmap.marks[id]?.unfamiliar),
    importantMarkIds: Object.keys(s.mindmap.marks || {}).filter(id => s.mindmap.marks[id]?.important),
    oldLongNodeIds: s.mindmap.nodes.filter(n => [...n.label].length > 18).map(n => n.id),
    oldShortNodeIds: s.mindmap.nodes.filter(n => n.id !== 'root' && [...n.label].length <= 18).map(n => n.id),
    relationTermsUsed: [...new Set(l.mapNodes.map(n => n.relation).filter(Boolean))],
    pinnedLabelNodeIds: l.mapNodes.filter(n => n.pinnedLabel).map(n => n.id),
    currentMapNodeIds: l.mapNodes.map(n => n.id),
    revisionVersionIds: l.revisions.map(x => x.versionId),
  }
}

// --- write files ------------------------------------------------------------
const files = []
for (const s of sessions) {
  const name = `${s.meetingId}.json`
  writeJson(OUT('sessions', name), s)
  writeJson(OUT('public', name.replace(/\.json$/, '.state.json')), publicState(s, { now: nowMs, rev: 1 }))
  files.push('sessions/' + name, 'public/' + name.replace(/\.json$/, '.state.json'))
}
writeJson(OUT('public', 'library.json'), buildLibrary(sessions, neuroSession.meetingId))
writeJson(OUT('learning-reminders.json'), reminders)
writeJson(OUT('learning-links.json'), links)
writeJson(OUT('expectations.json'), expectations)
files.push('public/library.json', 'learning-reminders.json', 'learning-links.json', 'expectations.json')

const summary = {
  ok: true,
  synthetic: true,
  courses: sessions.map(s => {
    const c = expectations.courses[s.meetingId]
    return {
      id: s.meetingId, title: c.title, versions: c.versionIds.length, revisions: c.revisionIds.length,
      masteredQuiz: c.masteredQuizIds, unmasteredQuiz: c.unmasteredQuizIds, pendingMarks: c.pendingMarkIds,
    }
  }),
  dueReminders: expectations.reminders.dueIds,
  staleLinks: expectations.links.staleIds,
}
console.log(JSON.stringify(summary, null, 2))
console.log('Wrote ' + files.length + ' JSON files under ' + HERE)
