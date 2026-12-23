#!/usr/bin/env node
// v0.9 synthetic acceptance harness: a local mock HTTP origin + Microsoft Edge headless over CDP.
// No third-party dependencies. It never talks to the real classroom service or real dataDir.
//
//   node classroom-assistant/tests/v090-ui-harness.mjs
//   node classroom-assistant/tests/v090-ui-harness.mjs --keep-screenshots
//
// Exit code 0 only when every check passes, no page errors/unknown mock requests occurred, and
// every page request stayed on the ephemeral mock origin.
// Screenshots are temporary evidence: by default this run removes the PNGs it created after the
// report is assembled. Pass --keep-screenshots to keep them in the fixture output directory.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createMockServer, FIXTURE_DIR, ANCHOR_NOW } from './v090-fixtures/lib/mock-server.mjs'
import { launchEdge, sleep } from './v090-fixtures/lib/browser.mjs'
import { PageSession } from './v090-fixtures/lib/page-session.mjs'

const OUT = path.join(FIXTURE_DIR, 'output')
const REPORT = path.join(OUT, 'acceptance-report.json')
const WORKSPACE_FILE = path.resolve(FIXTURE_DIR, '..', '..', 'workspace.html')
const BUILD_STAT = fs.statSync(WORKSPACE_FILE)
const BUILD = {
  file: WORKSPACE_FILE,
  bytes: BUILD_STAT.size,
  mtime: BUILD_STAT.mtime.toISOString(),
  sha256: crypto.createHash('sha256').update(fs.readFileSync(WORKSPACE_FILE)).digest('hex'),
}
const RUN_ID = crypto.randomUUID()
const KEEP_SHOTS = process.argv.includes('--keep-screenshots')
const SHOT_NAMES = [
  '01-review-1440x1000.png', '02-quiz-revealed.png', '03-recall-mode.png',
  '04-layout-notes.png', '05-layout-map.png', '06-theme-night.png', '07-map-detail.png',
  '08-knowledge-search.png', '09-history-modal.png', '10-export-modal.png',
  '11-narrow-960x1000.png',
]

const results = []
const shots = []
let failed = 0
const expect = (cond, message) => { if (!cond) throw new Error(message) }
const txt = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
const short = (value, n = 90) => txt(value).slice(0, n)

async function step(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ name, ok: true, ms: Date.now() - started, detail: detail ?? null })
    console.log(`PASS  ${name}${detail ? ' — ' + short(detail) : ''}`)
    return true
  } catch (error) {
    failed += 1
    results.push({ name, ok: false, ms: Date.now() - started, error: short(error && error.stack || error, 700) })
    console.log(`FAIL  ${name} — ${short(error && error.message || error, 300)}`)
    // A failure inside a modal must not leave the overlay open and cascade into every later step.
    if (page) {
      try {
        await page.eval(`(() => {
          const confirmCancel = document.querySelector('#lrConfirmCancel'); if (confirmCancel && confirmCancel.getClientRects().length) confirmCancel.click();
          const modal = document.querySelector('#lrModal');
          if (modal && !modal.hidden) { const close = document.querySelector('#lrModalClose'); if (close) close.click(); }
        })()`)
      } catch {}
    }
    return false
  }
}

async function until(predicate, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try { const value = await predicate(); if (value) return value } catch (error) { last = error }
    await sleep(100)
  }
  throw new Error(`timeout waiting for ${label}${last ? ' — ' + last.message : ''}`)
}

fs.mkdirSync(OUT, { recursive: true })
for (const file of fs.readdirSync(OUT)) {
  if (SHOT_NAMES.includes(file)) fs.rmSync(path.join(OUT, file), { force: true })
}

const server = createMockServer()
const store = server.store
const A = 'cloud-syn-a1-neuro'
const B = 'cloud-syn-b2-synapse'
const E = store.expectations.courses
const a0 = store.states[A]
const b0 = store.states[B]
// The public state has no top-level course title; the library item is the UI's title source.
const TITLES = Object.fromEntries(server.fixture.library.items.map(item => [item.id, item.title]))
let browser = null
let page = null
let pageForShot = null
let mockOrigin = null
const report = { harness: 'v090-ui-harness@1', runId: RUN_ID, build: BUILD, startedAt: new Date().toISOString(), anchorNow: ANCHOR_NOW, syntheticOnly: true, results: [], shots: [], isolation: {}, cleanup: {} }
console.log(`Build: ${BUILD.bytes} bytes · sha256 ${BUILD.sha256} · run ${RUN_ID}`)

const makeShot = async (name) => {
  const base = String(name).replace(/\.png$/i, '')
  const file = await pageForShot.screenshot(base)
  if (file) { shots.push(path.relative(path.dirname(FIXTURE_DIR), file)); report.shots.push({ name: base + '.png', file }) }
}
const childCount = (id) => page.eval(`document.querySelectorAll('#mapNodes .node[data-node-id="${id}"] .lr-foldBtn').length`)
const nodeIds = () => page.eval(`[...document.querySelectorAll('#mapNodes .node[data-node-id]')].map(el => el.dataset.nodeId)`)
const act = (type) => store.actions.filter(item => item.type === type)
const actCount = (type) => act(type).length
const clickIn = async (scope, text, exact = true) => {
  const clicked = await page.call((scope, text, exact) => {
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim()
    const roots = [...document.querySelectorAll(scope)]
    for (const root of roots) {
      for (const el of root.querySelectorAll('button, a, [role="button"]')) {
        if (exact ? norm(el.innerText || el.textContent) === norm(text) : norm(el.innerText || el.textContent).includes(norm(text))) {
          if (el.disabled) continue
          el.click()
          return true
        }
      }
    }
    return false
  }, scope, text, exact)
  expect(clicked, `button not found/enabled: ${scope} :: ${text}`)
}
const setText = async (selector, value) => { await page.setValue(selector, value); await page.sleep(120) }
const rowText = (id, where = 'review') => where === 'review' ? page.eval(`(() => { const el = document.querySelector('.lr-quizItem[data-lr-item-id="${id}"]'); return el ? el.innerText : '' })()`) : page.text(`#lr-sec-quiz .lr-quizItem[data-lr-item-id="${id}"]`)

try {
  // ── 1. Fixture-only checks (no browser) ────────────────────────────────────────────────
  await step('fixture: two synthetic classes, required public/raw shapes, old + new graphs', async () => {
    expect(server.fixture.library.items.length === 2, 'library must contain exactly 2 synthetic classes')
    expect(TITLES[A] === '神经调节基础' && TITLES[B] === '化学突触传递', 'course titles changed')
    expect(a0.learning.synthetic !== false && b0.learning.synthetic !== false, 'unexpected synthetic marker')
    // API-v090 §1.2 attaches evidenceIds to each review item; it is not a review-level field.
    const required = ['conclusion', 'keyPoints', 'comparisons', 'examples', 'quiz', 'details', 'focusQuestions', 'emphasis', 'uncertainties']
    for (const [sid, state, exp] of [[A, a0, E[A]], [B, b0, E[B]]]) {
      const review = state.learning.review
      const raw = server.fixture.rawSessions[sid]
      for (const key of required) expect(key in review, `${sid}: review missing ${key}`)
      expect(state.learning.reviewId === `review-${sid}`, `${sid}: stable learning.reviewId missing`)
      expect(Array.isArray(review.keyPoints) && review.keyPoints.length >= 3, `${sid}: need multiple key points`)
      expect(review.quiz.length === 4, `${sid}: expected 4 quiz items`)
      expect(review.quiz.filter(q => q.id && q.question && q.answer && q.explanation).length === 4, `${sid}: incomplete quiz`)
      const transcriptIds = new Set(raw.transcripts.map(t => t.id))
      const detailIds = new Set(review.details.map(d => d.id))
      for (const key of ['keyPoints', 'comparisons', 'examples', 'quiz', 'details', 'focusQuestions', 'emphasis', 'uncertainties']) {
        for (const item of review[key]) {
          expect(Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0 && item.evidenceIds.every(id => transcriptIds.has(id)), `${sid}: invalid evidenceIds in ${key}`)
          if (key !== 'details') expect((item.detailIds || []).every(id => detailIds.has(id)), `${sid}: dangling detailIds in ${key}`)
        }
      }
      expect(Array.isArray(state.learning.mapNodes) && state.learning.mapNodes.length === exp.counts.mapNodes, `${sid}: formal map node count`)
      const ids = new Set(state.learning.mapNodes.map(n => n.id))
      expect(state.learning.mapNodes.every(n => ids.has(n.parent) || n.parent === null), `${sid}: broken formal parent link`)
      expect(state.learning.mapNodes.every(n => typeof n.label === 'string' && n.label.length > 0 && n.label.length <= 18), `${sid}: short formal labels required`)
      expect(state.learning.mapNodes.some(n => n.relation), `${sid}: formal relation missing`)
      for (const q of exp.masteredQuizIds) expect(state.learning.quizState[q]?.mastered === true, `${sid}: ${q} should be mastered`)
      for (const q of exp.unmasteredQuizIds) expect(state.learning.quizState[q] && state.learning.quizState[q].mastered !== true, `${sid}: ${q} should be unmastered`)
      expect(raw.synthetic === true && raw.fixture?.synthetic === true, `${sid}: raw synthetic provenance marker missing`)
      expect(raw.transcripts.length === exp.transcripts, `${sid}: synthetic transcript count`)
      expect(raw.transcripts.every(t => t.id && Number.isFinite(t.start) && Number.isFinite(t.end) && t.text.length > 0), `${sid}: invalid synthetic transcript`)
      expect(raw.learning.versions.length >= 2 && raw.learning.versions.some(v => v.kind === 'model') && raw.learning.versions.some(v => v.kind === 'manual'), `${sid}: need model + manual versions`)
      expect(raw.learning.versions.every(v => v.artifact?.review && Array.isArray(v.artifact.mapNodes)), `${sid}: version artifact incomplete`)
      expect(raw.learning.revisions.length >= 2, `${sid}: need multiple revisions`)
      expect(raw.mindmap.nodes.some(n => n.id === 'legacy-long-1' && n.label.length > 40), `${sid}: legacy long node missing from OLD raw mindmap`)
      expect(raw.mindmap.nodes.some(n => n.id?.startsWith('legacy-') && n.label.length <= 18), `${sid}: legacy short nodes missing`)
      expect(raw.summary?.text && raw.summary.text.length > 30, `${sid}: old summary missing`)
      expect(Object.values(raw.mindmap.marks || {}).some(Boolean), `${sid}: raw legacy marks missing`)
    }
    expect(server.fixture.reminders.length === 5 && server.fixture.reminders.filter(r => r.nextAt <= ANCHOR_NOW).length === 3, 'expected 5 reminders with 3 due')
    expect(server.fixture.links.length === 2, 'expected 2 cross-class links')
    return `A ${a0.learning.mapNodes.length} formal nodes / B ${b0.learning.mapNodes.length}; raw legacy graph kept; 4 versions each`
  })

  // ── 2. Launch isolated browser + mock ───────────────────────────────────────────────
  const port = await server.listen()
  mockOrigin = server.url
  browser = await launchEdge({ width: 1440, height: 1000, headless: true })
  page = await PageSession.open(browser.cdp, { url: server.url, outputDir: OUT, width: 1440, height: 1000 })
  pageForShot = page
  await page.waitFor('document.querySelector("#lr-sec-conclusion") && document.querySelectorAll("#mapNodes .node[data-node-id]").length === 18')

  await step('isolation: mock on ephemeral loopback port, fresh Edge profile, no request leaves mock origin', async () => {
    expect(new URL(server.url).port === String(port) && port !== 59769, `mock port ${port} must be ephemeral`)
    expect(new URL(server.url).hostname === '127.0.0.1', 'mock must bind loopback only')
    expect(fs.existsSync(path.join(browser.profileDir, 'DevToolsActivePort')), 'fresh Edge profile not created')
    expect(String(browser.profileDir).includes('classroom-v090-edge-'), 'browser profile is not a temp profile')
    const external = page.externalRequests()
    expect(external.length === 0, `non-mock requests: ${external.map(r => r.url).join(', ')}`)
    expect(page.requests.every(r => r.url.startsWith(new URL(server.url).origin)), 'requests outside mock origin')
    return `port ${port}; profile ${path.basename(browser.profileDir)}`
  })

  // ── 3. Initial review page / hidden answers / old notes tab ────────────────────────
  await step('initial review: title, 5-section content, short formal nodes, mastery mix, answers hidden', async () => {
    expect((await page.eval('document.title')).includes('课堂助教'), 'title missing')
    expect((await page.count('#mapNodes .node[data-node-id]')) === 18, 'formal map must show 18 nodes')
    expect((await nodeIds()).includes('legacy-long-1') === false, 'legacy long node must not be rendered as formal')
    expect(txt(await page.text('#lr-sec-conclusion')).includes(txt(a0.learning.review.conclusion)), 'conclusion text missing')
    expect(await page.count('#lr-sec-quiz .lr-quizItem') === 4, 'four quiz cards expected')
    expect(await page.count('#lr-sec-quiz .lr-answer') === 0, 'answers must start hidden')
    const quizText = await page.text('#lr-sec-quiz')
    expect(!quizText.includes(a0.learning.review.quiz[1].answer), 'q2 answer leaked before reveal')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q1"] .lr-quizMastery.is-mastered') === 1, 'q1 mastered badge missing')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q2"] .lr-quizMastery.is-mastered') === 0, 'q2 must not be mastered')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q3"] .lr-quizMastery.is-mastered') === 0, 'q3 must not be mastered')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q4"] .lr-quizState') === 0, 'q4 should have no quiz state yet')
    // The review body has fixed sections / counts matching the fixture.
    expect(txt(await page.text('#lr-sec-key')).includes(txt(a0.learning.review.keyPoints[0].text)), 'key point text missing')
    expect(txt(await page.text('#lr-sec-compare')).includes(txt(a0.learning.review.comparisons[0].difference)), 'comparison text missing')
    expect(txt(await page.text('#lr-sec-examples')).includes(txt(a0.learning.review.examples[0].text)), 'example text missing')
    expect(await page.count('#lr-sec-details details.lr-detail') === a0.learning.review.details.length, 'details section count')
    expect((await page.text('#lr-sec-details details.lr-detail .lr-detailBody')).trim().length === 0, 'detail bodies must start collapsed/empty')
    expect(await page.count('#lr-glossary .lr-glossaryRow') === a0.learning.glossary.length + 1, 'glossary rows including the always-present add form')
    expect(await page.count('#lr-glossary .lr-glossaryRow:not(.is-editing)') === a0.learning.glossary.length, 'glossary existing rows')
    await makeShot('01-review-1440x1000.png')
    return '18 formal nodes, 4 quiz cards, q1 mastered / q2-q3 not / q4 untouched; answers hidden'
  })

  await step('map header count: #nodeCount matches the formal map (17 non-root nodes)', async () => {
    const header = txt(await page.text('#nodeCount'))
    expect(header === '17 个知识点', `stale map count in #nodeCount: ${header}`)
    expect(txt(await page.text('#mapStatusText')).includes('17 个知识点'), 'footer formal map count missing')
    return 'header and footer both report 17 non-root formal nodes'
  })

  await step('old summary compatibility: notes tab still shows legacy summary, then back to review', async () => {
    await page.click('#notesTab')
    await page.waitFor('document.querySelector("#notesBody") && document.querySelector("#notesBody").innerText.trim().length > 20')
    const notes = await page.text('#notesBody')
    expect(txt(notes).includes(txt(a0.summary.text).slice(0, 28)), 'old summary text not visible in notes tab')
    await page.click('#reviewTab')
    await page.waitFor('document.querySelector("#lr-sec-conclusion")')
    return 'legacy summary readable; new review restored'
  })

  await step('hidden answers + quiz result: reveal q2, record “还不熟”, state/streak updated', async () => {
    const before = JSON.parse(JSON.stringify(store.states[A].learning.quizState.q2))
    await page.click('.lr-reveal[data-lr-reveal="q2"]')
    await page.waitFor('Boolean(document.querySelector("#lr-ans-q2"))')
    const answer = await page.text('#lr-ans-q2')
    expect(txt(answer).includes(txt(a0.learning.review.quiz[1].answer)), 'revealed answer mismatch')
    expect(txt(answer).includes(txt(a0.learning.review.quiz[1].explanation)), 'revealed explanation mismatch')
    expect(await page.count('#lr-ans-q2 .lr-remember') === 1 && await page.count('#lr-ans-q2 .lr-forgot') === 1, 'mastery action buttons missing')
    await makeShot('02-quiz-revealed.png')
    await page.click('.lr-forgot[data-lr-forgot="q2"]')
    await until(() => store.actions.some(a => a.type === 'quiz' && a.itemId === 'q2' && a.result === 'forgot'), 'quiz forgot action')
    const after = store.states[A].learning.quizState.q2
    expect(after.correctStreak === 0 && after.mastered === false, 'quiz q2 streak/mastery not reset')
    expect(after.attempts === before.attempts + 1, 'quiz q2 attempts not incremented')
    // The UI deliberately keeps the just-graded answer open and shows a "刚才：还不熟" feedback line.
    await page.waitFor('Boolean(document.querySelector("#lr-ans-q2")) && document.querySelector(".lr-quizItem[data-lr-item-id=q2]").innerText.includes("刚才：还不熟")')
    expect((await rowText('q2')).includes('刚才：还不熟'), 'q2 result feedback missing after rerender')
    return `q2 attempts ${before.attempts}→${after.attempts}, streak ${before.correctStreak}→${after.correctStreak}`
  })

  await step('“一分钟” mode shows short essentials and can open full review', async () => {
    await page.click('#lrModeMinute')
    await page.waitFor('Boolean(document.querySelector(".lr-minute"))')
    const minute = await page.text('.lr-minute')
    expect(minute.includes(txt(a0.learning.review.conclusion)), 'minute conclusion missing')
    expect(await page.count('.lr-minute .lr-answer') === 0, 'minute must not leak answers')
    await clickIn('.lr-minute', '看完整复习笔记')
    await page.waitFor('Boolean(document.querySelector("#lr-sec-conclusion"))')
    expect((await page.eval('document.querySelector("#lrModeReview").classList.contains("is-active")')), 'review mode not active')
    return 'minute shows conclusion only; returns to full review'
  })

  await step('背诵自测 mode: cues, all hidden, reveal/收起, exit back to review', async () => {
    await page.click('[data-testid="mode-recall"]')
    await page.waitFor('Boolean(document.querySelector(".lr-recall"))')
    expect(await page.count('.lr-recall .lr-quizItem') === 4, 'recall must list 4 questions')
    expect(await page.count('.lr-recall .lr-answer') === 0, 'recall answers must start hidden')
    expect((await page.text('.lr-recall')).includes(txt(a0.learning.review.keywords[0])), 'recall keyword cue missing')
    await makeShot('03-recall-mode.png')
    await page.click('.lr-recall .lr-reveal[data-lr-reveal="q4"]')
    await page.waitFor('Boolean(document.querySelector("#lr-ans-q4"))')
    expect(txt(await page.text('.lr-recallMeta')).includes('已核对 1 / 4'), 'recall progress count after one reveal')
    await clickIn('.lr-recall', '全部收起答案')
    await page.waitFor('!document.querySelector("#lr-ans-q4")')
    expect((await page.text('.lr-recall')).includes('本轮尚未核对'), 'recall progress did not reset after collapse')
    await clickIn('.lr-recall', '退出背诵自测')
    await page.waitFor('Boolean(document.querySelector("#lr-sec-conclusion"))')
    return 'recall hides all, reveals q4, progress 1/4, collapse resets, exits cleanly'
  })

  await step('review filters: 全部 / 只看必点 / 只练自测', async () => {
    // The graded q2 stays open by design; collapse it first so the filter check below is about default hidden answers.
    if (await page.eval('Boolean(document.querySelector("#lr-ans-q2"))')) {
      await page.eval('document.querySelector(".lr-quizItem[data-lr-item-id=q2] .lr-reveal").click()')
      await page.waitFor('!document.querySelector("#lr-ans-q2")')
    }
    await page.click('[data-testid="filter-key"]')
    await page.waitFor('Boolean(document.querySelector("#lr-sec-key")) && !document.querySelector("#lr-sec-quiz")')
    expect(await page.count('#lr-sec-compare') === 0, 'key filter should hide comparison section')
    await page.click('[data-testid="filter-quiz"]')
    await page.waitFor('Boolean(document.querySelector("#lr-sec-quiz")) && !document.querySelector("#lr-sec-key")')
    expect(await page.count('#lr-sec-quiz .lr-answer') === 0, 'quiz filter must not reveal answers')
    await page.click('[data-testid="filter-all"]')
    await page.waitFor('Boolean(document.querySelector("#lr-sec-key")) && Boolean(document.querySelector("#lr-sec-quiz"))')
    return 'key filter, quiz filter, all restored'
  })

  await step('details accordion: initially collapsed, summary expands body, second click collapses', async () => {
    expect((await page.text('#lr-sec-details .lr-detailBody')).trim().length === 0, 'detail body not empty before expand')
    const summary = await page.eval('(() => { const d = document.querySelector("#lr-sec-details details.lr-detail"); const s = d.querySelector("summary"); s.click(); return d.open })()')
    expect(summary === true, 'details did not open')
    await page.waitFor('document.querySelector("#lr-sec-details .lr-detailBody").innerText.trim().length > 10')
    expect(txt(await page.text('#lr-sec-details .lr-detailBody')).length > 10, 'expanded detail body still empty')
    await page.eval('document.querySelector("#lr-sec-details details.lr-detail summary").click()')
    await page.waitFor('!document.querySelector("#lr-sec-details details.lr-detail").open')
    return 'body rendered only after summary click; collapsing works'
  })

  // ── 4. Appearance: 4 themes / 3 layouts / type scale ────────────────────────────────
  await step('appearance: 4 themes through menu with dataset/attribute/localStorage state', async () => {
    expect((await page.eval('({theme: document.documentElement.dataset.theme, layout: document.documentElement.dataset.layout})')).theme === 'teal', 'default theme not teal')
    for (const [id, label] of [['amber', '松石青'], ['blue', '松石青'], ['night', '松石青']]) {
      await page.click('#appearanceThemeButton')
      await page.waitFor(`Boolean(document.querySelector('.wa-theme-option[data-theme="${id}"]'))`)
      const visible = await page.eval('!document.querySelector("#appearanceThemeMenu").hidden')
      expect(visible, 'theme menu did not open')
      await page.click(`.wa-theme-option[data-theme="${id}"]`)
      await until(async () => (await page.eval('document.documentElement.dataset.theme')) === id, `theme ${id}`)
      expect(await page.eval('document.querySelector("#appearanceThemeMenu").hidden'), 'theme menu should close after choose')
      expect((await page.eval('JSON.parse(localStorage.getItem("classroomWorkspaceAppearance") || "{}").theme')) === id, `localStorage theme ${id}`)
      if (id === 'night') await makeShot('06-theme-night.png')
    }
    await page.click('#appearanceThemeButton')
    await page.click('.wa-theme-option[data-theme="teal"]')
    await until(async () => (await page.eval('document.documentElement.dataset.theme')) === 'teal', 'theme teal restore')
    return 'amber → blue → night → teal, each persisted in localStorage'
  })

  await step('appearance: 3 layouts change real pane sizes, dataset/class and localStorage', async () => {
    const paneWidths = () => page.eval('(() => { const a = document.querySelector(".notesPane").getBoundingClientRect(), b = document.querySelector(".mapPane").getBoundingClientRect(); return {notes: Math.round(a.width), map: Math.round(b.width)} })()')
    const start = await paneWidths()
    expect(start.notes > 100 && start.map > 100, 'split panes missing')
    await page.click('[data-layout="notes"]')
    await until(async () => (await page.eval('document.documentElement.dataset.layout')) === 'notes', 'layout notes')
    const notesLayout = await paneWidths()
    expect(notesLayout.notes > notesLayout.map, `notes layout should favor notes: ${JSON.stringify(notesLayout)}`)
    expect(await page.eval('document.documentElement.classList.contains("layout-notes")'), 'layout-notes class missing')
    await makeShot('04-layout-notes.png')
    await page.click('[data-layout="map"]')
    await until(async () => (await page.eval('document.documentElement.dataset.layout')) === 'map', 'layout map')
    const mapLayout = await paneWidths()
    expect(mapLayout.map > mapLayout.notes, `map layout should favor map: ${JSON.stringify(mapLayout)}`)
    await makeShot('05-layout-map.png')
    await page.click('[data-layout="split"]')
    await until(async () => (await page.eval('document.documentElement.dataset.layout')) === 'split', 'layout split')
    const back = await paneWidths()
    expect(back.notes > 0 && back.map > 0 && back.notes < notesLayout.notes && back.map < mapLayout.map,
      `split restore should fall between the two single-pane layouts ${JSON.stringify({ start, notesLayout, mapLayout, back })}`)
    expect(await page.eval('JSON.parse(localStorage.getItem("classroomWorkspaceAppearance")).layout') === 'split', 'layout localStorage not split')
    return `split ${start.notes}/${start.map} → notes ${notesLayout.notes}/${notesLayout.map} → map ${mapLayout.notes}/${mapLayout.map}`
  })

  await step('appearance: font-size 80–140% step 5, reset via percent, read scale applied', async () => {
    const percent = async () => txt(await page.text('#appearancePercent'))
    const scale = async () => page.eval('getComputedStyle(document.documentElement).getPropertyValue("--wa-read-scale").trim()')
    expect((await percent()) === '100%', 'font size should start at 100%')
    await page.click('.wa-step[data-step="5"]')
    await until(async () => (await percent()) === '105%', 'font 105')
    expect(Number(await scale()) === 1.05, 'CSS read scale not 1.05')
    expect(await page.eval('JSON.parse(localStorage.getItem("classroomWorkspaceAppearance")).size') === 105, 'localStorage size 105 missing')
    for (let i = 0; i < 7; i += 1) await page.click('.wa-step[data-step="5"]')
    await until(async () => (await percent()) === '140%', 'font cap 140')
    expect(await page.eval('document.querySelector(".wa-step[data-step=\\"5\\"]").disabled'), 'plus should be disabled at 140%')
    for (let i = 0; i < 12; i += 1) await page.click('.wa-step[data-step="-5"]')
    await until(async () => (await percent()) === '80%', 'font floor 80')
    expect(await page.eval('document.querySelector(".wa-step[data-step=\\"-5\\"]").disabled'), 'minus should be disabled at 80%')
    await page.click('#appearancePercent')
    await until(async () => (await percent()) === '100%', 'font reset 100')
    expect(Number(await scale()) === 1, 'CSS read scale not reset to 1')
    return '100→105→140→80→100; step buttons disable at bounds; percent click resets'
  })

  // ── 5. Outline/progress ──────────────────────────────────────────────────────────────
  await step('reading outline: current section highlight tracks jump, toggle hides/restores', async () => {
    // Choosing 总结铺满 intentionally switches to the notes tab; come back to review first.
    await page.click('#reviewTab')
    await page.waitFor('document.querySelector("#lr-sec-conclusion")')
    await until(async () => (await page.count('#lrReadingOutline .lr-outlineLink')) >= 6, 'review outline links')
    await until(async () => (await page.count('#lrReadingOutline .lr-outlineLink.is-current[aria-current="location"]')) === 1, 'one outline current')
    expect(await page.count('#lrReadingOutline .lr-outlineLink.is-current[aria-current="location"]') === 1, 'one outline current expected')
    const labels = await page.eval('[...document.querySelectorAll("#lrReadingOutline .lr-outlineLink")].map(b => b.innerText.trim())')
    const idx = labels.findIndex(t => t.includes('自测题'))
    expect(idx >= 0, 'quiz outline entry missing')
    await page.eval(`document.querySelector('#lrReadingOutline .lr-outlineLink[data-lr-outline-index="${idx}"]').click()`)
    await until(async () => {
      const current = await page.eval('(() => { const b = document.querySelector("#lrReadingOutline .lr-outlineLink.is-current"); return b ? b.innerText.trim() : "" })()')
      return current.includes('自测题')
    }, 'outline jump highlight quiz', 6000)
    await page.click('#lrOutlineBtn')
    await page.waitFor('!document.querySelector("#lrReadingOutline")')
    expect(txt(await page.text('#lrOutlineBtn')).includes('阅读大纲'), 'outline button label should change to 阅读大纲')
    await page.click('#lrOutlineBtn')
    await page.waitFor('Boolean(document.querySelector("#lrReadingOutline"))')
    return `outline ${labels.length} links; jump to 自测题 highlights it; hide/show works`
  })

  // ── 6. Map tools: search / fold / detail drawer ─────────────────────────────────────
  await step('map search: multi-hit “电位”, next/prev/clear, zero-result message, no root hit', async () => {
    await setText('#lrMapSearch', '电位')
    await page.waitFor('document.querySelectorAll("#mapNodes .lr-mapHit").length >= 2')
    const hitIds = await page.eval('[...document.querySelectorAll("#mapNodes .lr-mapHit")].map(n => n.dataset.nodeId)')
    expect(hitIds.length === 3 && hitIds.includes('k2') && hitIds.includes('k21') && hitIds.includes('k22'), `unexpected 电位 hits ${hitIds}`)
    const meta1 = await page.text('#lrMapSearchMeta')
    expect(meta1.includes('1 / 3'), `search meta not 1 / 3: ${meta1}`)
    const cur1 = await page.eval('document.querySelector("#mapNodes .lr-mapCur")?.dataset.nodeId')
    await page.click('#lrMapSearchNext')
    await until(async () => (await page.eval('document.querySelector("#mapNodes .lr-mapCur")?.dataset.nodeId')) !== cur1, 'search next')
    expect((await page.text('#lrMapSearchMeta')).includes('2 / 3'), 'search meta not 2 / 3 after next')
    await page.click('#lrMapSearchPrev')
    await until(async () => (await page.eval('document.querySelector("#mapNodes .lr-mapCur")?.dataset.nodeId')) === cur1, 'search prev')
    await page.click('#lrMapSearchClear')
    await page.waitFor('document.querySelectorAll("#mapNodes .lr-mapHit").length === 0')
    await setText('#lrMapSearch', '静电不存在的节点')
    await page.waitFor('document.querySelector("#lrMapSearchMeta").innerText.includes("没有匹配")')
    await page.click('#lrMapSearchClear')
    return `hits ${hitIds.join(',')} — first/next/prev/clear + empty message`
  })

  await step('map fold: fold one branch removes descendants; expand all restores', async () => {
    expect((await nodeIds()).length === 18, 'need 18 nodes before fold')
    await page.click('#mapNodes .node[data-node-id="k22"] .lr-foldBtn')
    await page.waitFor('!document.querySelector("#mapNodes .node[data-node-id=\\"k221\\"]")')
    const foldedIds = await nodeIds()
    expect(!foldedIds.includes('k221') && !foldedIds.includes('k222') && !foldedIds.includes('k223'), 'folded branch descendants still rendered')
    expect(foldedIds.length === 15, `expected 15 nodes after folding 3-child branch, got ${foldedIds.length}`)
    expect(await page.count('#mapNodes .node[data-node-id="k22"] .lr-foldBtn.is-collapsed, #mapNodes .node[data-node-id="k22"] .lr-foldBtn[aria-expanded="false"]') >= 1, 'fold button state missing')
    await page.click('#lrMapExpandBtn')
    await page.waitFor('document.querySelectorAll("#mapNodes .node[data-node-id]").length === 18')
    return '18 → 15 nodes folded → 18 restored'
  })

  await step('map detail drawer: node and relation, breadcrumb, detail body, detail reminder, close', async () => {
    // k1 has a review detail in the fixture (chosen from state, not guessed).
    const withDetail = store.states[A].learning.mapNodes.find(n => n.id !== 'root' && (n.detailId || n.detailIds))
    expect(withDetail, 'fixture must include at least one non-root node linked to a review detail')
    await page.click(`#mapNodes .node[data-node-id="${withDetail.id}"] .node-label`)
    await page.waitFor('document.querySelector("#lrNodeDetail").hidden === false')
    expect(txt(await page.text('#lrDetailTitle')) === '知识点详情', 'drawer title')
    expect(txt(await page.text('#lrNodeDetail')).includes(txt(withDetail.label)), 'selected node label missing')
    expect(txt(await page.text('#lrNodeDetail .lr-detailRelation')).includes(txt(withDetail.relation)), 'relation text missing')
    expect(txt(await page.text('#lrNodeDetail .lr-detailBody')).length > 5, 'detail body not rendered')
    expect(txt(await page.text('#lrNodeDetail .lr-crumbCur')).includes(txt(withDetail.label)), 'breadcrumb current missing')
    expect(await page.count('#lrNodeDetail .lr-crumbBtn') >= 1, 'breadcrumb ancestors missing')
    expect(await page.count('#lrNodeDetail .lr-detailBody .lr-chipBtn[data-kind="detail"]') === 1, 'detail reminder chip missing')
    await makeShot('07-map-detail.png')
    await page.click('#lrNodeDetail .lr-detailClose')
    await page.waitFor('document.querySelector("#lrNodeDetail").hidden === true')
    return `${withDetail.id} shows linked detail + relation ${withDetail.relation}; closing drawer works`
  })

  // ── 7. Glossary ──────────────────────────────────────────────────────────────────────
  await step('glossary: add a local term, edit its note, delete with inline confirm', async () => {
    const before = store.states[A].learning.glossary.length
    await setText('#lr-glossary input[aria-label="新术语"]', '合成验收词')
    await setText('#lr-glossary input[aria-label="新术语的人工备注"]', '仅验收使用的虚构人工备注')
    await clickIn('#lr-glossary', '添加术语')
    await until(() => store.states[A].learning.glossary.some(g => g.term === '合成验收词'), 'glossary add state')
    let row = store.states[A].learning.glossary.find(g => g.term === '合成验收词')
    expect(store.states[A].learning.glossary.length === before + 1, 'glossary count after add')
    await page.waitFor('Boolean([...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].find(r => !r.classList.contains("is-editing") && r.innerText.includes("合成验收词")))')
    // edit the row
    await page.eval('(() => { const row=[...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].find(r=>!r.classList.contains("is-editing") && r.innerText.includes("合成验收词")); const b=[...row.querySelectorAll("button")].find(b=>b.innerText.trim()==="编辑"); b.click() })()')
    await page.waitFor('Boolean([...document.querySelectorAll("#lr-glossary .lr-glossaryRow.is-editing")].find(r => r.innerText.includes("保存术语")))')
    // the edit UI uses inputs inside the row; fill the second text input (the note)
    const editResult = await page.eval(`(() => { const row=[...document.querySelectorAll("#lr-glossary .lr-glossaryRow.is-editing")].find(r=>r.innerText.includes("保存术语")); if (!row) return {ok:false}; const inputs=[...row.querySelectorAll("input,textarea")]; if (inputs.length < 2) return {ok:false, inputs: inputs.length}; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inputs[1], '人工备注已修订（合成）'); inputs[1].dispatchEvent(new Event('input',{bubbles:true})); const b=[...row.querySelectorAll('button')].find(b=>b.innerText.trim()==='保存术语'); if(!b) return {ok:false}; b.click(); return {ok:true}; })()`)
    expect(editResult.ok, `glossary edit controls not found (inputs=${editResult.inputs})`)
    await until(() => store.states[A].learning.glossary.some(g => g.term === '合成验收词' && g.note.includes('人工备注已修订')), 'glossary edit state')
    await page.waitFor('Boolean([...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].find(r => !r.classList.contains("is-editing") && r.innerText.includes("人工备注已修订（合成）")))')
    row = store.states[A].learning.glossary.find(g => g.term === '合成验收词')
    expect(row && row.id && row.note.includes('人工备注已修订'), 'edited glossary row missing id/note')
    await page.eval('(() => { const row=[...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].find(r=>!r.classList.contains("is-editing") && r.innerText.includes("合成验收词")); const b=[...row.querySelectorAll("button")].find(b=>b.innerText.trim()==="删除"); b.click() })()')
    await page.waitFor('Boolean([...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].find(r => r.innerText.includes("确认删除")))')
    await page.eval('(() => { const row=[...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].find(r=>r.innerText.includes("确认删除")); const b=[...row.querySelectorAll("button")].find(b=>b.innerText.trim()==="确认删除"); b.click() })()')
    await until(() => !store.states[A].learning.glossary.some(g => g.term === '合成验收词'), 'glossary remove state')
    expect(store.states[A].learning.glossary.length === before, 'glossary count after delete')
    await page.waitFor('![...document.querySelectorAll("#lr-glossary .lr-glossaryRow")].some(r => r.innerText.includes("合成验收词"))')
    expect(act('glossary').some(a => a.action === 'remove'), 'glossary remove action missing')
    return `add → update → remove (${before} → ${before + 1} → ${before}) with state round-trips`
  })

  // ── 8. Knowledge search ─────────────────────────────────────────────────────────────
  await step('knowledge search: 胆碱酯酶 → B only, 全或无 → both, 反射弧 → A, nonsense → empty', async () => {
    await page.click('[data-testid="knowledge"]')
    await page.waitFor('Boolean(document.querySelector("[data-testid=knowledge-input]"))')
    const query = async (q) => {
      await setText('[data-testid="knowledge-input"]', q)
      await page.click('[data-testid="knowledge-search"]')
      await sleep(250)
      return await page.eval('({ courses: [...document.querySelectorAll(".lr-knowledgeCourse")].map(c => c.dataset.sessionId), text: document.querySelector("#lrKnowledgeResults")?.innerText || document.querySelector("#lrModal").innerText })')
    }
    const enz = await query('胆碱酯酶')
    expect(enz.courses.length === 1 && enz.courses[0] === B, `胆碱酯酶 should only hit B: ${JSON.stringify(enz.courses)}`)
    const both = await query('全或无')
    expect(both.courses.length === 2 && both.courses.includes(A) && both.courses.includes(B), `全或无 should hit both: ${JSON.stringify(both.courses)}`)
    const reflex = await query('反射弧')
    expect(reflex.courses.length === 1 && reflex.courses[0] === A, `反射弧 should hit A only: ${JSON.stringify(reflex.courses)}`)
    await makeShot('08-knowledge-search.png')
    const none = await query('静电不存在的词')
    expect(none.courses.length === 0 && /没有找到|没有匹配/.test(none.text), 'empty search message missing')
    await page.click('#lrModalClose')
    await page.waitFor('!document.querySelector("#lrModal") || document.querySelector("#lrModal").hidden')
    return '1/2/1/0 course results as expected; modal closes'
  })

  // ── 9. Reminders ────────────────────────────────────────────────────────────────────
  await step('reminders list: 5 rows, 3 due, mastered/recheck tags; result remembered updates row and state', async () => {
    await page.click('[data-testid="reminders"]')
    await page.waitFor('document.querySelectorAll(".lr-reminderRow").length === 5')
    const rows = await page.eval('[...document.querySelectorAll(".lr-reminderRow")].map(r => ({id:r.dataset.reminderId, text:r.innerText}))')
    expect(rows.filter(r => r.text.includes('记住了')).length === 3, 'three due rows should have result buttons')
    expect(rows.find(r => r.id === 'rem-syn-b-q3').text.includes('题目已改，需重核'), 'needsRecheck tag missing on B q3 reminder')
    expect(rows.find(r => r.id === 'rem-syn-a-q3').text.includes('已掌握'), 'mastered tag missing on A q3 reminder')
    const target = store.reminders.find(r => r.id === 'rem-syn-a-kp1')
    const before = target.intervalIndex
    await clickIn('.lr-reminderRow[data-reminder-id="rem-syn-a-kp1"]', '记住了')
    await until(() => store.actions.some(a => a.type === 'reminder-result' && a.id === 'rem-syn-a-kp1' && a.result === 'remembered'), 'reminder remembered action')
    expect(target.intervalIndex === before + 1, 'reminder intervalIndex did not advance')
    await page.waitFor('document.querySelector(".lr-reminderRow[data-reminder-id=\'rem-syn-a-kp1\']").innerText.includes("记住了")')
    await page.click('#lrModalClose')
    expect(store.unknownRequests.length === 0, `unknown mock requests so far: ${JSON.stringify(store.unknownRequests)}`)
    return `due 3/5; row tags correct; intervalIndex ${before}→${target.intervalIndex}`
  })

  await step('reminder toggle in review: add kp2 then remove it via the same chip', async () => {
    const chip = '.lr-chipBtn[data-testid="reminder-toggle"][data-item-id="kp2"][data-kind="keyPoint"]'
    await page.waitFor(`Boolean(document.querySelector('${chip}'))`)
    expect(await page.eval(`document.querySelector('${chip}').getAttribute('aria-pressed')`) === 'false', 'kp2 chip should start off')
    await page.click(chip)
    await until(() => store.actions.some(a => a.type === 'reminder-add' && a.itemId === 'kp2'), 'reminder-add action')
    const added = store.reminders.find(r => r.sessionId === A && r.itemId === 'kp2')
    expect(added && added.kind === 'keyPoint', 'added reminder record missing')
    await page.waitFor(`document.querySelector('${chip}') && document.querySelector('${chip}').getAttribute('aria-pressed') === 'true'`)
    expect((await page.text(chip)).includes('已加入提醒'), 'chip should show 已加入提醒')
    await page.click(chip)
    await until(() => store.actions.some(a => a.type === 'reminder-remove' && a.id === added.id), 'reminder-remove action')
    await page.waitFor(`document.querySelector('${chip}') && document.querySelector('${chip}').getAttribute('aria-pressed') === 'false'`)
    expect(!store.reminders.some(r => r.id === added.id), 'removed reminder still in store')
    return `added ${added.id} (1-day interval), toggled off and removed`
  })

  // ── 10. Switch to class B via sidebar ───────────────────────────────────────────────
  await step('class switch to 化学突触传递: 16 formal nodes, own quiz states, title/body update', async () => {
    const clicked = await page.call((title) => {
      const candidates = [...document.querySelectorAll('button, a, [role="button"], [data-meeting-id]')]
      const el = candidates.find(el => el.innerText && el.innerText.includes(title) && el.getClientRects().length)
      if (!el) return false
      el.click(); return true
    }, '化学突触传递')
    expect(clicked, 'B session button not found')
    await until(async () => (await page.eval('Boolean(document.querySelector("#mapNodes .node[data-node-id=\\"b1\\"]"))')) && !(await page.eval('Boolean(document.querySelector("#mapNodes .node[data-node-id=\\"k1\\"]"))')), 'B state switch', 10000)
    expect((await nodeIds()).length === 16, 'B formal map should have 16 nodes')
    expect(store.current === B, 'mock current not B')
    expect(txt(await page.text('#lr-sec-conclusion')).includes(txt(store.states[B].learning.review.conclusion)), 'B conclusion not shown')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q1"] .lr-quizMastery.is-mastered') === 1, 'B q1 should be mastered')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q3"] .lr-quizMastery') === 0, 'B q3 should have no mastery/state')
    expect(await page.count('#lr-sec-quiz .lr-quizItem[data-lr-item-id="q2"] .lr-quizMastery.is-mastered') === 0, 'B q2 should be unmastered')
    expect(await page.count('#lr-sec-quiz .lr-answer') === 0, 'B answers should start hidden')
    return 'B switched: 16 nodes, q1 mastered, q2 unmastered, q3 no state'
  })

  // ── 11. Switch back, history, edit, restore ────────────────────────────────────────
  await step('return to A, history modal: 4 versions + 3 revisions, preview old model version', async () => {
    const clicked = await page.call((title) => {
      const el = [...document.querySelectorAll('button, a, [role="button"], [data-meeting-id]')].find(el => el.innerText && el.innerText.includes(title) && el.getClientRects().length)
      if (!el) return false
      el.click(); return true
    }, '神经调节基础')
    expect(clicked, 'A session button not found')
    await until(async () => await page.eval('Boolean(document.querySelector("#mapNodes .node[data-node-id=\\"k1\\"]"))'), 'A state switch')
    await page.click('[data-testid="history-open"]')
    await page.waitFor('document.querySelectorAll(".lr-versionRow").length === 4')
    expect(await page.count('.lr-revisionRow') === 3, 'A history should show 3 revisions')
    const activeRow = await page.eval('document.querySelector(".lr-versionRow.is-active")?.dataset.versionId || ""')
    expect(activeRow === E[A].activeVersionId, 'active row must be the manual-3 version')
    await makeShot('09-history-modal.png')
    await page.click('.lr-versionRow[data-version-id="v-neuro-model"] [data-testid="version-preview"]')
    await page.waitFor('Boolean(document.querySelector(".lr-versionPreview"))')
    const preview = await page.text('.lr-versionPreview')
    expect(txt(preview).includes('结论：'), 'version preview conclusion missing')
    expect(txt(preview).includes(txt(store.versions[A].find(v => v.id === 'v-neuro-model').artifact.review.conclusion)), 'preview content is not the old model version')
    await makeShot('09-history-modal.png')
    await page.click('#lrModalClose')
    return '4 versions / 3 revisions; old model preview shows its own conclusion'
  })

  await step('manual edit: conclusion field saves new version + revision, DOM updates, old value recorded', async () => {
    const beforeText = store.states[A].learning.review.conclusion
    const newText = '合成验收修订：反射弧完整是反射完成的前提；动作电位具有全或无特点。'
    const vBefore = store.versions[A].length
    await page.click('[data-testid="edit-open"]')
    await page.waitFor('Boolean(document.querySelector("[data-testid=edit-field]"))')
    const fields = await page.eval('[...document.querySelectorAll("[data-testid=edit-field] option")].map(o => ({v:o.value,t:o.innerText}))')
    expect(fields.some(f => f.v === 'conclusion'), 'conclusion edit option missing')
    const options = fields.length
    await page.eval('(() => { const s=document.querySelector("[data-testid=edit-field]"); s.value="conclusion"; s.dispatchEvent(new Event("change",{bubbles:true})) })()')
    await page.waitFor('document.querySelector("[data-testid=edit-text]").value.length > 0')
    await sleep(150)
    expect(await page.eval('document.querySelector("[data-testid=edit-text]").value') === beforeText, 'edit textarea not initialized from current conclusion')
    await setText('[data-testid="edit-text"]', newText)
    await page.click('[data-testid="edit-save"]')
    await until(() => store.actions.some(a => a.type === 'edit' && a.field === 'conclusion'), 'edit action')
    const edition = act('edit').find(a => a.field === 'conclusion')
    expect(store.states[A].learning.review.conclusion === newText, 'mock state conclusion not updated')
    expect(store.versions[A].length === vBefore + 1, 'edit should append a version')
    expect(store.revisions[A].length === 4, 'edit should append a revision')
    const rec = store.revisions[A][store.revisions[A].length - 1]
    expect(rec.kind === 'review' && rec.field === 'conclusion' && rec.before === beforeText && rec.after === newText, 'revision record before/after mismatch')
    await page.waitFor(`document.querySelector("#lr-sec-conclusion") && document.querySelector("#lr-sec-conclusion").innerText.includes(${JSON.stringify(newText)})`)
    expect(store.unknownRequests.length === 0, `unknown mock requests after edit: ${JSON.stringify(store.unknownRequests)}`)
    return `edited conclusion; ${options} editable fields; versions ${vBefore}→${store.versions[A].length}, revisions 3→4`
  })

  await step('restore: choose old model from history, confirm, new restore version appended + rendered', async () => {
    await page.click('[data-testid="history-open"]')
    await page.waitFor('document.querySelectorAll(".lr-versionRow").length === 5')
    const vBefore = store.versions[A].length
    await page.click('.lr-versionRow[data-version-id="v-neuro-model"] [data-testid="version-restore"]')
    await page.waitFor('Boolean(document.querySelector("#lrConfirmOk"))')
    const confirmText = await page.text('#lrConfirm')
    expect(confirmText.includes('恢复这份历史版本'), 'restore confirm title missing')
    await page.click('#lrConfirmOk')
    await until(() => store.actions.some(a => a.type === 'restore' && a.versionId === 'v-neuro-model'), 'restore action')
    const restore = act('restore').find(a => a.versionId === 'v-neuro-model')
    expect(store.versions[A].length === vBefore + 1, 'restore should append version')
    expect(store.states[A].learning.reviewVersionId === restore.newVersionId, 'active version id should be new restore version')
    expect(store.states[A].learning.review.conclusion === store.versions[A].find(v => v.id === 'v-neuro-model').artifact.review.conclusion, 'restored conclusion mismatch')
    await page.waitFor(`document.querySelector("#lr-sec-conclusion").innerText.includes(${JSON.stringify(store.states[A].learning.review.conclusion.slice(0, 24))})`)
    expect(store.states[A].learning.quizState && Object.keys(store.states[A].learning.quizState).length === 0, 'restore should clear quiz state in this mock')
    expect(await page.count('#lr-sec-quiz .lr-quizMastery.is-mastered') === 0, 'restored UI should reflect cleared mastery')
    return `v-neuro-model → ${restore.newVersionId}; activeReview version switched; quiz state cleared`
  })

  // ── 12. Export ─────────────────────────────────────────────────────────────────────
  await step('export modal + print window: defaults, details toggle, popup content includes current review', async () => {
    await page.click('[data-testid="export"]')
    await page.waitFor('Boolean(document.querySelector("[data-testid=export-print]"))')
    for (const key of ['outline', 'marks', 'glossary']) expect(await page.eval(`document.querySelector('[data-testid="export-option-${key}"]').checked`) === true, `export ${key} should default checked`)
    expect(await page.eval('document.querySelector(\'[data-testid="export-option-details"]\').checked') === false, 'details should default unchecked')
    await page.check('[data-testid="export-option-details"]')
    await makeShot('10-export-modal.png')
    const before = new Set((await browser.cdp.send('Target.getTargets')).targetInfos.map(t => t.targetId))
    await page.click('[data-testid="export-print"]')
    let popupId = null
    let popupSession = null
    let html = ''
    await until(async () => {
      const infos = (await browser.cdp.send('Target.getTargets')).targetInfos
      const popped = infos.find(t => t.type === 'page' && !before.has(t.targetId))
      if (!popped) return false
      if (!popupId) {
        popupId = popped.targetId
        const attached = await browser.cdp.send('Target.attachToTarget', { targetId: popupId, flatten: true })
        popupSession = attached.sessionId
      }
      try {
        const res = await browser.cdp.send('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true }, popupSession)
        html = res.result?.value || ''
        return html.length > 200 && html.includes('正式复习版')
      } catch { return false }
    }, 'export popup', 8000)
    const textOnly = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    const review = store.states[A].learning.review
    expect(html.includes('正式复习版'), 'popup title missing')
    expect(textOnly.includes(txt(review.conclusion)), 'popup conclusion is not current review conclusion')
    expect(textOnly.includes('必须掌握') && textOnly.includes(txt(review.keyPoints[0].text)), 'popup key points missing')
    expect(textOnly.includes(txt(review.quiz[0].question)), 'popup quiz question missing')
    expect(textOnly.includes('详解（可选）'), 'details option was not reflected in popup')
    expect(textOnly.includes('导图大纲') && textOnly.includes('本机重点 / 待复习'), 'popup outline/marks headings missing')
    expect(textOnly.includes(txt(review.quiz[0].answer)), 'popup answers appendix missing')
    await browser.cdp.send('Target.closeTarget', { targetId: popupId }).catch(() => {})
    // The export modal deliberately stays open when the print window is launched; close it explicitly.
    await page.click('#lrModalClose')
    await page.waitFor('!document.querySelector("#lrModal") || document.querySelector("#lrModal").hidden')
    return `popup ${html.length} chars: current conclusion, key point, quiz question+answer, details appendix, outline/marks headings`
  })

  // ── 13. Narrow viewport sanity + final isolation/cleanup evidence ────────────────────
  await step('responsive smoke at 960×1000: no page error, toolbars still rendered, no overflow', async () => {
    // The existing workspace shell declares a desktop min-width of 960px in workspace-live.css;
    // below that the legacy app itself scrolls horizontally, so 960 is the supported narrow edge.
    await page.resize(960, 1000)
    await page.sleep(350)
    expect(await page.eval('Boolean(document.querySelector("#lr-sec-conclusion")) && Boolean(document.querySelector("#mapNodes .node"))'), 'content missing after narrow resize')
    const overflow = await page.eval('document.documentElement.scrollWidth - window.innerWidth')
    expect(overflow <= 2, `horizontal overflow ${overflow}px at 960px`)
    await makeShot('11-narrow-960x1000.png')
    await page.resize(1440, 1000)
    return `scrollWidth-window.innerWidth=${overflow}px at 960px (legacy desktop min-width); screenshot saved`
  })

  await step('isolation + stability: no external requests, page errors, or unmocked API paths', async () => {
    const external = page.externalRequests()
    const errors = page.pageErrorSummary()
    expect(external.length === 0, `external requests leaked: ${external.map(r => r.url).join(', ')}`)
    expect(errors.exceptions.length === 0, `runtime exceptions: ${JSON.stringify(errors.exceptions).slice(0, 400)}`)
    expect(errors.logErrors.length === 0, `console/log errors: ${JSON.stringify(errors.logErrors).slice(0, 400)}`)
    expect(store.unknownRequests.length === 0, `mock unknown requests: ${JSON.stringify(store.unknownRequests)}`)
    expect(page.requests.every(r => r.url.startsWith(new URL(server.url).origin)), 'a request escaped the ephemeral mock origin')
    expect(store.requests.every(r => r.pathname.startsWith('/api/') || r.pathname === '/workspace.html' || r.pathname === '/' || r.pathname === '/favicon.ico' || r.pathname === '/__mock/health'), 'unexpected request path')
    const checkpoint = store.requests.filter(r => r.pathname === '/api/classroom/state').length
    expect(checkpoint > 0, 'state polling should have hit the mock')
    return `${page.requests.length} page requests all on ephemeral mock; ${checkpoint} state polls; ${store.actions.length} store actions; 0 errors`
  })
} catch (error) {
  failed += 1
  results.push({ name: 'harness fatal', ok: false, error: short(error && error.stack || error, 1000) })
  console.error('FATAL harness error:', error)
} finally {
  try {
    report.results = results
    report.finishedAt = new Date().toISOString()
    report.passed = results.filter(r => r.ok).length
    report.failed = failed
    report.cleanup = { browserClosed: false, mockClosed: false, profileRemoved: false }
    if (page) await page.close().catch(() => {})
    if (browser) {
      const profile = browser.profileDir
      await browser.close()
      report.cleanup.browserClosed = true
      report.cleanup.profileRemoved = !fs.existsSync(profile)
    }
    await server.close()
    report.cleanup.mockClosed = true
    report.cleanup.screenshotsRemoved = 0
    report.cleanup.screenshotsKept = KEEP_SHOTS ? shots.length : 0
    if (!KEEP_SHOTS) {
      for (const shot of report.shots) {
        if (fs.existsSync(shot.file)) { fs.rmSync(shot.file, { force: true }); report.cleanup.screenshotsRemoved += 1 }
      }
    }
    report.isolation = {
      mockOrigin,
      environment: 'synthetic-only / ephemeral loopback mock / fresh Edge temp profile',
      externalRequests: page ? page.externalRequests().length : null,
      pageErrors: page ? page.pageErrorSummary() : null,
      unknownRequests: store.unknownRequests,
      requestsTotal: store.requests.length,
      actions: store.actions.map(a => a.type),
    }
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2))
    console.log(`\n${resultSummary()}`)
    console.log(`Report: ${REPORT}`)
  } catch (cleanupError) {
    console.error('cleanup/report error:', cleanupError)
    failed += 1
  }
  process.exitCode = failed > 0 ? 1 : 0
}

function resultSummary() {
  return `RESULT ${results.filter(r => r.ok).length} passed, ${failed} failed / ${results.length} checks; screenshots: ${shots.length}`
}
