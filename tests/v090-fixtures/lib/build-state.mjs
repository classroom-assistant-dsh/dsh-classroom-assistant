// Derive v0.9 publicState-shaped views from the synthetic fixture session files.
// Only reads fixture data; never touches any real classroom directory or dataDir.
import { versionMeta, revisionMeta } from '../../../learning-core.mjs'

const clone = (value) => structuredClone(value)
const sumChars = (transcripts) => transcripts.reduce((n, t) => n + String(t.text || '').length, 0)

export function learningRevisionsPublic(session) {
  return (session.learning.revisions || []).map(r => revisionMeta(r))
}

export function learningPublic(session) {
  const l = session.learning
  return {
    schemaVersion: l.schemaVersion,
    status: l.status,
    error: l.error ?? null,
    generatedAt: l.generatedAt ?? null,
    updatedAt: l.updatedAt ?? null,
    model: l.model ?? null,
    reviewId: l.reviewId ?? null,
    reviewVersionId: l.reviewVersionId,
    activeReviewId: l.activeReviewId,
    review: clone(l.review),
    mapNodes: clone(l.mapNodes),
    ...(l.mapSource ? { mapSource: l.mapSource } : {}),
    ...(l.mapNote ? { mapNote: l.mapNote } : {}),
    inputFingerprint: l.inputFingerprint ?? null,
    inputCoverage: l.inputCoverage ? clone(l.inputCoverage) : null,
    versions: l.versions.map(v => versionMeta(v, l.reviewVersionId)),
    revisions: (l.revisions || []).map(r => revisionMeta(r)),
    quizState: clone(l.quizState || {}),
    glossary: clone(l.glossary || []),
    lastRunId: l.lastRunId ?? null,
    runStartedAt: l.runStartedAt ?? null,
  }
}

export function publicState(session, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const transcripts = session.transcripts || []
  const chars = sumChars(transcripts)
  const cursor = session.mindmap.cursor ?? transcripts.length
  const pending = transcripts.slice(cursor)
  const l = session.learning
  return {
    ok: true,
    version: 1,
    now,
    rev: options.rev ?? session.__rev ?? 1,
    model: { provider: 'synthetic', model: l.model || 'mock-synthetic-v090' },
    summaryIntervalSec: 300,
    mindmapIntervalSec: 300,
    mindmapCooldownSec: 30,
    cloud: {
      recording: false, finalizing: false, pending: 0,
      asrProvider: 'synthetic-mock', speechLanguage: 'zh-CN',
      startedAt: null, stoppedAt: null, audioSeconds: 0, lastError: null, processedChunks: 0,
    },
    meetily: {
      // API-v090 §2: write endpoints act on the current classroom named by
      // meetily.meetingId.  This state describes one selected synthetic
      // classroom, so expose that classroom's synthetic id here (not a real id).
      connected: false, error: null, meetingId: session.meetingId,
      title: session.originalTitle || session.title,
      createdAt: session.meetingCreatedAt,
      chars, lastChangeAt: null, lastSnapshotAt: null,
      live: false, source: 'synthetic-fixture',
      recordingActive: false, finalizing: false, firstLiveChangeAt: null,
      transcript: transcripts.map(t => ({ id: t.id, start: t.start, end: t.end, text: t.text })),
    },
    summary: {
      text: session.summary.text,
      status: session.summary.status,
      error: session.summary.error ?? null,
      updatedAt: session.summary.updatedAt,
      trigger: session.summary.trigger,
      model: session.summary.model,
    },
    mindmap: {
      title: session.mindmap.title,
      nodes: session.mindmap.nodes.map(n => ({ ...n })),
      status: session.mindmap.status,
      error: session.mindmap.error ?? null,
      updatedAt: session.mindmap.updatedAt,
      trigger: session.mindmap.trigger,
      model: session.mindmap.model,
      backend: session.mindmap.backend ?? null,
      cursor,
      nextNodeSeq: session.mindmap.nextNodeSeq,
      transcriptCount: transcripts.length,
      pendingSegments: pending.length,
      pendingChars: sumChars(pending),
      marks: clone(session.mindmap.marks || {}),
      history: clone(session.mindmap.history || []),
      lastRun: session.mindmap.lastRun ?? null,
      nextRunAt: session.mindmap.nextRunAt ?? null,
      lastAttemptAt: session.mindmap.lastAttemptAt ?? null,
      consecutiveFailures: 0,
      autoModel: session.mindmap.model,
      manualModel: l.model,
    },
    qaBusy: false,
    qa: [],
    studyBusy: false,
    study: {
      status: session.study?.status ?? 'idle',
      error: session.study?.error ?? null,
      updatedAt: session.study?.updatedAt ?? null,
      model: session.study?.model ?? null,
      minuteReview: session.study?.minuteReview ?? null,
      keyPoints: session.study?.keyPoints ?? [],
      confusions: session.study?.confusions ?? [],
      quiz: session.study?.quiz ?? [],
    },
    revisions: clone(session.revisions || []),
    learning: learningPublic(session),
    summaryBusy: false,
    mindmapBusy: false,
    learningBusy: false,
    learningRun: null,
    learningElsewhere: null,
    learningRevisions: learningRevisionsPublic(session),
    saveError: null,
  }
}

export function buildLibraryItem(session, currentSessionId) {
  const transcripts = session.transcripts || []
  const marks = session.mindmap.marks || {}
  const lastEnd = transcripts.reduce((m, t) => Math.max(m, Number(t.end) || 0), 0)
  return {
    id: session.meetingId,
    title: session.mindmap.title || session.title,
    originalTitle: session.title,
    createdAt: Date.parse(session.meetingCreatedAt) || session.savedAt,
    savedAt: session.savedAt,
    durationSec: lastEnd,
    transcriptCount: transcripts.length,
    chars: sumChars(transcripts),
    summaryChars: String(session.summary.text || '').length,
    nodes: Math.max(0, (session.mindmap.nodes || []).length - 1),
    marked: Object.values(marks).filter(m => m && (m.important || m.unfamiliar)).length,
    current: session.meetingId === currentSessionId,
  }
}

export function buildLibrary(sessions, currentSessionId) {
  const items = sessions.map(s => buildLibraryItem(s, currentSessionId))
  items.sort((a, b) => b.createdAt - a.createdAt)
  return { ok: true, items, current: currentSessionId }
}

// --- link endpoint-state helper (same semantics as API-v090.md §5) ---------
export function linkEndpointState(sessionsById, end) {
  const exists = Boolean(end && sessionsById.has(end.sessionId))
  if (!exists) return { exists: false, versionExists: false, available: false, isCurrent: false, stale: false, reason: 'missing-session' }
  const session = sessionsById.get(end.sessionId)
  const l = session.learning
  const version = l.versions.find(v => v.id === end.reviewVersionId)
  const versionExists = Boolean(version)
  if (!versionExists) return { exists: true, versionExists: false, available: false, isCurrent: false, stale: false, reason: 'missing-version' }
  const available = Boolean(end.nodeId)
    ? version.artifact.mapNodes.some(n => n.id === end.nodeId)
    : Boolean(end.itemId) && ["keyPoints", "comparisons", "examples", "quiz", "details", "focusQuestions", "emphasis"].some(key => (version.artifact.review[key] || []).some(i => i.id === end.itemId))
  const isCurrent = end.reviewVersionId === l.reviewVersionId
  if (!available) return { exists: true, versionExists: true, available: false, isCurrent, stale: false, reason: 'missing-item' }
  if (!isCurrent) return { exists: true, versionExists: true, available: true, isCurrent: false, stale: true, reason: 'old-version' }
  return { exists: true, versionExists: true, available: true, isCurrent: true, stale: false, reason: null }
}
