(() => {
  'use strict'
  // 课堂助教 v0.9 学习层。原生 JS、无依赖、无 innerHTML。所有云端动作都由用户点击触发。
  const $ = id => document.getElementById(id)
  const WA = window.ClassroomWorkspace || null
  const viewToken = new URLSearchParams(location.search).get('viewToken') || ''
  const RELATIONS = ['导致', '例如', '区别', '包括', '前提', '分为', '阶段', '作用', '属于']
  const KIND_LABEL = { keyPoint: '必点', comparison: '对比', example: '例子 / 易错', detail: '详解', quiz: '自测题', focusQuestion: '本节问题', emphasis: '老师强调', uncertainty: '待核对' }
  const REMINDER_KINDS = new Set(['keyPoint', 'comparison', 'example', 'detail', 'quiz'])
  const LS = {
    split: 'classroomLearning.split.v1', appearance: 'classroomLearning.appearance.v1',
    reading: 'classroomLearning.reading.v1', bg: 'classroomLearning.background.v1', focus: 'classroomLearning.focus.v1',
    outline: 'classroomLearning.outline.v1',
  }
  const root = $('learningReviewPane')
  const toolbar = $('learningToolbar')
  const mapTools = $('learningMapTools')
  const layerRoot = $('learningLayer')
  const SCROLL_HINTS = { review: '正式复习版正文', minute: '一分钟正文', recall: '背诵自测正文' }
  let modalRoot = null, confirmRoot = null, evidenceRoot = null, detailRoot = null, toastEl = null

  const ui = {
    latest: null, meetingId: '', lastReviewId: '', prevRecording: null, firstState: true,
    revealed: new Set(), currentTab: 'notes', mode: 'review', filter: 'all', recallShowAll: false,
    genError: '', actionError: '', quizPending: '', focusRevealId: '', focusQuizId: '', jobStartedAt: 0,
    followGeneration: false, busyLocks: new Set(), actionNote: '',
    glossaryEditing: null, glossaryDraft: { term: '', note: '' }, glossaryConfirm: '', glossaryError: '', glossaryOpen: false,
    reminders: { loaded: false, loading: false, error: '', now: 0, due: [], items: [] },
    links: { loaded: false, loading: false, error: '', items: [] },
    libraryCache: [], libraryAt: 0,
    mapSearch: { query: '', hits: [], index: -1 },
    mapCollapsed: new Set(), restoreMemo: {}, restoredFor: { notes: '', review: '' },
    modal: null, modalReturn: null, detailNodeId: '', detailTab: 'explain', detailRaw: false,
    evidence: null, bgUrl: '', bgBusy: false, bgError: '', bgNote: '',
    history: { items: null, loading: false, error: '', busyId: '', previewId: '', preview: null, confirmRestore: '', revisions: null, revLoading: false, revError: '' },
    editing: { open: false, changed: false, error: '', busy: false },
    knowledge: { query: '', items: null, loading: false, error: '', searched: false, linkFrom: null, linkTarget: '', linkConfirm: null, note: '' },
    reminderBusy: '', searchFocus: '', lastTab: 'notes',
    outlineOpen: true,
  }

  // ── 基础工具 ────────────────────────────────────────────────────────────────
  function errText(error) { return error && error.message ? error.message : String(error || '未知错误') }
  function arr(value) { return Array.isArray(value) ? value : [] }
  function lr(st = ui.latest) { const value = st && st.learning; return value && typeof value === 'object' ? value : {} }
  function getReview(st = ui.latest) { const value = lr(st).review; return value && typeof value === 'object' ? value : null }
  function activeReviewId(st = ui.latest) { const value = lr(st); return value.activeReviewId || value.reviewVersionId || '' }
  function transcripts(st = ui.latest) { return arr(st && st.meetily && st.meetily.transcript) }
  function sessionTitle(st = ui.latest) { return String((st && st.mindmap && st.mindmap.title) || (st && st.meetily && st.meetily.title) || '未命名课堂') }
  function meetingIdOf(st = ui.latest) { return String((st && st.meetily && st.meetily.meetingId) || '') }
  function fmtDT(value) { if (!value) return '—'; const d = new Date(value); if (isNaN(d)) return '—'; return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) }
  function fmtTime(value) { if (!value) return ''; const d = new Date(value); if (isNaN(d)) return ''; return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) }
  function fmtDate(value) { if (!value) return ''; const d = new Date(value); if (isNaN(d)) return ''; return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }) }
  function shortVersion(id) { return id ? String(id).replace(/^v-?/, '').slice(0, 10) : '未生成' }
  function clock(sec) { const s = Math.max(0, Math.floor(Number(sec) || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }
  function lsGet(key, fallback) { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback } catch { return fallback } }
  function lsSet(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true } catch { return false } }
  function uid(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag)
    if (attrs) for (const [key, val] of Object.entries(attrs)) {
      if (val == null || val === false) continue
      if (key === 'class') el.className = val
      else if (key === 'text') el.textContent = val
      else if (key === 'dataset') Object.assign(el.dataset, val)
      else if (key === 'on') for (const [ev, fn] of Object.entries(val || {})) el.addEventListener(ev, fn)
      else if (key === 'disabled' || key === 'hidden' || key === 'readOnly' || key === 'required' || key === 'checked') { if (val) el.setAttribute(key, '') }
      else if (val === true) el.setAttribute(key, '')
      else el.setAttribute(key, String(val))
    }
    appendKids(el, kids)
    return el
  }
  function appendKids(el, kids) {
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
    }
  }
  function btn(label, onClick, cls = '', attrs = {}) {
    return h('button', { type: 'button', class: 'lr-btn ' + cls, ...attrs, on: { click: onClick } }, label)
  }
  function pushUnique(list, item) { if (item && !list.includes(item)) list.push(item) }

  function api(path, options = {}) {
    const url = path + (path.includes('?') ? '&' : '?') + 'viewToken=' + encodeURIComponent(viewToken)
    return fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options }).then(async response => {
      let data = null
      try { data = await response.json() } catch { /* non JSON */ }
      if (!response.ok || !data || data.ok === false) {
        const error = new Error((data && data.error) || ('本机课堂服务返回 HTTP ' + response.status))
        error.code = (data && data.code) || ('http-' + response.status)
        error.status = response.status
        error.state = data && data.state ? data.state : null
        throw error
      }
      return data
    }, () => { const error = new Error('连不上本机课堂服务，请稍后再试。'); error.code = 'network'; throw error })
  }
  function post(path, body) { return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }) }

  // 安全 Markdown 子集：标题、列表、引用、段落、**强调**、`行内代码`；全程 textContent。
  function inlineInto(container, text) {
    const input = String(text == null ? '' : text), re = /\*\*([^*]+)\*\*|`([^`]+)`/g
    let last = 0, m
    while ((m = re.exec(input))) {
      if (m.index > last) container.append(document.createTextNode(input.slice(last, m.index)))
      if (m[1] !== undefined) { const b = document.createElement('strong'); b.textContent = m[1]; container.append(b) }
      else { const c = document.createElement('code'); c.textContent = m[2]; container.append(c) }
      last = m.index + m[0].length
    }
    if (last < input.length) container.append(document.createTextNode(input.slice(last)))
  }
  function mdBlocks(text) {
    const rootEl = document.createDocumentFragment()
    let list = null, quote = null
    for (const raw of String(text == null ? '' : text).split(/\r?\n/)) {
      const line = raw.trim()
      if (!line) { list = null; quote = null; continue }
      let m
      if ((m = line.match(/^#{1,6}\s+(.+)$/))) {
        list = null; quote = null; const node = h('h4'); inlineInto(node, m[1]); rootEl.append(node)
      } else if ((m = line.match(/^(?:[-*+•]|\d+[.)])\s+(.+)$/))) {
        quote = null
        if (!list) { list = document.createElement('ul'); rootEl.append(list) }
        const li = document.createElement('li'); inlineInto(li, m[1]); list.append(li)
      } else if ((m = line.match(/^>\s?(.*)$/))) {
        list = null
        if (!quote) { quote = document.createElement('blockquote'); rootEl.append(quote) }
        const p = document.createElement('p'); inlineInto(p, m[1] || ''); quote.append(p)
      } else {
        list = null; quote = null
        const p = document.createElement('p'); inlineInto(p, line); rootEl.append(p)
      }
    }
    return rootEl
  }

  // ── 状态与派生信息 ─────────────────────────────────────────────────────────
  function getLearning(st = ui.latest) { return lr(st) }
  function reviewList(st, key) { const r = getReview(st); return r ? arr(r[key]).filter(x => x && typeof x === 'object') : [] }
  function currentReminder(kind, itemId, versionId) {
    return arr(ui.reminders.items).find(x => x && x.kind === kind && x.itemId === itemId && x.sessionId === ui.meetingId && x.reviewVersionId === versionId) || null
  }
  function dueCount() { return arr(ui.reminders.due).length }
  function isRecall() { return ui.mode === 'recall' && ui.currentTab === 'review' && Boolean(getReview()) }
  function reviewNeedsRefresh(st) {
    const l = lr(st), coverage = l.inputCoverage
    if (!reviewIsStale(st) && !(coverage && coverage.complete === false)) return false
    return true
  }
  function reviewIsStale(st) {
    const l = lr(st), cov = l.inputCoverage, list = transcripts(st)
    if (!cov || typeof cov !== 'object') return false
    if (Array.isArray(cov.segmentIds)) {
      const ids = new Set(list.map(seg => seg && seg.id).filter(Boolean))
      if (!ids.size) return false
      if (cov.segmentIds.length !== ids.size) return true
      return cov.segmentIds.some(id => !ids.has(id))
    }
    // API v0.9 实际形状：{mode,transcriptChars,transcriptSegments,...}；用原始转写计数核对是否新增/变化。
    if (typeof cov.transcriptSegments === 'number' && cov.transcriptSegments !== list.length) return true
    if (typeof cov.transcriptChars === 'number') {
      const chars = list.reduce((n, seg) => n + String((seg && (seg.text != null ? seg.text : seg.content != null ? seg.content : '')) || '').length, 0)
      if (cov.transcriptChars !== chars) return true
    }
    return false
  }
  function generationBlock(st) {
    const cloud = (st && st.cloud) || {}, pending = Number(cloud.pending || 0)
    if (cloud.recording) return '正在录音。结束并保存本堂后，再整理正式复习版。'
    if (cloud.finalizing) return '正在保存最后一段录音，完成后再整理。'
    if (pending > 0) return '还有 ' + pending + ' 段音频在等待识别，完成后再整理。'
    if (!transcripts(st).length) return '这堂课还没有转写，暂时不能整理正式复习版。'
    if (st.learningBusy) return '正在整课整理正式复习版，请稍候。'
    if (st.learningElsewhere) return '另一堂课正在整理正式复习版，请等它完成或到那堂课取消后再试。'
    if ((st.summary && st.summary.status) === 'thinking') return '随堂速记正在更新，等这次更新结束后再整理。'
    if ((st.mindmap && st.mindmap.status) === 'thinking') return '导图正在增量整理，等这次更新结束后再整理。'
    return ''
  }
  function takeServerError(error, prefix = '') {
    if (error && error.state && error.state.mindmap) onState(error.state)
    else if (/^401|^403/.test(String(error && error.code || ''))) { /* 由现有连接提示兜底 */ }
    return prefix + errText(error)
  }
  function setActionError(text) { ui.actionError = text || ''; renderReview(ui.latest) }
  function setActionNote(text) { ui.actionNote = text || ''; renderReview(ui.latest) }

  // ── 事件入口 ───────────────────────────────────────────────────────────────
  window.addEventListener('classroom:state', event => { onState(event.detail && event.detail.state) })
  window.addEventListener('classroom:tabchange', event => { onTabChange(event.detail && event.detail.tab) })
  window.addEventListener('classroom:selection', event => { if (event.detail && event.detail.source === 'map') updateBreadcrumb() })
  window.addEventListener('classroom:appearancechange', () => { requestAnimationFrame(() => { applySplitter(); updateFocusClass(); updateBreadcrumb() }) })

  function onTabChange(tab) {
    const prev = ui.currentTab
    ui.currentTab = tab
    ui.restoredFor.review = tab === 'review' ? '' : ui.restoredFor.review
    if (tab !== 'notes') ui.restoredFor.notes = ''
    if (tab !== 'qa') ui.restoredFor.qa = ''
    if (prev !== tab) {
      if (tab === 'review') { ui.focusRevealId = ''; }
      // 背诵模式与导图联动只在复习页签内生效；切页签只重绘本课导图，不触网。
      if (WA) WA.redrawMapLocal()
    }
    renderReview(ui.latest)
    renderMapTools(ui.latest)
    applySplitter()
    updateFocusClass()
    if (prev !== tab && (tab === 'notes' || tab === 'qa')) requestAnimationFrame(() => restoreReading(tab))
  }

  function onState(st) {
    if (!st || !st.mindmap || !st.meetily) return
    const first = !ui.latest
    const mid = meetingIdOf(st), prevMid = ui.meetingId
    const changed = first || mid !== prevMid
    const wasRecording = ui.prevRecording
    const rid = activeReviewId(st)
    const previousReview = getReview()
    ui.latest = st
    if (changed) {
      ui.meetingId = mid
      ui.revealed.clear()
      ui.mode = 'review'; ui.filter = 'all'; ui.recallShowAll = false
      ui.genError = ''; ui.actionError = ''; ui.actionNote = ''
      ui.mapSearch = { query: '', hits: [], index: -1 }
      ui.mapCollapsed = new Set()
      ui.restoredFor = { notes: '', review: '' }
      ui.quizPending = ''; ui.glossaryEditing = null; ui.glossaryDraft = { term: '', note: '' }; ui.glossaryConfirm = ''; ui.glossaryError = ''
      closeEvidence(); closeNodeDetail(); closeModal()
      ui.detailNodeId = ''; ui.detailRaw = false
      ui.links = { loaded: false, loading: false, error: '', items: [] }
    }
    if (ui.lastReviewId !== rid) {
      ui.revealed.clear(); ui.focusRevealId = ''
      ui.lastReviewId = rid
      ui.restoredFor.review = ''
    }
    if (!Array.isArray(ui.reminders.items)) ui.reminders.items = []
    if (!getReview(st) && (ui.mode === 'recall' || ui.mode === 'minute')) { ui.mode = 'review'; ui.recallShowAll = false }
    // 首次进入：有正式版且不在录音时默认复习，否则保持原随堂速记。
    if ((first || changed) && WA) {
      const ready = Boolean(getReview(st)) && !st.cloud?.recording && !st.cloud?.finalizing
      WA.switchTab(ready ? 'review' : 'notes')
    } else if (!changed && st.cloud?.recording && wasRecording === false) {
      // 开始新录音：回到随堂速记，旧正式版仍在复习页签可查。
      if (WA) WA.switchTab('notes')
    }
    ui.prevRecording = Boolean(st.cloud?.recording)
    // 生成完成/失败后跟随一次：自动显示新正式版；其它时候不抢用户当前页签。
    if (ui.followGeneration) {
      if (st.learningBusy) { /* still running */ }
      else if (st.learning?.status === 'done' && getReview(st)) {
        ui.followGeneration = false; ui.mode = 'review'; ui.filter = 'all'; ui.actionNote = '正式复习版已更新；可对照原文核对。'
        if (WA) WA.switchTab('review'); renderReview(st)
      } else if (st.learning?.status === 'error' || st.learning?.status === 'canceled') {
        ui.followGeneration = false
        closeModal()
      }
    }
    if (st.learningBusy) { if (!ui.jobStartedAt) ui.jobStartedAt = Number(st.learningRun?.startedAt || lr(st).runStartedAt || Date.now()) }
    else ui.jobStartedAt = 0
    pruneCollapsed(st)
    renderToolbarState(st)
    renderReview(st)
    renderMapTools(st)
    afterMapRender()
    updateBreadcrumb()
    if (ui.modal && ui.modal.kind === 'node' && ui.detailNodeId) renderNodeDetail()
  }

  function adoptState(state) { if (state && state.mindmap && state.meetily) onState(state) }

  // ── 工具栏 ─────────────────────────────────────────────────────────────────
  function buildToolbar() {
    if (!toolbar) return
    toolbar.replaceChildren()
    const add = (id, label, title, onClick) => { const b = h('button', { type: 'button', id, class: 'lr-tool', title, 'data-testid': id.replace(/^lr/, '').replace(/Btn$/, '').toLowerCase(), on: { click: onClick } }, label); toolbar.append(b); return b }
    add('lrKnowledgeBtn', '知识库', '本机搜索当前用户自己的课堂；不上传', () => openKnowledgeModal())
    const rem = h('button', { type: 'button', id: 'lrRemindersBtn', class: 'lr-tool', 'data-testid': 'reminders', on: { click: () => openRemindersModal() } }, '复习提醒', h('span', { id: 'lrReminderBadge', class: 'lr-badge', hidden: true }))
    toolbar.append(rem)
    add('lrExportBtn', '导出 / 打印', '生成只读打印文档；不联网、不改数据', () => openExport())
    add('lrOutlineBtn', '阅读大纲', '显示或收起本页阅读大纲；点击条目跳转，滚动时高亮当前节', () => toggleOutline())
    add('lrFocusBtn', '专注阅读', '只突出当前阅读正文，隐藏次要装饰；再点退出', toggleFocus)
    add('lrSimpleBtn', '简化模式', '收起辅助标签与锦上添花按钮，只留核心操作；不改数据', toggleSimple)
    add('lrBackgroundBtn', '背景', '配色与装饰；可选用本地图片作低干扰背景，只存本机浏览器', () => openBackgroundModal())
    toolbar.append(h('span', { id: 'lrExportReason', class: 'lr-srOnly', role: 'status', 'aria-live': 'polite' }))
  }
  function toggleFocus() { const el = document.documentElement; const next = !el.classList.contains('lr-focus'); el.classList.toggle('lr-focus', next); lsSet(LS.focus, next); updateFocusClass() }
  function toggleSimple() { ui.simple = !ui.simple; document.documentElement.classList.toggle('lr-simple', ui.simple); ui.restoredFor.review = ''; renderReview(ui.latest); updateToolbarPressed() }
  function updateFocusClass() { const b = $('lrFocusBtn'); if (b) { const on = document.documentElement.classList.contains('lr-focus'); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? '退出专注' : '专注阅读' } }
  function updateToolbarPressed() {
    const s = $('lrSimpleBtn'); if (s) { s.setAttribute('aria-pressed', ui.simple ? 'true' : 'false'); s.textContent = ui.simple ? '退出简化' : '简化模式' }
    updateFocusClass()
    const o = $('lrOutlineBtn'); if (o) { o.setAttribute('aria-pressed', ui.outlineOpen ? 'true' : 'false'); o.textContent = ui.outlineOpen ? '收起大纲' : '阅读大纲' }
  }
  function renderToolbarState(st) {
    if (!st) return
    const review = getReview(st)
    const exportBtn = $('lrExportBtn')
    if (exportBtn) {
      exportBtn.disabled = false
      exportBtn.setAttribute('aria-disabled', review ? 'false' : 'true')
      exportBtn.classList.toggle('is-disabled', !review)
      exportBtn.title = review ? '生成只读打印文档；不联网、不改数据' : '还没有正式复习版：先点“整合成本课正式复习版”，生成后才能导出。'
      exportBtn.setAttribute('aria-describedby', 'lrExportReason')
    }
    const reason = $('lrExportReason')
    if (reason) reason.textContent = review ? '' : '还不能导出：当前课还没有正式复习版，请先点“整合成本课正式复习版”。'
    const badge = $('lrReminderBadge'); const due = dueCount()
    if (badge) { badge.hidden = due === 0; badge.textContent = String(due) }
    if (toolbar) toolbar.dataset.hasReview = review ? '1' : '0'
    updateToolbarPressed()
  }

  // ── 正式复习版渲染 ─────────────────────────────────────────────────────────
  function evidenceButton(ids, label) {
    const list = [...new Set(arr(ids).filter(Boolean))]
    if (!list.length) return null
    return h('button', { type: 'button', class: 'lr-linkBtn', 'aria-label': '看原文证据' + (label ? '：' + String(label).slice(0, 40) : ''), title: '打开本课原始转写中的对应片段', on: { click: () => openEvidence(list, label) } }, '看原文')
  }
  function reminderButton(kind, item, snapshot) {
    if (!item || !item.id || !REMINDER_KINDS.has(kind) || !getReview()) return null
    const versionId = activeReviewId(); if (!versionId) return null
    const existing = currentReminder(kind, item.id, versionId)
    const lockKey = 'reminder:' + kind + ':' + item.id
    const b = h('button', { type: 'button', class: 'lr-chipBtn' + (existing ? ' is-on' : ''), 'data-testid': 'reminder-toggle', 'data-kind': kind, 'data-item-id': item.id || '', 'aria-pressed': existing ? 'true' : 'false', title: existing ? '点击从本机复习提醒中移除' : '加入本机复习提醒（间隔 1/2/4/5/7/15/30 天）', disabled: ui.busyLocks.has(lockKey) || Boolean(ui.reminderBusy), on: { click: () => toggleReminder(kind, item, snapshot) } }, existing ? '已加入提醒' : '加入提醒')
    return b
  }
  function actionRow(item, kind, snapshot) {
    const kids = [evidenceButton(item && item.evidenceIds, item && (item.text || item.question || item.title || snapshot || '')), reminderButton(kind, item, snapshot)]
    const present = kids.filter(Boolean)
    return present.length ? h('div', { class: 'lr-itemActions' }, present) : null
  }
  function sectionHeading(id, num, title, note) {
    return h('div', { class: 'lr-secHead', id }, h('span', { class: 'lr-secNum', 'aria-hidden': 'true' }, String(num).padStart(2, '0')), h('h3', { class: 'lr-secTitle' }, title), note ? h('span', { class: 'lr-secNote' }, note) : null)
  }
  function toggleQuizAnswer(qid) {
    if (ui.revealed.has(qid)) { ui.revealed.delete(qid) } else { ui.revealed.add(qid) }
    ui.focusRevealId = qid
    ui.focusQuizId = ''
    renderReview(ui.latest)
  }
  function quizItem(q, index) {
    const l = getLearning(), state = (l.quizState && l.quizState[q.id]) || null
    const revealed = ui.revealed.has(q.id)
    const item = h('div', { class: 'lr-quizItem' + (revealed ? ' is-revealed' : ''), dataset: { lrItemId: q.id || '', lrItemKind: 'quiz' } })
    const head = h('div', { class: 'lr-question' }, h('span', { class: 'lr-num', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')), h('p', {}, q.question || ''))
    item.append(head)
    if (state && state.mastered) item.append(h('div', { class: 'lr-quizMastery is-mastered' }, '已连续答对 3 次 · 已掌握'))
    if (!revealed) {
      const reveal = h('button', { type: 'button', class: 'lr-btn lr-reveal', 'data-lr-reveal': q.id || '', 'aria-expanded': 'false', on: { click: () => toggleQuizAnswer(q.id) } }, '显示答案与解析')
      item.append(reveal)
      return item
    }
    const answer = h('div', { class: 'lr-answer', id: 'lr-ans-' + (q.id || index) })
    answer.append(h('div', { class: 'lr-answerRow' }, h('span', { class: 'lr-tag' }, '答案'), h('p', { class: 'lr-answerText' }, q.answer || '')))
    if (q.explanation) answer.append(h('div', { class: 'lr-answerRow' }, h('span', { class: 'lr-tag' }, '解析'), h('p', {}, q.explanation || '')))
    const actions = h('div', { class: 'lr-masteryActions' })
    const pending = ui.quizPending === q.id
    const remembered = h('button', { type: 'button', class: 'lr-btn lr-remember', 'data-lr-remember': q.id || '', disabled: Boolean(ui.quizPending), on: { click: () => submitQuiz(q, 'remembered') } }, pending ? '正在记录…' : '我记住了')
    const forgot = h('button', { type: 'button', class: 'lr-btn lr-forgot', 'data-lr-forgot': q.id || '', disabled: Boolean(ui.quizPending), on: { click: () => submitQuiz(q, 'forgot') } }, '还不熟')
    actions.append(remembered, forgot, reminderNoteForQuiz(q))
    answer.append(actions)
    const foot = h('div', { class: 'lr-quizFoot' }, evidenceButton(q.evidenceIds, q.question), h('button', { type: 'button', class: 'lr-linkBtn', 'data-lr-hide': q.id || '', 'aria-expanded': 'true', on: { click: () => toggleQuizAnswer(q.id) } }, '收起答案'))
    answer.append(foot)
    item.append(answer)
    if (state) {
      const bits = []
      if (state.lastResult === 'remembered') bits.push('刚才：记住了')
      else if (state.lastResult === 'forgot') bits.push('刚才：还不熟')
      if (Number(state.correctStreak) > 0) bits.push('连对 ' + state.correctStreak + ' 次')
      item.append(h('div', { class: 'lr-quizState' }, bits.join(' · ')))
    }
    return item
  }
  function reminderNoteForQuiz(q) { const slot = h('span', { class: 'lr-quizReminder' }); const b = reminderButton('quiz', q, q && q.question ? q.question : ''); return b || slot }
  async function submitQuiz(q, result) {
    if (ui.quizPending || !q || !q.id) return
    ui.quizPending = q.id; ui.actionError = ''; renderReview(ui.latest)
    try {
      const data = await post('/api/classroom/learning/quiz/result', { itemId: q.id, result, versionId: activeReviewId() })
      if (data.state) adoptState(data.state)
      else if (data.quizState) { lr(ui.latest).quizState = data.quizState; renderReview(ui.latest) }
    } catch (error) {
      ui.actionError = takeServerError(error, '自测进度没有保存：')
    } finally {
      ui.quizPending = ''; ui.focusQuizId = q.id
      renderReview(ui.latest)
    }
  }

  function glossarySection(st) {
    const list = arr(lr(st).glossary).filter(x => x && typeof x === 'object')
    const wrap = h('section', { class: 'lr-glossary', id: 'lr-glossary' })
    const head = h('div', { class: 'lr-secHead' }, h('span', { class: 'lr-secNum', 'aria-hidden': 'true' }, '术'), h('h3', { class: 'lr-secTitle' }, '本课术语与人工备注'), h('span', { class: 'lr-secNote' }, '只存本机 · 不是正式版正文'))
    wrap.append(head)
    wrap.append(h('p', { class: 'lr-muted' }, '可记下老师听错的专业词、正确写法或自己的解释。只在本课你主动点“重新整合”时作为保护项参考，不会自动上传到别的课，也不参与跨课搜索。'))
    if (ui.glossaryError) wrap.append(h('div', { class: 'lr-alert', role: 'alert' }, ui.glossaryError))
    if (list.length) {
      const ul = h('div', { class: 'lr-glossaryList' })
      for (const item of list) {
        if (ui.glossaryEditing && ui.glossaryEditing.id === item.id) {
          const term = h('input', { type: 'text', class: 'lr-input', maxlength: '60', value: ui.glossaryEditing.term, 'aria-label': '术语', placeholder: '术语' })
          const note = h('input', { type: 'text', class: 'lr-input lr-glossaryNote', maxlength: '300', value: ui.glossaryEditing.note, 'aria-label': '备注', placeholder: '备注 / 听错词→正确写法' })
          term.addEventListener('input', () => { ui.glossaryEditing.term = term.value })
          note.addEventListener('input', () => { ui.glossaryEditing.note = note.value })
          const save = btn('保存术语', () => saveGlossary('update', item.id), 'lr-primary')
          const cancel = btn('取消编辑', () => { ui.glossaryEditing = null; ui.glossaryError = ''; renderReview(ui.latest) })
          save.disabled = ui.busyLocks.has('glossary'); cancel.disabled = save.disabled
          wrap.append(h('div', { class: 'lr-glossaryRow is-editing' }, term, note, h('div', { class: 'lr-rowActions' }, save, cancel)))
        } else {
          const termEl = h('span', { class: 'lr-term' }, item.term || '')
          const noteEl = h('span', { class: 'lr-termNote' }, item.note || '（无备注）')
          const rowActions = h('div', { class: 'lr-rowActions' })
          const edit = btn('编辑', () => { ui.glossaryError = ''; ui.glossaryEditing = { id: item.id, term: item.term || '', note: item.note || '' }; renderReview(ui.latest) }, 'lr-linkBtn')
          const del = btn(ui.glossaryConfirm === item.id ? '确认删除' : '删除', () => deleteGlossary(item.id), 'lr-linkBtn lr-dangerText')
          edit.disabled = Boolean(ui.glossaryEditing) || ui.busyLocks.has('glossary')
          del.disabled = ui.busyLocks.has('glossary')
          if (ui.glossaryConfirm === item.id) rowActions.append(del, btn('取消', () => { ui.glossaryConfirm = ''; renderReview(ui.latest) }, 'lr-linkBtn'))
          else { rowActions.append(edit, del) }
          wrap.append(h('div', { class: 'lr-glossaryRow' }, h('div', { class: 'lr-termMain' }, termEl, noteEl), rowActions))
        }
      }
      wrap.append(ul)
    } else if (!ui.glossaryEditing) wrap.append(h('p', { class: 'lr-emptySmall' }, '还没有术语或备注。'))
    if (!ui.glossaryEditing) {
      const term = h('input', { type: 'text', class: 'lr-input', maxlength: '60', 'aria-label': '新术语', placeholder: '术语（≤60 字）', value: ui.glossaryDraft.term })
      const note = h('input', { type: 'text', class: 'lr-input lr-glossaryNote', maxlength: '300', 'aria-label': '新术语的人工备注', placeholder: '备注（≤300 字），如：老师口述的写法 → 教材写法', value: ui.glossaryDraft.note })
      term.addEventListener('input', () => { ui.glossaryDraft.term = term.value })
      note.addEventListener('input', () => { ui.glossaryDraft.note = note.value })
      const add = btn('添加术语', () => saveGlossary('add', ''), 'lr-primary')
      add.disabled = ui.busyLocks.has('glossary')
      term.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!add.disabled) add.click() } })
      wrap.append(h('div', { class: 'lr-glossaryRow is-editing' }, term, note, h('div', { class: 'lr-rowActions' }, add)))
    }
    return wrap
  }
  async function saveGlossary(action, id) {
    if (ui.busyLocks.has('glossary')) return
    const draft = action === 'add' ? ui.glossaryDraft : (ui.glossaryEditing || {})
    const term = String(draft.term || '').trim(), note = String(draft.note || '').trim()
    if (!term) { ui.glossaryError = '请先填写术语。'; renderReview(ui.latest); return }
    if (term.length > 60 || note.length > 300) { ui.glossaryError = '术语最多 60 字，备注最多 300 字。'; renderReview(ui.latest); return }
    ui.busyLocks.add('glossary'); ui.glossaryError = ''
    try {
      const payload = action === 'add' ? { action, term, note } : { action: 'update', id, term, note }
      const data = await post('/api/classroom/learning/glossary', payload)
      if (data.state) adoptState(data.state)
      else {
        const l = lr(ui.latest); l.glossary = arr(l.glossary)
        if (action === 'remove') l.glossary = l.glossary.filter(x => x.id !== id)
        else if (data.item) { const at = l.glossary.findIndex(x => x.id === data.item.id); if (at >= 0) l.glossary[at] = data.item; else l.glossary.push(data.item) }
      }
      ui.glossaryEditing = null; ui.glossaryDraft = { term: '', note: '' }; ui.glossaryConfirm = ''; ui.actionNote = '术语表已保存到本机。'
    } catch (error) { ui.glossaryError = takeServerError(error, '术语没有保存：') }
    finally { ui.busyLocks.delete('glossary'); ui.focusQuizId = ''; renderReview(ui.latest) }
  }
  async function deleteGlossary(id) {
    if (ui.busyLocks.has('glossary')) return
    if (ui.glossaryConfirm !== id) { ui.glossaryConfirm = id; renderReview(ui.latest); return }
    ui.busyLocks.add('glossary'); ui.glossaryError = ''
    try {
      const data = await post('/api/classroom/learning/glossary', { action: 'remove', id })
      if (data.state) adoptState(data.state)
      else { const l = lr(ui.latest); if (l.glossary) l.glossary = arr(l.glossary).filter(x => x.id !== id) }
      ui.glossaryConfirm = ''; ui.actionNote = '术语已删除。'
    } catch (error) { ui.glossaryError = takeServerError(error, '术语没有删除：') }
    finally { ui.busyLocks.delete('glossary'); renderReview(ui.latest) }
  }

  function minuteSection(st, review) {
    const wrap = h('div', { class: 'lr-minute', dataset: { lrMode: 'minute' } })
    wrap.append(h('p', { class: 'lr-modeNote' }, '从正式版筛选 · 不重新生成 · 阅读预算约 1 分钟（不会倒计时强制跳走）'))
    wrap.append(h('section', { class: 'lr-card lr-thesis', 'data-lr-section': 'conclusion' }, h('h3', { class: 'lr-cardLabel' }, '先记住这一句'), h('p', { class: 'lr-thesisText' }, review.conclusion || '')))
    const keyPoints = arr(review.keyPoints).filter(x => x && typeof x === 'object')
    const must = h('section', { class: 'lr-card' }, h('h3', { class: 'lr-cardLabel' }, '必须掌握'))
    const ol = h('ul', { class: 'lr-points' })
    for (const kp of keyPoints) {
      const li = h('li', { class: 'lr-point', dataset: { lrItemId: kp.id || '', lrItemKind: 'keyPoint' } }, h('span', { class: 'lr-pointDot', 'aria-hidden': 'true' }, '•'), h('p', {}, kp.text || ''))
      ol.append(li)
    }
    must.append(ol); wrap.append(must)
    const firstCmp = arr(review.comparisons).find(x => x && typeof x === 'object')
    if (firstCmp) wrap.append(h('section', { class: 'lr-card' }, h('h3', { class: 'lr-cardLabel' }, '最多看一眼的对比'), h('p', { class: 'lr-cmpMini' }, h('strong', {}, firstCmp.left || ''), ' ↔ ', h('strong', {}, firstCmp.right || ''), '：', h('span', {}, firstCmp.difference || ''))))
    wrap.append(h('div', { class: 'lr-minuteFoot' }, btn('看完整复习笔记', () => setMode('review'), 'lr-primary'), btn('直接练自测', () => { ui.filter = 'quiz'; setMode('review') }, 'lr-ghost')))
    return wrap
  }

  function recallSection(st, review) {
    const wrap = h('div', { class: 'lr-recall', dataset: { lrMode: 'recall' } })
    const quiz = arr(review.quiz).filter(x => x && typeof x === 'object')
    const revealedCount = quiz.filter(q => ui.revealed.has(q.id)).length
    wrap.append(h('p', { class: 'lr-modeNote' }, '背诵自测：先不看答案。正文只放问题、本节要解决的问题和短关键词（若正式版有）；点击“显示答案与解析”后才显示答案、解析和原文证据。不把答案藏进属性里。'))
    wrap.append(h('div', { class: 'lr-recallMeta' }, h('span', {}, revealedCount ? '本轮已核对 ' + revealedCount + ' / ' + quiz.length + ' 题' : '本轮尚未核对'), quiz.length && revealedCount < quiz.length ? btn('全部收起答案', collapseRecalled, 'lr-ghost') : null))
    const focus = arr(review.focusQuestions).filter(x => x && typeof x === 'object' && x.text)
    if (focus.length) {
      const box = h('section', { class: 'lr-card lr-recallCues' }, h('h3', { class: 'lr-cardLabel' }, '本节要解决的问题'))
      const ul = h('ul', { class: 'lr-focusList' }); for (const q of focus.slice(0, 3)) ul.append(h('li', {}, q.text))
      box.append(ul); wrap.append(box)
    }
    const keywords = arr(review.keywords).filter(x => typeof x === 'string' && x.trim()).slice(0, 6)
    if (keywords.length) wrap.append(h('div', { class: 'lr-keywords', 'aria-label': '回忆线索关键词' }, h('span', { class: 'lr-keywordsLabel' }, '回忆线索：'), ...keywords.map(k => h('span', { class: 'lr-keyword' }, k))))
    const list = h('div', { class: 'lr-quizList lr-quizListRecall' })
    quiz.forEach((q, index) => list.append(quizItem(q, index)))
    wrap.append(list)
    if (quiz.length && revealedCount >= quiz.length) wrap.append(h('div', { class: 'lr-minuteFoot' }, btn('退出背诵自测', () => setMode('review'), 'lr-primary'), btn('收起全部答案', collapseRecalled, 'lr-ghost')))
    else wrap.append(h('div', { class: 'lr-minuteFoot' }, btn('退出背诵自测', () => setMode('review'), 'lr-ghost')))
    return wrap
  }
  function collapseRecalled() {
    ui.revealed.clear(); ui.focusRevealId = ''; closeEvidence(); closeNodeDetail(); ui.recallShowAll = false
    ui.mapSearch.hits = []; ui.mapSearch.index = -1
    if (WA) WA.redrawMapLocal()
    renderReview(ui.latest); renderMapTools(ui.latest); afterMapRender()
  }

  function reviewMain(st, review) {
    const mode = ui.mode
    if (mode === 'minute') return minuteSection(st, review)
    if (mode === 'recall') return recallSection(st, review)
    const keyPoints = arr(review.keyPoints).filter(x => x && typeof x === 'object')
    const comparisons = arr(review.comparisons).filter(x => x && typeof x === 'object')
    const examples = arr(review.examples).filter(x => x && typeof x === 'object')
    const quiz = arr(review.quiz).filter(x => x && typeof x === 'object')
    const details = arr(review.details).filter(x => x && typeof x === 'object')
    const uncertainties = arr(review.uncertainties).filter(x => x && typeof x === 'object' && x.text)
    const focus = arr(review.focusQuestions).filter(x => x && typeof x === 'object' && x.text)
    const emphasis = arr(review.emphasis).filter(x => x && typeof x === 'object' && x.text)
    const keywords = arr(review.keywords).filter(x => typeof x === 'string' && x.trim())
    const filter = ui.filter === 'key' || ui.filter === 'quiz' ? ui.filter : 'all'
    const wrap = h('div', { class: 'lr-reviewMain', dataset: { lrMode: 'review' } })
    wrap.append(h('p', { class: 'lr-modeNote' }, filter === 'all' ? '完整复习：按“结论 → 必点 → 对比 → 例子 → 自测”逐层读；详解和原文证据默认折叠。' : filter === 'key' ? '正在只看必点；其它内容没有删除，点“全部”恢复。' : '正在只练自测；答案默认隐藏，点“显示答案与解析”后可在本题下核对。'))
    if (filter === 'all') {
      wrap.append(h('section', { class: 'lr-card lr-thesis', 'data-lr-section': 'conclusion', id: 'lr-sec-conclusion' }, h('h3', { class: 'lr-cardLabel' }, '先记住这一句'), h('p', { class: 'lr-thesisText' }, review.conclusion || '')))
      if (keywords.length) wrap.append(h('div', { class: 'lr-keywords' }, h('span', { class: 'lr-keywordsLabel' }, '关键词：'), ...keywords.map(k => h('span', { class: 'lr-keyword' }, k))))
      if (focus.length) {
        const box = h('section', { class: 'lr-card lr-aux', id: 'lr-sec-focus' }, h('h3', { class: 'lr-cardLabel' }, '本节要解决的问题'))
        const ul = h('ul', { class: 'lr-focusList' }); for (const q of focus.slice(0, 3)) ul.append(h('li', {}, q.text))
        box.append(ul); wrap.append(box)
      }
    }
    if (filter === 'all' || filter === 'key') {
      const must = h('section', { class: 'lr-section', id: 'lr-sec-key' })
      must.append(sectionHeading('lr-sec-key-head', 2, '必须掌握', '先合上详解，尝试说出每一句'))
      const ol = h('ol', { class: 'lr-points' })
      keyPoints.forEach((kp, index) => {
        const li = h('li', { class: 'lr-point', dataset: { lrItemId: kp.id || '', lrItemKind: 'keyPoint' } },
          h('span', { class: 'lr-num', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')), h('p', {}, kp.text || ''), actionRow(kp, 'keyPoint', kp.text || ''))
        ol.append(li)
      })
      must.append(ol)
      if (filter === 'all' && emphasis.length) {
        const em = h('div', { class: 'lr-emphasis' }, h('h4', { class: 'lr-subTitle' }, '老师明确强调'))
        const ul = h('ul', { class: 'lr-focusList' })
        for (const item of emphasis) ul.append(h('li', { dataset: { lrItemId: item.id || '', lrItemKind: 'emphasis' } }, h('span', {}, item.text || ''), evidenceButton(item.evidenceIds, item.text)))
        em.append(ul); must.append(em)
      }
      wrap.append(must)
    }
    if (filter === 'all') {
      const cmpSec = h('section', { class: 'lr-section', id: 'lr-sec-compare' })
      cmpSec.append(sectionHeading('', 3, '易混对比', '每一条只锁两个概念；对比不是装饰'))
      if (comparisons.length) {
        const list = h('div', { class: 'lr-compareList' })
        for (const cmp of comparisons) {
          const card = h('article', { class: 'lr-compareCard', dataset: { lrItemId: cmp.id || '', lrItemKind: 'comparison' } },
            h('div', { class: 'lr-compareHead' }, h('span', { class: 'lr-compareDim' }, cmp.dimension || '比较维度'), h('span', { class: 'lr-tag' }, '易混')))
          const grid = h('div', { class: 'lr-compareGrid', role: 'group', 'aria-label': (cmp.left || '') + ' 与 ' + (cmp.right || '') + ' 的对比' })
          grid.append(h('div', { class: 'lr-compareCell' }, h('h4', {}, cmp.left || ''), h('p', {}, cmp.difference || '')))
          grid.append(h('div', { class: 'lr-compareCell' }, h('h4', {}, cmp.right || ''), h('p', {}, cmp.difference || '')))
          card.append(grid, actionRow(cmp, 'comparison', (cmp.left || '') + ' ↔ ' + (cmp.right || '') + '：' + (cmp.difference || '')))
          list.append(card)
        }
        cmpSec.append(list)
      } else cmpSec.append(h('p', { class: 'lr-emptySmall' }, '本课没有足够依据作对比，不硬凑。'))
      wrap.append(cmpSec)

      const exSec = h('section', { class: 'lr-section', id: 'lr-sec-examples' })
      exSec.append(sectionHeading('', 4, '例子与应用', '例子 / 易错分开标，不混成一句'))
      if (examples.length) {
        const ul = h('ul', { class: 'lr-examples' })
        for (const ex of examples) {
          const tag = ex.kind === 'pitfall' ? '易错' : '例子'
          const li = h('li', { class: 'lr-example', dataset: { lrItemId: ex.id || '', lrItemKind: 'example' } }, h('span', { class: 'lr-tag ' + (ex.kind === 'pitfall' ? 'lr-tagWarn' : '') }, tag), h('p', {}, ex.text || ''), actionRow(ex, 'example', ex.text || ''))
          ul.append(li)
        }
        exSec.append(ul)
      } else exSec.append(h('p', { class: 'lr-emptySmall' }, '本课未讲到可确认的例子或易错点。'))
      if (uncertainties.length) {
        const uc = h('div', { class: 'lr-uncertainty' }, h('h4', { class: 'lr-subTitle' }, '原文中不太确定的内容（需核对）'))
        const ul = h('ul', { class: 'lr-focusList' })
        for (const item of uncertainties) ul.append(h('li', {}, h('span', {}, item.text || ''), evidenceButton(item.evidenceIds, item.text)))
        uc.append(ul); exSec.append(uc)
      }
      wrap.append(exSec)
    }
    if (filter === 'all' || filter === 'quiz') {
      const qSec = h('section', { class: 'lr-section', id: 'lr-sec-quiz' })
      qSec.append(sectionHeading('', 5, '自测题', '先回忆再核对；连对 3 次记为已掌握（不新增模型调用）'))
      const list = h('div', { class: 'lr-quizList' })
      quiz.forEach((q, index) => list.append(quizItem(q, index)))
      qSec.append(list)
      if (!quiz.length) qSec.append(h('p', { class: 'lr-emptySmall' }, '当前正式版没有自测题。'))
      wrap.append(qSec)
    }
    if (filter === 'all') {
      const dSec = h('section', { class: 'lr-section', id: 'lr-sec-details' })
      dSec.append(sectionHeading('', 6, '展开看详细解释', '定义、条件、推导、完整例子都在这里；默认折叠'))
      const list = h('div', { class: 'lr-details' })
      details.forEach((detail, index) => {
        const detailsEl = document.createElement('details'); detailsEl.className = 'lr-detail'; detailsEl.dataset.lrDetailId = detail.id || ''
        const summary = h('summary', {}, h('span', { class: 'lr-detailTitle' }, detail.title || ('详解 ' + (index + 1))), h('span', { class: 'lr-detailHint' }, '点击展开'))
        const body = h('div', { class: 'lr-detailBody', 'data-lr-detail-for': detail.id || '' })
        detailsEl.append(summary, body)
        detailsEl.addEventListener('toggle', () => { if (detailsEl.open) fillDetailBody(body, detail) })
        list.append(detailsEl)
      })
      dSec.append(list)
      wrap.append(dSec)
    }
    return wrap
  }
  function fillDetailBody(container, detail) {
    if (!container || container.dataset.filled === '1') return
    container.dataset.filled = '1'
    container.replaceChildren()
    container.append(mdBlocks(detail && detail.bodyMarkdown ? detail.bodyMarkdown : '（这条详解暂时没有正文）'))
    const actions = h('div', { class: 'lr-itemActions' }, evidenceButton(detail && detail.evidenceIds, detail && detail.title), reminderButton('detail', detail, detail && detail.title))
    container.append(actions)
  }

  function renderReview(st = ui.latest) {
    if (!root) return
    if (!st) { root.replaceChildren(h('div', { class: 'lr-emptySmall' }, '正在读取本机课堂…')); return }
    const priorTop = root.scrollTop
    const l = lr(st), review = getReview(st), busy = Boolean(st.learningBusy), recording = Boolean(st.cloud && st.cloud.recording)
    const out = []
    const head = h('header', { class: 'lr-head' })
    head.append(h('div', { class: 'lr-titleRow' }, h('h2', { class: 'lr-title' }, '学习复习版'), review ? h('span', { class: 'lr-badge lr-badge-ok' }, '正式版') : h('span', { class: 'lr-badge' }, '尚未生成')))
    head.append(h('p', { class: 'lr-lede' }, '先回忆，再核对。带“看原文”的条目可回到当前课堂已加载的原始转写；旧版随堂速记、导图、标记和问答都留在原页签。'))
    if (review) {
      const cov = l.inputCoverage
      const metaBits = ['当前版本 ' + shortVersion(activeReviewId()), '更新 ' + fmtDT(l.updatedAt), '生成 ' + fmtDT(l.generatedAt)]
      if (cov && cov.segmentCount != null) metaBits.push('覆盖 ' + cov.segmentCount + ' 段')
      head.append(h('div', { class: 'lr-meta' }, metaBits.join(' · ')))
    }
    const blockReason = generationBlock(st)
    const controls = h('div', { class: 'lr-controls' })
    const genLabel = busy ? '正在整理正式复习版…' : review ? (reviewNeedsRefresh(st) ? '重新整合（成功后才替换）' : '重新整合正式版') : ((l.status === 'error') ? '重试整合正式复习版' : '整合成本课正式复习版')
    const genBtn = btn(genLabel, () => startGeneration(st), 'lr-primary lr-generate', { id: 'lrGenerateBtn', 'data-testid': 'generate', disabled: busy || Boolean(blockReason), title: blockReason || '只根据当前课堂的速记、导图与转写生成正式复习版；需你主动点击' })
    if (review && !busy) {
      controls.append(genBtn, btn('编辑当前版', () => openEditReview(), 'lr-ghost', { 'data-testid': 'edit-open', title: '人工修改正式版条目；每次保存追加修订并保留旧版本' }))
      controls.append(btn('修订与版本', () => openHistory(), 'lr-ghost', { 'data-testid': 'history-open', title: '查看版本、修订、恢复旧版' }))
    } else controls.append(genBtn)
    if (busy) {
      controls.append(btn('取消本次整理', () => cancelGeneration(), 'lr-ghost lr-cancel', { 'data-testid': 'generate-cancel', title: '只取消本次生成；上一版仍保留' }), h('span', { class: 'lr-running', role: 'status' }, h('span', { class: 'lr-spin', 'aria-hidden': 'true' }, '◌'), '正在整课整理… 已用 ', h('span', { id: 'lrGenClock' }, elapsedLabel())))
    }
    head.append(controls)
    if (blockReason) head.append(h('p', { class: 'lr-gateNote', id: 'lrGateNote' }, busy ? '生成期间可继续阅读上一版；新结果成功并写盘后才会替换当前正式版。' : blockReason))
    else if (!review && !busy) head.append(h('p', { class: 'lr-gateNote' }, '这一步会把本课完整转写送给你配置的云端模型，只在本课已空闲且你主动点击后进行；旧随堂速记与导图不会被删除。'))
    if (l.error && (l.status === 'error' || l.status === 'canceled')) head.append(h('div', { class: 'lr-alert', role: 'alert' }, h('span', {}, l.error), l.status === 'error' && !busy ? btn('重试', () => startGeneration(ui.latest), 'lr-linkBtn') : null))
    if (ui.genError) head.append(h('div', { class: 'lr-alert', role: 'alert' }, ui.genError))
    if (recording) head.append(h('div', { class: 'lr-alert lr-alertInfo', role: 'status' }, '正在听新课。本次录音保存并空闲后，才能为它生成正式复习版；上一版（若有）仍可阅读。'))
    if (review && reviewNeedsRefresh(st)) head.append(h('p', { class: 'lr-staleNote' }, '原文在生成后有新增或变化，当前正式版可能没有覆盖最新内容。可重新整合；新结果成功后才替换，旧版可恢复。'))
    if (!WA) head.append(h('div', { class: 'lr-alert', role: 'alert' }, '课堂界面尚未就绪，学习操作暂时不可用。'))
    out.push(head)

    if (ui.actionError) out.push(h('div', { class: 'lr-alert', role: 'alert' }, ui.actionError))
    else if (ui.actionNote) out.push(h('div', { class: 'lr-note', role: 'status' }, ui.actionNote))
    const due = dueCount()
    if (ui.reminders.loaded && due > 0) out.push(h('div', { class: 'lr-dueStrip' }, h('span', {}, '本机有 ' + due + ' 条复习提醒到期。'), btn('打开到期队列', () => openRemindersModal(), 'lr-linkBtn')))

    if (review) {
      // 模式切换
      const bar = h('div', { class: 'lr-modeBar', role: 'group', 'aria-label': '复习视图' })
      const mBtn = (mode, label, id) => { const b = btn(label, () => setMode(mode), 'lr-seg' + (ui.mode === mode ? ' is-active' : ''), { id, 'data-testid': 'mode-' + mode, 'aria-pressed': ui.mode === mode ? 'true' : 'false' }); return b }
      bar.append(mBtn('minute', '一分钟', 'lrModeMinute'), mBtn('review', '完整复习', 'lrModeReview'))
      const recallLabel = ui.mode === 'recall' ? '退出背诵自测' : '进入背诵自测'
      bar.append(btn(recallLabel, () => setMode(ui.mode === 'recall' ? 'review' : 'recall'), 'lr-seg lr-segRecall' + (ui.mode === 'recall' ? ' is-active' : ''), { id: 'lrRecallToggle', 'data-testid': 'mode-recall', 'aria-pressed': ui.mode === 'recall' ? 'true' : 'false', title: '进入后清空答案揭示；导图默认只留根与一级分支' }))
      out.push(bar)
      if (ui.mode === 'review') {
        const filters = h('div', { class: 'lr-filterBar', role: 'group', 'aria-label': '克制过滤正式版' })
        for (const [key, label] of [['all', '全部'], ['key', '只看必点'], ['quiz', '只练自测']]) {
          filters.append(btn(label, () => { ui.filter = key; renderReview(ui.latest) }, 'lr-filter' + (ui.filter === key ? ' is-active' : ''), { 'data-testid': 'filter-' + key, 'aria-pressed': ui.filter === key ? 'true' : 'false' }))
        }
        out.push(filters)
      }
      out.push(reviewMain(st, review))
      if (ui.mode === 'review' && ui.filter === 'all') out.push(glossarySection(st))
      if (st.learningBusy) out.push(h('p', { class: 'lr-muted lr-footNote' }, '正在准备新版本；你看到的是上一次成功的正式版。取消不会删除它。'))
    } else {
      const empty = h('div', { class: 'lr-empty' }, h('div', { class: 'lr-emptyEyebrow' }, '还没有正式复习版'),
        h('h3', {}, '这一课还没有正式整理'),
        h('p', {}, '正式复习版需要你主动点上方“整合成本课正式复习版”。它会从当前课堂的转写与笔记整理出固定五节：先记住这一句、必须掌握、易混对比、例子与应用、自测题，并把详解与原文证据默认折叠。'),
        h('p', {}, '没有正式版时不会拿随堂速记或 v0.8 旧一分钟卡冒充；原有随堂速记、导图、问答与标记仍可在各页签使用。'))
      out.push(empty)
      if (st.study && (st.study.text || st.study.conclusion)) {
        const detailsEl = document.createElement('details'); detailsEl.className = 'lr-legacy'
        detailsEl.append(h('summary', {}, '旧版 v0.8 一分钟卡（仅兼容展示，不是正式复习版）'))
        const body = h('div', { class: 'lr-legacyBody' }); body.append(mdBlocks(st.study.text || ''))
        if (!st.study.text && st.study.conclusion) body.append(h('p', {}, st.study.conclusion))
        detailsEl.append(body); out.push(detailsEl)
      }
      out.push(glossarySection(st))
    }
    root.replaceChildren(...out)
    root.scrollTop = priorTop
    if (ui.focusRevealId) {
      const target = root.querySelector('[data-lr-reveal="' + cssEscape(ui.focusRevealId) + '"]')
      if (target) target.focus({ preventScroll: true })
    } else if (ui.focusQuizId) {
      const target = root.querySelector('[data-lr-remember="' + cssEscape(ui.focusQuizId) + '"]') || root.querySelector('[data-lr-forgot="' + cssEscape(ui.focusQuizId) + '"]')
      if (target) target.focus({ preventScroll: true })
    }
    ui.filter = ui.filter === 'key' || ui.filter === 'quiz' ? ui.filter : 'all'
    ui.mode = ['minute', 'review', 'recall'].includes(ui.mode) ? ui.mode : 'review'
    // 阅读续读：正式版正文恢复一次（不抢正在输入/弹层焦点）。
    restoreReviewReadingOnce()
    updateRecallControlsMaybe()
    syncOutline()
  }
  function cssEscape(value) { return window.CSS && CSS.escape ? CSS.escape(String(value)) : String(value).replace(/["\\]/g, '\\$&') }
  function elapsedLabel() {
    const start = ui.jobStartedAt || Date.now(); const s = Math.max(0, Math.floor((Date.now() - start) / 1000))
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
  }
  function tickRunning() { const el = $('lrGenClock'); if (el) el.textContent = elapsedLabel() }

  function setMode(mode) {
    if (mode !== 'minute' && mode !== 'review' && mode !== 'recall') return
    if (mode !== 'review' && mode !== 'recall' && mode !== 'minute') return
    if ((mode === 'recall' || mode === 'minute') && !getReview()) return
    const prev = ui.mode
    if (mode === 'recall' && prev !== 'recall') {
      // 进入背诵的单个事务：清空揭示、本轮展开、知识与原文抽屉；不写任何学习数据。
      ui.revealed.clear(); ui.focusRevealId = ''; ui.recallShowAll = false
      closeEvidence(); closeNodeDetail()
      ui.mapSearch.hits = []; ui.mapSearch.index = -1; ui.filter = 'all'
      ui.actionNote = ''
    }
    if (mode === 'review') ui.filter = 'all'
    if (mode !== 'recall' && prev === 'recall') { ui.recallShowAll = false; ui.mapSearch.hits = []; ui.mapSearch.index = -1 }
    ui.mode = mode
    renderReview(ui.latest); renderMapTools(ui.latest)
    if (WA) WA.redrawMapLocal()
    afterMapRender()
    updateRecallControlsMaybe()
  }
  function updateRecallControlsMaybe() {
    const toggle = $('lrRecallToggle'); if (toggle) { const on = ui.mode === 'recall'; toggle.classList.toggle('is-active', on); toggle.setAttribute('aria-pressed', on ? 'true' : 'false') }
    document.documentElement.classList.toggle('lr-recall-active', isRecall())
  }

  async function startGeneration(st) {
    if (!st) return
    const block = generationBlock(st)
    if (block) { ui.genError = block; renderReview(st); return }
    if (ui.busyLocks.has('generate')) return
    ui.busyLocks.add('generate'); ui.genError = ''; ui.actionNote = ''
    try {
      if (getReview(st)) { const ok = await askConfirm({ title: '重新整合正式复习版', body: '会用云端模型按本课当前完整转写重做一版。新结果成功并写盘后才会替换当前正式版；旧版本、人工修订记录、导图标记与自测进度都保留。取消本次整理不会删除旧版。', ok: '开始重新整合', cancel: '暂不整合' }); if (!ok) { ui.busyLocks.delete('generate'); return } }
      ui.followGeneration = true
      const data = await post('/api/classroom/learning/generate', {})
      if (data.state) adoptState(data.state)
      if (!data.started) {
        ui.actionNote = '这节课的正式复习版已在整理中，不会重复调用模型。'
        if (!data.state && WA) await WA.refresh()
      } else {
        ui.jobStartedAt = Number(data.state?.learningRun?.startedAt || Date.now())
        ui.actionNote = '已开始整课整理。期间可继续看上一版；成功后会替换，失败或取消会保留旧版。'
        await refreshLatest()
      }
    } catch (error) {
      ui.followGeneration = false
      ui.genError = takeServerError(error, '正式复习版没有开始生成：')
    } finally { ui.busyLocks.delete('generate'); renderReview(ui.latest) }
  }
  async function cancelGeneration() {
    if (ui.busyLocks.has('cancel')) return
    ui.busyLocks.add('cancel'); ui.genError = ''
    try {
      const data = await post('/api/classroom/learning/cancel', {})
      if (data.state) adoptState(data.state)
      ui.followGeneration = false
      ui.actionNote = data.canceled ? '已取消本次整理；上一版正式复习版仍保留。' : '当前没有正在运行的整理任务。'
      await refreshLatest()
    } catch (error) { ui.genError = takeServerError(error, '取消没有成功：') }
    finally { ui.busyLocks.delete('cancel'); renderReview(ui.latest) }
  }
  async function refreshLatest() { if (WA && WA.refresh) { try { await WA.refresh() } catch { /* poll 的提示由现有连接条负责 */ } } }

  // ── 通用弹层、确认框与焦点约束 ────────────────────────────────────────────
  let toastTimer = 0
  function showToast(text) {
    if (!toastEl) return
    toastEl.textContent = text; toastEl.hidden = false
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true }, 3600)
  }
  function focusables(rootEl) {
    if (!rootEl) return []
    return Array.from(rootEl.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'))
      .filter(el => !el.hidden && el.getClientRects().length > 0)
  }
  function trapTab(event, rootEl) {
    const list = focusables(rootEl)
    if (!list.length) { event.preventDefault(); if (rootEl && rootEl.focus) rootEl.focus(); return }
    const first = list[0], last = list[list.length - 1], active = document.activeElement
    if (event.shiftKey) {
      if (active === first || !rootEl.contains(active)) { event.preventDefault(); last.focus() }
    } else if (active === last || !rootEl.contains(active)) { event.preventDefault(); first.focus() }
  }
  function buildLayerShell() {
    if (!layerRoot) return
    layerRoot.replaceChildren()
    modalRoot = h('div', { id: 'lrModal', class: 'lr-modalLayer', hidden: true },
      h('div', { id: 'lrModalCard', class: 'lr-modalCard', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lrModalTitle', tabindex: '-1' },
        h('div', { class: 'lr-modalHead' }, h('h2', { id: 'lrModalTitle', class: 'lr-modalTitle', tabindex: '-1' }, ''), h('button', { id: 'lrModalClose', type: 'button', class: 'lr-iconBtn', 'aria-label': '关闭弹层', title: '关闭（Esc）' }, '✕')),
        h('div', { id: 'lrModalBody', class: 'lr-modalBody' })))
    confirmRoot = h('div', { id: 'lrConfirm', class: 'lr-confirmLayer', hidden: true },
      h('div', { id: 'lrConfirmCard', class: 'lr-confirmCard', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'lrConfirmTitle', 'aria-describedby': 'lrConfirmBody', tabindex: '-1' },
        h('h2', { id: 'lrConfirmTitle', class: 'lr-confirmTitle' }, ''),
        h('p', { id: 'lrConfirmBody', class: 'lr-confirmBody' }, ''),
        h('div', { class: 'lr-confirmActions' },
          h('button', { id: 'lrConfirmCancel', type: 'button', class: 'lr-btn lr-ghost' }, '取消'),
          h('button', { id: 'lrConfirmOk', type: 'button', class: 'lr-btn lr-primary' }, '确认'))))
    evidenceRoot = h('aside', { id: 'lrEvidence', class: 'lr-evidence', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'lrEvidenceTitle', tabindex: '-1', hidden: true })
    detailRoot = h('aside', { id: 'lrNodeDetail', class: 'lr-detailDrawer', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'lrDetailTitle', tabindex: '-1', hidden: true })
    toastEl = h('div', { id: 'lrToast', class: 'lr-toast', role: 'status', 'aria-live': 'polite', hidden: true })
    layerRoot.append(modalRoot, confirmRoot, evidenceRoot, detailRoot, toastEl)
    $('lrModalClose').addEventListener('click', () => { void requestCloseModal() })
    modalRoot.addEventListener('mousedown', event => { if (event.target === modalRoot) void requestCloseModal() })
    $('lrConfirmCancel').addEventListener('click', () => resolveConfirm(false))
    $('lrConfirmOk').addEventListener('click', () => resolveConfirm(true))
  }
  function setModalTitle(text) { const el = $('lrModalTitle'); if (el) el.textContent = text }
  function openModal(modal) {
    if (!modalRoot) return
    if (!ui.modal) ui.modalReturn = document.activeElement
    ui.modal = modal
    renderModal()
    requestAnimationFrame(() => { const card = $('lrModalCard'); if (card && ui.modal) card.focus({ preventScroll: true }) })
  }
  function closeModal() {
    if (ui.confirm) resolveConfirm(false)
    if (!ui.modal && !modalRoot) return
    ui.modal = null; ui.editing = null
    if (modalRoot) { modalRoot.hidden = true; const body = $('lrModalBody'); if (body) body.replaceChildren() }
    const back = ui.modalReturn; ui.modalReturn = null
    if (back && back.isConnected && typeof back.focus === 'function') { try { back.focus({ preventScroll: true }) } catch { /* ignore */ } }
  }
  async function requestCloseModal() {
    if (!ui.modal) return
    if (ui.modal.kind === 'edit' && ui.editing && ui.editing.changed) {
      const ok = await askConfirm({ title: '放弃未保存的修改？', body: '关闭后，这次没有保存的改动会丢失；当前正式版不受影响。', ok: '放弃并关闭', cancel: '继续编辑' })
      if (!ok) return
    }
    closeModal()
  }
  function renderModal() {
    if (!modalRoot) return
    if (!ui.modal) { modalRoot.hidden = true; return }
    modalRoot.hidden = false
    const m = ui.modal, body = $('lrModalBody')
    body.replaceChildren()
    const cases = {
      reminders: () => { setModalTitle('复习提醒 · 到期队列'); renderRemindersModal() },
      knowledge: () => { setModalTitle('跨课堂知识库 · 仅本机'); renderKnowledgeModal() },
      background: () => { setModalTitle('背景与配色 · 仅本机'); renderBackgroundModal() },
      history: () => { setModalTitle('正式版修订与历史版本'); renderHistoryModal() },
      edit: () => { setModalTitle('人工修订正式复习版'); renderEditModal() },
      node: () => { setModalTitle('知识点详情'); renderNodeModal() },
      export: () => { setModalTitle('导出 / 打印复习版'); renderExportModal() },
    }
    if (cases[m.kind]) cases[m.kind]()
    else body.append(h('p', { class: 'lr-emptySmall' }, '这个面板暂时不可用。'))
  }
  function askConfirm(opts) {
    return new Promise(resolve => {
      if (ui.confirm) resolveConfirm(false)
      ui.confirm = { title: opts.title || '请确认', body: opts.body || '', ok: opts.ok || '确认', cancel: opts.cancel || '取消', danger: Boolean(opts.danger), resolve }
      const rootEl = $('lrConfirm'); if (!rootEl) { resolve(false); ui.confirm = null; return }
      $('lrConfirmTitle').textContent = ui.confirm.title
      $('lrConfirmBody').textContent = ui.confirm.body
      const okBtn = $('lrConfirmOk'), cancelBtn = $('lrConfirmCancel')
      okBtn.textContent = ui.confirm.ok; cancelBtn.textContent = ui.confirm.cancel
      okBtn.className = 'lr-btn ' + (ui.confirm.danger ? 'lr-danger' : 'lr-primary')
      ui.confirmReturn = document.activeElement
      rootEl.hidden = false
      requestAnimationFrame(() => { const card = $('lrConfirmCard'); if (card && ui.confirm) card.focus({ preventScroll: true }) })
    })
  }
  function resolveConfirm(value) {
    const c = ui.confirm; if (!c) return
    ui.confirm = null
    const rootEl = $('lrConfirm'); if (rootEl) rootEl.hidden = true
    const back = ui.confirmReturn; ui.confirmReturn = null
    if (back && back.isConnected && typeof back.focus === 'function') { try { back.focus({ preventScroll: true }) } catch { /* ignore */ } }
    c.resolve(Boolean(value))
  }
  function onGlobalKey(event) {
    if (event.isComposing) return
    if (ui.confirm) {
      if (event.key === 'Escape') { event.preventDefault(); resolveConfirm(false) }
      else if (event.key === 'Tab') trapTab(event, $('lrConfirmCard'))
      return
    }
    if (ui.modal) {
      if (event.key === 'Escape') { event.preventDefault(); void requestCloseModal() }
      else if (event.key === 'Tab') trapTab(event, $('lrModalCard'))
      return
    }
    if (ui.evidence) {
      if (event.key === 'Escape') { event.preventDefault(); closeEvidence() }
      return
    }
    if (ui.detailNodeId && event.key === 'Escape') { event.preventDefault(); closeNodeDetail() }
  }
  function initModals() {
    // The layer shell is built in buildLayerShell(); wire only the dismiss-by-backdrop
    // behaviours here. Esc and the focus trap are handled by onGlobalKey().
    if (confirmRoot) confirmRoot.addEventListener('mousedown', event => { if (event.target === confirmRoot) resolveConfirm(false) })
    if (evidenceRoot) evidenceRoot.addEventListener('mousedown', event => { if (event.target === evidenceRoot) closeEvidence() })
    if (detailRoot) detailRoot.addEventListener('mousedown', event => { if (event.target === detailRoot) closeNodeDetail() })
  }

  // ── 原文证据抽屉 ────────────────────────────────────────────────────────────
  function openEvidence(ids, label) {
    const list = arr(ids).filter(x => typeof x === 'string' && x)
    ui.evidence = { ids: list, label: String(label || ''), showAll: false }
    ui.evidenceReturn = document.activeElement
    if (detailRoot) { /* 详情卡保留；证据抽屉在上层 */ }
    renderEvidence()
  }
  function closeEvidence() {
    if (!ui.evidence) return
    const back = ui.evidenceReturn
    ui.evidence = null; ui.evidenceReturn = null
    if (evidenceRoot) { evidenceRoot.hidden = true; evidenceRoot.replaceChildren() }
    if (back && back.isConnected && typeof back.focus === 'function') { try { back.focus({ preventScroll: true }) } catch { /* ignore */ } }
  }
  function renderEvidence() {
    if (!evidenceRoot || !ui.evidence) return
    const ev = ui.evidence, segs = transcripts(), ids = new Set(ev.ids)
    const matched = segs.filter(seg => seg && ids.has(seg.id))
    evidenceRoot.hidden = false
    evidenceRoot.replaceChildren()
    const close = h('button', { type: 'button', id: 'lrEvidenceClose', class: 'lr-iconBtn', 'aria-label': '关闭原文证据' }, '✕')
    close.addEventListener('click', closeEvidence)
    evidenceRoot.append(h('header', { class: 'lr-drawerHead' }, h('div', {}, h('h2', { id: 'lrEvidenceTitle', class: 'lr-drawerTitle' }, '原文证据'), h('p', { class: 'lr-drawerSub' }, ev.label || '对应课堂原文')), close))
    const meta = h('div', { class: 'lr-evidenceMeta' }, h('span', {}, '本课当前已加载转写 · ' + segs.length + ' 段' + (matched.length ? ' · 引用 ' + matched.length + ' 段' : '')))
    if (segs.length) meta.append(btn(ev.showAll ? '只看引用片段' : '显示本课全部原文', () => { ui.evidence.showAll = !ui.evidence.showAll; renderEvidence() }, 'lr-linkBtn', { 'aria-pressed': ev.showAll ? 'true' : 'false' }))
    evidenceRoot.append(meta)
    evidenceRoot.append(h('p', { class: 'lr-safetyNote' }, '原始转写可能有同音字、断句或说话人错误；引用只帮助定位，以老师原话和教材为准。'))
    if (!segs.length) {
      evidenceRoot.append(h('p', { class: 'lr-emptySmall' }, '这堂课还没有已加载的原文转写，暂时无法核对证据。'))
      requestAnimationFrame(() => { if (ui.evidence) close.focus() })
      return
    }
    if (!matched.length) evidenceRoot.append(h('p', { class: 'lr-warnNote', role: 'status' }, ev.ids.length ? '这些引用片段没有出现在当前课堂已加载的转写里（可能来自旧版本、别的课堂或已被修订）。下面按顺序列出本课全部原文，没有标出引用。' : '这条内容没有标出原文引用 ID；下面列出本课全部原文供你自行核对，没有把任何段落当成它的证据。'))
    const show = ev.showAll || !matched.length ? segs : matched
    const list = h('div', { class: 'lr-evidenceList' })
    show.forEach(seg => {
      const row = h('div', { class: 'lr-seg' + (ids.has(seg.id) ? ' is-cited' : ''), dataset: { segId: seg.id || '' } },
        h('span', { class: 'lr-segTime' }, seg.time || clock(seg.start || 0)),
        h('p', { class: 'lr-segText' }, seg.speaker ? seg.speaker + '：' : '', seg.text || ''))
      list.append(row)
    })
    evidenceRoot.append(list)
    requestAnimationFrame(() => {
      if (!ui.evidence) return
      const first = evidenceRoot.querySelector('.lr-seg.is-cited')
      if (first) { const top = first.offsetTop - evidenceRoot.offsetTop - 64; evidenceRoot.scrollTo({ top: Math.max(0, top), behavior: 'auto' }) }
      close.focus({ preventScroll: true })
    })
  }

  // ── 复习提醒 ────────────────────────────────────────────────────────────────
  const REMINDER_KIND = { keyPoint: '必会点', comparison: '易混对比', example: '例子 / 易错', detail: '详解', quiz: '自测题' }
  function kindLabel(kind) { return REMINDER_KIND[kind] || String(kind || '复习项') }
  function librarySessionTitle(id) {
    const hit = arr(ui.libraryCache).find(x => x && (String(x.id) === String(id) || String(x.sessionId) === String(id)))
    if (hit && hit.title) return hit.title
    if (ui.latest && String(id) === ui.meetingId) return sessionTitle(ui.latest)
    return String(id || '某堂课')
  }
  async function openRemindersModal() {
    openModal({ kind: 'reminders' })
    if (!ui.reminders.loaded && !ui.reminders.loading) void loadReminders()
  }
  function reminderItemText(item) {
    const text = String((item && (item.textSnapshot || item.snapshot)) || '').trim()
    return text || '（' + kindLabel(item && item.kind) + '）'
  }
  function reminderDue(item) {
    const now = Number(ui.reminders.now) || Date.now()
    return Number(item && item.nextAt) <= now
  }
  function renderRemindersModal() {
    const body = $('lrModalBody'); if (!body) return
    body.replaceChildren()
    const r = ui.reminders
    body.append(h('p', { class: 'lr-modalNote' }, '只在本机提醒：连续记住 3 次记为已掌握；点“记住了 / 还没记住”只更新这份本机队列，不调用模型，也不改原文、导图标记或云资料。'))
    const top = h('div', { class: 'lr-modalToolbar' }, h('span', { role: 'status', 'aria-live': 'polite' }, r.loading ? '正在读取本机提醒…' : '到期 ' + arr(r.due).length + ' 条 · 共 ' + arr(r.items).length + ' 条'), btn('刷新', () => { ui.reminders.error = ''; renderRemindersModal(); void loadReminders() }, 'lr-ghost'))
    body.append(top)
    if (r.error) body.append(h('p', { class: 'lr-error', role: 'alert' }, '读取本机提醒失败：' + r.error))
    const due = arr(r.due), items = arr(r.items)
    const dueIds = new Set(due.map(x => x && x.id))
    const upcoming = items.filter(x => x && !dueIds.has(x.id))
    const renderRow = (item, isDue) => {
      const session = String(item.sessionId || '')
      const isCurrent = Boolean(session) && session === ui.meetingId
      const streak = Number(item.consecutiveCorrect ?? item.streak ?? 0)
      const title = librarySessionTitle(session)
      const row = h('article', { class: 'lr-reminderRow' + (isDue ? ' is-due' : ''), dataset: { reminderId: item.id || '' } })
      const head = h('div', { class: 'lr-reminderHead' },
        h('span', { class: 'lr-tag' }, kindLabel(item.kind)),
        h('span', { class: 'lr-reminderSource' + (isCurrent ? ' is-current' : '') }, isCurrent ? '当前课堂' : ('来源 · ' + title)),
        item.mastered ? h('span', { class: 'lr-tag lr-tagOk' }, '已掌握') : null,
        item.needsRecheck || item.recheck ? h('span', { class: 'lr-tag lr-tagWarn', title: '题目或内容改过，需要重新核对' }, '题目已改，需重核') : null)
      const text = h('p', { class: 'lr-reminderText' }, reminderItemText(item))
      const when = isDue ? ('已到期' + (item.nextAt ? ' · 原定 ' + fmtDT(item.nextAt) : '')) : ('下次 ' + fmtDT(item.nextAt))
      const meta = h('p', { class: 'lr-reminderMeta' }, when + ' · 连续记住 ' + streak + ' 次 / 3' + (item.lastResult ? ' · 上次 ' + (item.lastResult === 'remembered' || item.lastResult === '记住了' ? '记住了' : '还没记住') : '') + (item.reviewVersionId && item.reviewVersionId !== activeReviewId() ? ' · 来自旧版本' : ''))
      const acts = h('div', { class: 'lr-itemActions' })
      const busy = Boolean(ui.reminderBusy) && ui.reminderBusy.id === item.id
      if (isDue) {
        acts.append(btn('记住了', () => submitReminder(item, 'remembered'), 'lr-primary', { disabled: Boolean(ui.reminderBusy) || busy }), btn('还没记住', () => submitReminder(item, 'forgot'), 'lr-ghost', { disabled: Boolean(ui.reminderBusy) || busy }))
      } else if (item.mastered) {
        acts.append(h('span', { class: 'lr-mutedText' }, '已掌握；想复习可先打开来源。'))
      } else {
        acts.append(h('span', { class: 'lr-mutedText' }, '还没到期；到期后再核对，不用提前死记。'))
      }
      acts.append(btn('打开来源', () => { void openReminderSource(item) }, 'lr-linkBtn'))
      acts.append(btn('移除提醒', () => { void removeReminder(item) }, 'lr-linkBtn lr-linkDanger', { disabled: Boolean(ui.reminderBusy) || busy }))
      row.append(head, text, meta, acts)
      return row
    }
    body.append(h('section', { class: 'lr-reminderSection' }, h('h3', { class: 'lr-subTitle' }, '现在到期（' + due.length + '）')))
    if (due.length) { const list = h('div', { class: 'lr-reminderList' }); due.forEach(item => list.append(renderRow(item, true))); body.append(list) }
    else body.append(h('p', { class: 'lr-emptySmall' }, r.loaded ? '现在没有到期的复习提醒。可以回到复习版，在必会点 / 对比 / 例子 / 详解 / 自测题旁点“加入提醒”。' : '正在读取本机提醒…'))
    if (upcoming.length) {
      body.append(h('section', { class: 'lr-reminderSection' }, h('h3', { class: 'lr-subTitle' }, '稍后到期 / 已掌握（' + upcoming.length + '）')))
      const list = h('div', { class: 'lr-reminderList' })
      upcoming.slice().sort((a, b) => Number(a.nextAt) - Number(b.nextAt)).forEach(item => list.append(renderRow(item, reminderDue(item))))
      body.append(list)
    }
  }
  async function toggleReminder(kind, item, snapshot) {
    if (!item || ui.busyLocks.has('reminder-toggle') || ui.reminderBusy) return
    const vid = activeReviewId()
    if (!vid) { setActionError('还没有正式复习版，不能加复习提醒。'); return }
    if (!ui.meetingId) { setActionError('当前课堂还没有识别到课堂 ID，暂时不能保存提醒；请刷新后重试。'); return }
    const existing = currentReminder(kind, item.id, vid)
    const txt = String(snapshot || item.text || item.title || item.question || '').trim().slice(0, 300)
    if (!existing && !txt) { setActionError('这条内容没有足够的文字可加入提醒。'); return }
    ui.busyLocks.add('reminder-toggle'); ui.actionError = ''; ui.actionNote = ''
    try {
      if (existing) {
        await post('/api/classroom/learn/reminders/remove', { id: existing.id })
        ui.actionNote = '已从本机复习提醒中移除（不影响复习内容和标记）。'
      } else {
        const data = await post('/api/classroom/learn/reminders/add', { sessionId: ui.meetingId, reviewVersionId: vid, itemId: item.id, kind, textSnapshot: txt })
        ui.actionNote = data && data.duplicate ? '这条已经在提醒队列里了。' : '已加入本机复习提醒：1 → 2 → 4 → 5 → 7 → 15 → 30 天；连对 3 次记为掌握。'
      }
      await loadReminders()
    } catch (error) { setActionError(takeServerError(error, '提醒没有保存：')) }
    finally { ui.busyLocks.delete('reminder-toggle'); renderReview(ui.latest) }
  }
  async function submitReminder(item, result) {
    if (!item || !item.id || ui.reminderBusy) return
    ui.reminderBusy = { id: item.id }; ui.actionError = ''
    renderRemindersModal()
    try {
      const data = await post('/api/classroom/learn/reminders/result', { id: item.id, result })
      ui.actionNote = result === 'remembered' ? '已记为“记住了”；按间隔队列安排下一次核对。' : '已记为“还没记住”；稍后会更早再见到它，不打乱其它课堂。'
      await loadReminders()
      if (data && data.item && data.item.mastered) ui.actionNote = '连续记住 3 次，已掌握；仍可手动移除提醒或打开来源复习。'
    } catch (error) { ui.actionError = takeServerError(error, '这次结果没有记录：') }
    finally { ui.reminderBusy = null; if (ui.modal && ui.modal.kind === 'reminders') renderRemindersModal(); renderReview(ui.latest) }
  }
  async function removeReminder(item) {
    if (!item || !item.id || ui.reminderBusy) return
    ui.reminderBusy = { id: item.id }; renderRemindersModal()
    try {
      await post('/api/classroom/learn/reminders/remove', { id: item.id })
      await loadReminders()
      ui.actionNote = '已移除这条本机复习提醒。'
    } catch (error) { ui.actionError = takeServerError(error, '移除没有成功：') }
    finally { ui.reminderBusy = null; if (ui.modal && ui.modal.kind === 'reminders') renderRemindersModal(); renderReview(ui.latest) }
  }
  async function openReminderSource(item) {
    if (!item || !item.sessionId) { showToast('这条提醒没有可用的来源课堂。'); return }
    await navigateToTarget({ sessionId: String(item.sessionId), reviewVersionId: item.reviewVersionId || '', itemId: item.itemId || '', nodeId: item.nodeId || '', fromReminder: true })
  }

  function init() {
    buildToolbar()
    buildLayerShell()
    initSplitter()
    initMapTools()
    initReading()
    initOutline()
    initModals()
    updateToolbarPressed()
    if (lsGet(LS.focus, false)) document.documentElement.classList.add('lr-focus')
    ui.simple = lsGet('classroomLearning.simple.v1', false); document.documentElement.classList.toggle('lr-simple', ui.simple)
    ui.outlineOpen = lsGet(LS.outline, true) !== false
    applyAppearancePrefs()
    loadBackgroundImage()
    void loadReminders()
    void loadLibraryCache(true)
    setInterval(tickRunning, 1000)
    setInterval(() => { if (!document.hidden) void refreshDueBadge() }, 60000)
    if (WA) {
      const st = WA.getState(); if (st) onState(st)
      ui.currentTab = WA.getActiveTab ? WA.getActiveTab() : 'notes'
      syncOutline()
    }
    document.addEventListener('keydown', onGlobalKey)
  }
  // ── 按课续读位置 ────────────────────────────────────────────────────────────
  const readingTimers = {}
  function readingMap() { const value = lsGet(LS.reading, {}); return value && typeof value === 'object' ? value : {} }
  function readingEl(tab) { return tab === 'review' ? root : tab === 'notes' ? $('notesBody') : tab === 'qa' ? $('qaList') : null }
  function saveReadingFor(tab, mid) {
    if (!mid || !tab) return
    const el = readingEl(tab); if (!el) return
    const map = readingMap(); const prev = map[mid] && typeof map[mid] === 'object' ? map[mid] : {}
    map[mid] = Object.assign({}, prev, { [tab]: { top: Math.round(el.scrollTop || 0), at: Date.now(), reviewId: tab === 'review' ? activeReviewId() : '' } })
    lsSet(LS.reading, map)
  }
  function scheduleSaveReading(tab) {
    const mid = ui.meetingId; if (!mid) return
    clearTimeout(readingTimers[tab])
    readingTimers[tab] = setTimeout(() => saveReadingFor(tab, mid), 260)
  }
  function saveReadingNow(tab) { clearTimeout(readingTimers[tab]); saveReadingFor(tab, ui.meetingId) }
  function restoreReading(tab, force = false) {
    const el = readingEl(tab); if (!el || !ui.meetingId) return
    const key = ui.meetingId + '|' + (tab === 'review' ? activeReviewId() : '')
    if (!force && ui.restoredFor[tab] === key) return
    ui.restoredFor[tab] = key
    const entry = (readingMap()[ui.meetingId] || {})[tab]
    if (!entry || !(Number(entry.top) > 0)) return
    if (tab === 'review' && entry.reviewId && entry.reviewId !== activeReviewId()) return
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    if (max <= 0) return
    el.scrollTop = Math.min(Number(entry.top), max)
  }
  function restoreReviewReadingOnce() {
    if (ui.currentTab !== 'review') return
    restoreReading('review')
  }
  function initReading() {
    root.addEventListener('scroll', () => scheduleSaveReading('review'), { passive: true })
    const notes = $('notesBody'); if (notes) notes.addEventListener('scroll', () => scheduleSaveReading('notes'), { passive: true })
    const qa = $('qaList'); if (qa) qa.addEventListener('scroll', () => scheduleSaveReading('qa'), { passive: true })
    window.addEventListener('pagehide', () => { for (const tab of ['review', 'notes', 'qa']) saveReadingNow(tab) })
    document.addEventListener('visibilitychange', () => { if (document.hidden) for (const tab of ['review', 'notes', 'qa']) saveReadingNow(tab) })
  }

  // ── 阅读大纲与当前节高亮 ────────────────────────────────────────────────────
  let outlineNav = null, outlineItems = [], outlineRaf = 0
  const outlineReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  function outlineContainer() { return ui.currentTab === 'review' ? root : ui.currentTab === 'notes' ? $('notesBody') : null }
  function directOutlineNav(container) {
    if (!container) return null
    for (const child of container.children) if (child.classList && child.classList.contains('lr-outline')) return child
    return null
  }
  function outlineClip(value) { return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 46) }
  function collectOutlineItems(tab, container) {
    const items = []
    const push = (target, label, sub) => {
      if (!target || !label || items.length >= 80) return
      items.push({ target, label: label.slice(0, 46), sub: Boolean(sub) })
    }
    if (!container) return items
    if (tab === 'review') {
      if (!getReview()) return items
      const nodes = container.querySelectorAll('.lr-reviewMain .lr-card, .lr-reviewMain .lr-section, .lr-glossary')
      for (const el of nodes) {
        if (el.closest('.lr-detailBody, details.lr-detail, .lr-evidenceDrawer, .lr-detailDrawer')) continue
        const titleEl = el.matches('.lr-section') ? el.querySelector('.lr-secHead .lr-secTitle') : el.querySelector('.lr-cardLabel, .lr-secHead .lr-secTitle, h3, h4')
        push(el, outlineClip(titleEl ? titleEl.textContent : ''), false)
      }
      if (ui.mode === 'recall' || (ui.mode === 'review' && ui.filter === 'quiz')) {
        container.querySelectorAll('.lr-quizItem').forEach((el, index) => {
          const question = el.querySelector('.lr-question p, .lr-question')
          push(el, '自测 ' + (index + 1) + ' · ' + outlineClip(question ? question.textContent : ''), true)
        })
      }
      return items
    }
    if (tab === 'notes') {
      const heads = container.querySelectorAll('.mdHeading, .conceptHead')
      for (const el of heads) {
        if (el.closest('.lr-outline')) continue
        let label = ''
        if (el.classList.contains('conceptHead')) {
          const first = el.firstChild
          label = first && first.nodeType === 3 ? first.textContent : el.textContent.replace(/⌘\s*定位导图/g, '')
        } else label = el.textContent
        push(el, outlineClip(label), false)
      }
      if (!items.length) {
        const paras = container.querySelectorAll('.summaryParagraph')
        let n = 0
        for (const el of paras) {
          if (el.closest('.lr-outline')) continue
          n += 1; if (n > 24) break
          const bits = el.textContent.replace(/^\s*[-*•]\s*/, '').replace(/\s+/g, ' ').trim()
          push(el, '段 ' + n + ' · ' + outlineClip(bits) + (bits.length > 46 ? '…' : ''), false)
        }
      }
    }
    return items
  }
  function buildOutlineNav(items, tab) {
    const nav = document.createElement('nav')
    nav.id = 'lrReadingOutline'; nav.className = 'lr-outline'; nav.setAttribute('aria-label', tab === 'review' ? '正式复习版阅读大纲' : '随堂速记阅读大纲')
    nav.setAttribute('data-lr-outline', tab)
    const head = h('div', { class: 'lr-outlineHead' }, h('strong', {}, '本页大纲'), h('span', {}, tab === 'review' ? '点击跳转 · 当前节高亮' : '随堂速记 · 点击跳转'))
    nav.append(head)
    if (!items.length) {
      nav.append(h('p', { class: 'lr-outlineEmpty' }, tab === 'review' ? '当前视图没有可跳转的小节。' : '这页速记还没有可提取的标题或段落。'))
      return nav
    }
    const list = h('ol', { class: 'lr-outlineList' })
    items.forEach((item, index) => {
      const b = h('button', { type: 'button', class: 'lr-outlineLink', 'data-lr-outline-index': String(index) }, item.label || ('第 ' + (index + 1) + ' 节'))
      b.addEventListener('click', () => jumpToOutline(item, tab))
      list.append(h('li', { class: 'lr-outlineItem' + (item.sub ? ' is-sub' : '') }, b))
    })
    nav.append(list)
    return nav
  }
  function jumpToOutline(item, tab) {
    const container = tab === 'review' ? root : tab === 'notes' ? $('notesBody') : null
    if (!container || !item || !item.target || !item.target.isConnected) return
    const cRect = container.getBoundingClientRect(), tRect = item.target.getBoundingClientRect()
    const sticky = outlineNav && outlineNav.isConnected ? (outlineNav.offsetHeight || 0) : 0
    const top = Math.max(0, container.scrollTop + (tRect.top - cRect.top) - sticky - 14)
    const smooth = !(outlineReduce && outlineReduce.matches)
    try { container.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' }) } catch { container.scrollTop = top }
    scheduleOutlineActive()
  }
  function scheduleOutlineActive() {
    if (outlineRaf || !window.requestAnimationFrame) return
    outlineRaf = requestAnimationFrame(() => { outlineRaf = 0; updateOutlineActive() })
  }
  function updateOutlineActive() {
    if (!outlineNav || !outlineNav.isConnected || !outlineItems.length) return
    const container = outlineContainer()
    if (!container) return
    const cRect = container.getBoundingClientRect()
    if (cRect.width === 0 && cRect.height === 0) return
    const threshold = cRect.top + (outlineNav.offsetHeight || 0) + 22
    const max = container.scrollHeight - container.clientHeight
    let active = 0
    if (max > 0 && container.scrollTop >= max - 4) active = outlineItems.length - 1
    else for (let i = 0; i < outlineItems.length; i += 1) {
      const r = outlineItems[i].target.getBoundingClientRect()
      if (r.top <= threshold) active = i; else break
    }
    outlineItems.forEach((item, i) => {
      const b = outlineNav.querySelector('[data-lr-outline-index="' + i + '"]'); if (!b) return
      const on = i === active
      b.classList.toggle('is-current', on)
      if (on) b.setAttribute('aria-current', 'location'); else b.removeAttribute('aria-current')
    })
  }
  function removeOutlineNav(container) {
    const nav = directOutlineNav(container); if (!nav) return
    const hgt = nav.offsetHeight || 0
    const top = container.scrollTop || 0
    nav.remove()
    if (top > 0 && hgt > 0) container.scrollTop = Math.max(0, top - hgt)
  }
  function syncOutline() {
    const container = outlineContainer(), tab = ui.currentTab
    const allowed = ui.outlineOpen && container && (tab !== 'review' || Boolean(getReview()))
    // 大纲只属于当前视图。随堂速记与复习正文切换时两个容器都可能留着旧导航，
    // 必须先清掉非当前容器的副本（同一 id 只能出现一次，滚动高亮也只针对唯一导航）。
    for (const old of document.querySelectorAll('#lrReadingOutline, .lr-outline[data-lr-outline]')) {
      if (!container || old.parentNode !== container || old.getAttribute('data-lr-outline') !== tab) {
        if (outlineNav === old) outlineNav = null
        old.remove()
      }
    }
    if (!allowed) {
      if (container) removeOutlineNav(container)
      if (outlineNav && outlineNav.isConnected) removeOutlineNav(outlineNav.parentNode)
      outlineNav = null; outlineItems = []
      const b = $('lrOutlineBtn'); if (b) b.setAttribute('aria-disabled', container && (tab !== 'review' || getReview()) ? 'false' : 'true')
      return
    }
    const items = collectOutlineItems(tab, container)
    let nav = directOutlineNav(container)
    const fresh = buildOutlineNav(items, tab)
    if (nav) {
      const oldHeight = nav.offsetHeight, top = container.scrollTop
      nav.replaceWith(fresh); nav = fresh
      if (top > 0 && oldHeight) container.scrollTop = Math.max(0, top - oldHeight + (nav.offsetHeight || 0))
    } else {
      container.insertBefore(fresh, container.firstChild)
      nav = fresh
    }
    outlineNav = nav; outlineItems = items
    scheduleOutlineActive()
  }
  function toggleOutline() {
    if (ui.currentTab !== 'notes' && ui.currentTab !== 'review') { showToast('阅读大纲在随堂速记和复习正文中可用。'); return }
    ui.outlineOpen = !ui.outlineOpen
    lsSet(LS.outline, ui.outlineOpen)
    updateToolbarPressed()
    syncOutline()
  }
  function initOutline() {
    root.addEventListener('scroll', scheduleOutlineActive, { passive: true })
    const notes = $('notesBody'); if (notes) notes.addEventListener('scroll', scheduleOutlineActive, { passive: true })
    window.addEventListener('resize', scheduleOutlineActive)
  }

  // ── 可拖动比例分栏 ──────────────────────────────────────────────────────────
  const narrowQuery = window.matchMedia ? window.matchMedia('(max-width: 960px)') : null
  const DEFAULT_SPLIT_RATIO = 0.38
  const SPLIT_SNAP_TICKS = [0.25, 0.38, 0.5, 0.62, 0.75]
  const SPLIT_SNAP_TOLERANCE = 0.03
  let splitterEl = null, notesPaneEl = null, mapPaneEl = null, workspaceEl = null, splitDrag = null, resizeTick = 0
  function isNarrow() { return Boolean(narrowQuery && narrowQuery.matches) }
  function splitSavedRatio() { const raw = lsGet(LS.split, null); const n = typeof raw === 'number' ? raw : raw && Number(raw.ratio); return Number.isFinite(n) && n > 0 ? clamp(n, 0.18, 0.8) : DEFAULT_SPLIT_RATIO }
  function snapSplitRatio(ratio) {
    const clamped = clamp(Number.isFinite(ratio) ? ratio : DEFAULT_SPLIT_RATIO, 0.18, 0.8)
    let best = null, bestDist = SPLIT_SNAP_TOLERANCE
    for (const tick of SPLIT_SNAP_TICKS) {
      const dist = Math.abs(clamped - tick)
      if (dist <= bestDist) { best = tick; bestDist = dist }
    }
    return best == null ? clamped : best
  }
  function splitLayoutMode() { return document.documentElement.getAttribute('data-layout') || 'split' }
  function clearSplitInline() { if (!notesPaneEl) return; notesPaneEl.style.flex = ''; notesPaneEl.style.width = ''; notesPaneEl.style.maxWidth = ''; notesPaneEl.style.minWidth = '' }
  function splitMetrics() {
    if (!workspaceEl) return null
    const cs = getComputedStyle(workspaceEl)
    const gap = parseFloat(cs.columnGap || cs.gap || '0') || 0
    const divider = splitterEl ? (parseFloat(getComputedStyle(splitterEl).width) || 10) : 0
    const total = workspaceEl.clientWidth
    const avail = total - gap * 2 - divider
    if (!(avail > 240)) return null
    const lo = Math.min(280, Math.round(avail * 0.5)), hi = Math.max(lo, avail - 320)
    return { avail, lo, hi }
  }
  function applySplitter() {
    if (!splitterEl || !notesPaneEl) return
    const layout = splitLayoutMode()
    const disabled = isNarrow() || layout !== 'split'
    if (disabled) { splitterEl.hidden = true; splitterEl.tabIndex = -1; clearSplitInline(); return }
    const m = splitMetrics(); if (!m) { splitterEl.hidden = true; splitterEl.tabIndex = -1; return }
    splitterEl.hidden = false; splitterEl.tabIndex = 0
    const ratio = splitDrag && Number.isFinite(splitDrag.ratio) ? splitDrag.ratio : splitSavedRatio()
    const px = clamp(Math.round(ratio * m.avail), m.lo, m.hi)
    notesPaneEl.style.minWidth = '0'
    notesPaneEl.style.maxWidth = 'none'
    notesPaneEl.style.width = px + 'px'
    notesPaneEl.style.flex = '0 0 ' + px + 'px'
    const pct = Math.round(px / m.avail * 100)
    splitterEl.setAttribute('aria-valuemin', String(Math.round(m.lo / m.avail * 100)))
    splitterEl.setAttribute('aria-valuemax', String(Math.round(m.hi / m.avail * 100)))
    splitterEl.setAttribute('aria-valuenow', String(pct))
    splitterEl.setAttribute('aria-valuetext', '阅读区约占 ' + pct + '%，导图区约占 ' + (100 - pct) + '%。左右拖动调整，靠近常用刻度时松开会自动吸附；上下键按刻度调整；双击复位。')
  }
  function saveSplitRatio(ratio) {
    if (isNarrow()) return
    lsSet(LS.split, { ratio: clamp(Number(ratio) || DEFAULT_SPLIT_RATIO, 0.18, 0.8), at: Date.now() })
  }
  function resetSplitter() {
    if (isNarrow()) return
    try { localStorage.removeItem(LS.split) } catch { /* ignore */ }
    splitDrag = null
    applySplitter()
  }
  function nudgeSplitter(direction, big) {
    if (isNarrow() || splitLayoutMode() !== 'split') return
    const m = splitMetrics(); if (!m) return
    let base = splitDrag && Number.isFinite(splitDrag.ratio) ? splitDrag.ratio : splitSavedRatio()
    const cur = clamp(Math.round(base * m.avail), m.lo, m.hi)
    const step = big ? 32 : 16
    const px = clamp(cur + direction * step, m.lo, m.hi)
    if (px === cur) return
    const baseTick = SPLIT_SNAP_TICKS.find(t => Math.abs(t - base) < 1e-6)
    const rawRatio = px / m.avail
    let ratio = snapSplitRatio(rawRatio)
    if (baseTick !== undefined && Math.abs(ratio - baseTick) < 1e-6) {
      // 已停在刻度上时，不要被同一刻度的吸附范围吃掉这次按键：对齐到下一个可达刻度。
      const loRatio = m.lo / m.avail, hiRatio = m.hi / m.avail
      const next = SPLIT_SNAP_TICKS.filter(t => t >= loRatio - 1e-9 && t <= hiRatio + 1e-9 && (direction > 0 ? t > baseTick + 1e-6 : t < baseTick - 1e-6))
      if (next.length) ratio = direction > 0 ? next[0] : next[next.length - 1]
      else ratio = rawRatio
    }
    splitDrag = { ratio }
    applySplitter()
    saveSplitRatio(ratio)
  }
  function initSplitter() {
    workspaceEl = document.querySelector('.workspace')
    if (!workspaceEl) return
    notesPaneEl = workspaceEl.querySelector('.notesPane'); mapPaneEl = workspaceEl.querySelector('.mapPane')
    if (!notesPaneEl || !mapPaneEl) return
    if (!splitterEl) {
      splitterEl = h('div', { id: 'learningSplitter', class: 'lr-splitter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': '调整阅读区与导图区宽度', tabindex: '0', title: '拖动调整比例（松开时靠近刻度自动吸附）；上下键按刻度调整；双击复位' })
      workspaceEl.insertBefore(splitterEl, mapPaneEl)
      let dragId = null
      splitterEl.addEventListener('pointerdown', event => {
        if (event.button !== 0 || isNarrow() || splitLayoutMode() !== 'split') return
        event.preventDefault()
        dragId = event.pointerId
        try { splitterEl.setPointerCapture(dragId) } catch { /* ignore */ }
        splitterEl.classList.add('is-dragging')
        splitDrag = { ratio: splitSavedRatio() }
      })
      splitterEl.addEventListener('pointermove', event => {
        if (!splitDrag || dragId !== event.pointerId) return
        const m = splitMetrics(); if (!m) return
        const rect = workspaceEl.getBoundingClientRect()
        const cs = getComputedStyle(workspaceEl); const gap = parseFloat(cs.columnGap || cs.gap || '0') || 0
        const px = clamp(event.clientX - rect.left - gap - 4, m.lo, m.hi)
        splitDrag = { ratio: px / m.avail }
        applySplitter()
      })
      const endDrag = event => {
        if (!splitDrag || dragId !== event.pointerId) return
        const ratio = snapSplitRatio(splitDrag.ratio)
        try { splitterEl.releasePointerCapture(dragId) } catch { /* ignore */ }
        dragId = null; splitterEl.classList.remove('is-dragging')
        splitDrag = null
        saveSplitRatio(ratio); applySplitter()
      }
      splitterEl.addEventListener('pointerup', endDrag)
      splitterEl.addEventListener('pointercancel', endDrag)
      splitterEl.addEventListener('dblclick', () => resetSplitter())
      splitterEl.addEventListener('keydown', event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); nudgeSplitter(-1, event.shiftKey) }
        else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); nudgeSplitter(1, event.shiftKey) }
        else if (event.key === 'Home') { event.preventDefault(); resetSplitter() }
      })
    }
    if (!splitterEl.dataset.boundResize) {
      splitterEl.dataset.boundResize = '1'
      window.addEventListener('resize', () => { clearTimeout(resizeTick); resizeTick = setTimeout(applySplitter, 80) })
      if (narrowQuery) {
        const onChange = () => { if (isNarrow()) splitDrag = null; applySplitter() }
        if (narrowQuery.addEventListener) narrowQuery.addEventListener('change', onChange)
        else if (narrowQuery.addListener) narrowQuery.addListener(onChange)
      }
    }
    applySplitter()
  }

  // ── 导图工具：搜索、逐个定位、折叠分支、完整面包屑 ──────────────────────────
  function mapNodes(st = ui.latest) {
    const formal = st && st.learning && Array.isArray(st.learning.mapNodes) ? st.learning.mapNodes.filter(n => n && n.id && n.label) : []
    if (formal.length) return formal
    return st && st.mindmap ? arr(st.mindmap.nodes).filter(n => n && n.id && n.label) : []
  }
  function mapNodeMaps(st = ui.latest) {
    const nodes = mapNodes(st); const byId = new Map(), kids = new Map(), depth = new Map(), parentOf = new Map()
    for (const n of nodes) byId.set(n.id, n)
    for (const n of nodes) {
      const p = n.parent || n.parentId || null
      if (p && byId.has(p) && p !== n.id) { parentOf.set(n.id, p); if (!kids.has(p)) kids.set(p, []); kids.get(p).push(n.id) }
      else parentOf.set(n.id, null)
    }
    const walk = (id, guard) => { if (depth.has(id)) return depth.get(id); if (guard.has(id)) return 0; guard.add(id); const p = parentOf.get(id); const d = p ? walk(p, guard) + 1 : 0; depth.set(id, d); return d }
    for (const n of nodes) walk(n.id, new Set())
    return { nodes, byId, kids, depth, parentOf }
  }
  function mapAncestors(id, st = ui.latest) {
    const maps = mapNodeMaps(st), chain = []; let cur = maps.byId.has(id) ? id : null; const seen = new Set()
    while (cur && !seen.has(cur)) { seen.add(cur); chain.unshift(cur); cur = maps.parentOf.get(cur) }
    return chain
  }
  function filterNodes(fullNodes, st) {
    if (!Array.isArray(fullNodes) || !fullNodes.length) return fullNodes
    const recall = ui.mode === 'recall' && ui.currentTab === 'review' && Boolean(st && st.learning && st.learning.review)
    const allowed = new Set(fullNodes.map(n => n.id))
    if (recall && !ui.recallShowAll) {
      const tempState = st && st.mindmap ? st : { mindmap: { nodes: fullNodes } }
      const maps = mapNodeMaps(tempState)
      for (const id of [...allowed]) if ((maps.depth.get(id) || 0) > 2) allowed.delete(id)
    } else if (!recall && ui.mapCollapsed.size) {
      const tempState = { mindmap: { nodes: fullNodes } }
      const maps = mapNodeMaps(tempState)
      const blocked = new Set()
      for (const id of ui.mapCollapsed) if (allowed.has(id)) for (const child of maps.kids.get(id) || []) {
        const stack = [child]
        while (stack.length) { const c = stack.pop(); if (blocked.has(c)) continue; blocked.add(c); for (const k of maps.kids.get(c) || []) stack.push(k) }
      }
      for (const id of blocked) allowed.delete(id)
    }
    return fullNodes.filter(n => allowed.has(n.id))
  }
  window.ClassroomMapTools = { filterNodes }
  function pruneCollapsed(st) {
    const maps = mapNodeMaps(st)
    for (const id of [...ui.mapCollapsed]) if (!maps.kids.has(id)) ui.mapCollapsed.delete(id)
  }
  function recomputeMapSearch() {
    const q = String(ui.mapSearch.query || '').trim().toLowerCase()
    const terms = q ? q.split(/\s+/).filter(Boolean) : []
    ui.mapSearch.hits = terms.length ? mapNodes().filter(n => n.id !== 'root' && terms.every(t => String(n.label || '').toLowerCase().includes(t))).map(n => n.id) : []
    if (!ui.mapSearch.hits.length) ui.mapSearch.index = -1
    else if (ui.mapSearch.index < 0 || ui.mapSearch.index >= ui.mapSearch.hits.length) ui.mapSearch.index = 0
  }
  function ensureNodeRevealed(id) {
    if (!id) return false
    let changed = false
    for (const anc of mapAncestors(id)) {
      if (anc !== id && ui.mapCollapsed.has(anc)) { ui.mapCollapsed.delete(anc); changed = true }
      const depth = mapNodeMaps().depth.get(anc)
      if (ui.mode === 'recall' && ui.currentTab === 'review' && getReview() && depth > 2 && !ui.recallShowAll) { ui.recallShowAll = true; changed = true }
    }
    if (changed && WA) WA.redrawMapLocal()
    return changed
  }
  function navigateMapHit(dir) {
    const hits = ui.mapSearch.hits
    if (!hits.length) return
    const len = hits.length
    ui.mapSearch.index = ((Number(ui.mapSearch.index) || 0) + dir + len) % len
    const id = hits[ui.mapSearch.index]
    ensureNodeRevealed(id)
    if (WA && WA.centerMapNode) { WA.centerMapNode(id) }
    afterMapRender(); updateBreadcrumb()
  }
  function clearMapSearch() {
    ui.mapSearch = { query: '', hits: [], index: -1 }
    const input = $('lrMapSearch'); if (input) input.value = ''
    afterMapRender(); renderMapTools(ui.latest)
  }
  function toggleMapFold(id) {
    if (!id || id === 'root' || isRecall()) return
    const maps = mapNodeMaps(); if (!maps.kids.has(id)) return
    if (ui.mapCollapsed.has(id)) ui.mapCollapsed.delete(id); else ui.mapCollapsed.add(id)
    if (WA) WA.redrawMapLocal()
    afterMapRender(); updateBreadcrumb(); renderMapTools(ui.latest)
  }
  function onMapLayerClick(event) {
    const el = event.target && event.target.closest ? event.target.closest('.node') : null
    if (!el) return
    if (event.target.closest('.mark-btn, .lr-foldBtn')) return
    const id = el.dataset.nodeId; if (!id || id === 'root') return
    openNodeDetail(id)
  }
  function onMapLayerKey(event) {
    const el = event.target && event.target.closest ? event.target.closest('.node') : null
    if (!el) return
    if (event.target.closest('button, a, input, textarea, select')) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = el.dataset.nodeId; if (!id || id === 'root') return
    event.preventDefault()
    if (WA) { WA.centerMapNode(id) }
    openNodeDetail(id)
  }
  function initMapTools() {
    if (!mapTools) return
    mapTools.replaceChildren()
    const input = h('input', { id: 'lrMapSearch', type: 'search', class: 'lr-mapSearch', maxlength: '60', autocomplete: 'off', spellcheck: 'false', placeholder: '搜导图节点…', 'aria-label': '搜索本课导图节点' })
    input.value = ui.mapSearch.query || ''
    input.addEventListener('input', () => { ui.mapSearch.query = input.value; ui.mapSearch.index = -1; recomputeMapSearch(); afterMapRender(); updateMapSearchUI() })
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); navigateMapHit(event.shiftKey ? -1 : 1) } else if (event.key === 'Escape') { event.preventDefault(); clearMapSearch(); input.focus() } })
    const meta = h('span', { id: 'lrMapSearchMeta', class: 'lr-mapSearchMeta', role: 'status', 'aria-live': 'polite' })
    const prev = btn('上一个', () => navigateMapHit(-1), 'lr-mapBtn', { id: 'lrMapSearchPrev', title: '上一个匹配节点（Shift+Enter）' })
    const next = btn('下一个', () => navigateMapHit(1), 'lr-mapBtn', { id: 'lrMapSearchNext', title: '下一个匹配节点（Enter）' })
    const clear = btn('清除', () => { clearMapSearch(); const i = $('lrMapSearch'); if (i) i.focus() }, 'lr-mapBtn', { id: 'lrMapSearchClear' })
    const detail = btn('详情', () => { const id = WA && WA.getSelectedNodeId ? WA.getSelectedNodeId() : ''; if (id) openNodeDetail(id) }, 'lr-mapBtn', { id: 'lrMapDetailBtn', title: '打开当前选中导图节点的知识点详情卡' })
    const fold = btn('折叠分支', () => { const id = WA && WA.getSelectedNodeId ? WA.getSelectedNodeId() : ''; toggleMapFold(id) }, 'lr-mapBtn', { id: 'lrMapFoldBtn', title: '折叠或展开当前选中的分支（仅普通阅读）' })
    const expand = btn('全部展开', () => { ui.mapCollapsed.clear(); if (WA) WA.redrawMapLocal(); afterMapRender(); updateBreadcrumb(); renderMapTools(ui.latest) }, 'lr-mapBtn', { id: 'lrMapExpandBtn', title: '展开所有已折叠的导图分支' })
    mapTools.append(h('div', { class: 'lr-mapRow' }, input, prev, next, clear, meta, h('span', { class: 'lr-mapSpacer' }), detail, fold, expand))
    mapTools.append(h('nav', { id: 'lrMapBreadcrumb', class: 'lr-breadcrumb', 'aria-label': '当前导图节点的完整路径' }))
    const layer = $('mapNodes')
    if (layer) { layer.addEventListener('click', onMapLayerClick); layer.addEventListener('keydown', onMapLayerKey) }
    renderMapTools(ui.latest); updateBreadcrumb()
  }
  function updateMapSearchUI() {
    const meta = $('lrMapSearchMeta'), q = String(ui.mapSearch.query || '').trim()
    const hits = ui.mapSearch.hits || [], idx = ui.mapSearch.index
    if (meta) meta.textContent = !q ? '' : hits.length ? (idx + 1) + ' / ' + hits.length + ' · 回车下一个' : '没有匹配的节点'
    const prev = $('lrMapSearchPrev'), next = $('lrMapSearchNext'), clear = $('lrMapSearchClear')
    if (prev) prev.disabled = !hits.length
    if (next) next.disabled = !hits.length
    if (clear) clear.disabled = !q
    const input = $('lrMapSearch'); if (input && input.value !== (ui.mapSearch.query || '')) input.value = ui.mapSearch.query || ''
  }
  function renderMapTools(st) {
    if (!mapTools) return
    if (!$('lrMapSearch')) { initMapTools(); return }
    const sel = WA && WA.getSelectedNodeId ? WA.getSelectedNodeId() : ''
    const maps = mapNodeMaps(st || ui.latest)
    const canFold = Boolean(sel && sel !== 'root' && maps.kids.has(sel) && ui.mode !== 'recall')
    const detail = $('lrMapDetailBtn'), fold = $('lrMapFoldBtn'), expand = $('lrMapExpandBtn')
    if (detail) detail.disabled = !sel
    if (fold) { fold.disabled = !canFold; const collapsed = sel && ui.mapCollapsed.has(sel); fold.textContent = collapsed ? '展开分支' : '折叠分支'; fold.setAttribute('aria-expanded', canFold ? (collapsed ? 'false' : 'true') : 'false'); fold.hidden = ui.mode === 'recall' }
    if (expand) { expand.disabled = ui.mapCollapsed.size === 0 || ui.mode === 'recall'; expand.hidden = ui.mode === 'recall' }
    updateMapSearchUI(); updateBreadcrumb()
  }
  function afterMapRender() {
    const layer = $('mapNodes'); if (!layer) return
    const maps = mapNodeMaps()
    const recall = ui.mode === 'recall' && ui.currentTab === 'review' && Boolean(getReview())
    const hitSet = new Set(ui.mapSearch.hits || []), current = (ui.mapSearch.hits || [])[ui.mapSearch.index] || ''
    const nodes = layer.querySelectorAll('.node')
    for (const el of nodes) {
      const id = el.dataset.nodeId; const node = maps.byId.get(id); if (!node) continue
      el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0')
      const hasKids = maps.kids.has(id)
      let aria = String(node.label || '') + (node.relation ? '（关系：' + node.relation + '）' : '')
      if (hasKids) aria += ui.mapCollapsed.has(id) ? '，已折叠 ' + (maps.kids.get(id) || []).length + ' 个子分支' : '，已展开'
      el.setAttribute('aria-label', '导图节点：' + aria)
      el.classList.toggle('lr-mapHit', hitSet.has(id))
      el.classList.toggle('lr-mapCur', id === current)
      if (!recall && hasKids && id !== 'root') {
        let b = el.querySelector(':scope > .lr-foldBtn')
        if (!b) {
          b = h('button', { type: 'button', class: 'lr-foldBtn', 'aria-label': (ui.mapCollapsed.has(id) ? '展开分支：' : '折叠分支：') + String(node.label || ''), title: '折叠或展开这个分支（不影响数据）' }, ui.mapCollapsed.has(id) ? '+' : '−')
          b.addEventListener('click', event => { event.stopPropagation(); toggleMapFold(id) })
          el.append(b)
        }
        b.textContent = ui.mapCollapsed.has(id) ? '+' : '−'
        b.setAttribute('aria-expanded', ui.mapCollapsed.has(id) ? 'false' : 'true')
        b.setAttribute('aria-label', (ui.mapCollapsed.has(id) ? '展开分支：' : '折叠分支：') + String(node.label || ''))
        el.classList.toggle('lr-isCollapsed', ui.mapCollapsed.has(id))
      }
      el.querySelectorAll('.mark-btn').forEach(m => { m.setAttribute('aria-label', (m.getAttribute('aria-label') || m.textContent || '标记') ) })
    }
    updateMapSearchUI()
  }
  function updateBreadcrumb() {
    const crumb = $('lrMapBreadcrumb'); if (!crumb) return
    crumb.replaceChildren()
    const maps = mapNodeMaps()
    const sel = WA && WA.getSelectedNodeId ? WA.getSelectedNodeId() : ''
    if (!sel || !maps.byId.has(sel)) { crumb.append(h('span', { class: 'lr-crumbHint' }, '路径：点选导图节点后在这里显示从根到该节点的完整路径。')); return }
    const chain = mapAncestors(sel)
    crumb.append(h('span', { class: 'lr-crumbPrefix' }, '路径：'))
    chain.forEach((id, i) => {
      if (i) crumb.append(h('span', { class: 'lr-crumbSep', 'aria-hidden': 'true' }, ' › '))
      const node = maps.byId.get(id); const label = String(node.label || id)
      if (i === chain.length - 1) crumb.append(h('span', { class: 'lr-crumbCur', 'aria-current': 'location', title: label }, label.slice(0, 40)))
      else crumb.append(h('button', { type: 'button', class: 'lr-crumbBtn', title: '回到上级节点：' + label, on: { click: () => { ensureNodeRevealed(id); if (WA && WA.centerMapNode) WA.centerMapNode(id); afterMapRender(); updateBreadcrumb() } } }, label.slice(0, 22) + (label.length > 22 ? '…' : '')))
    })
  }

  // ── 知识点详情卡（路径 / 说明 / 证据） ────────────────────────────────────────
  function findReviewDetail(st, node) {
    const review = getReview(st); if (!review) return null
    const ids = []
    if (node.detailId) ids.push(node.detailId)
    for (const id of arr(node.detailIds)) if (id && !ids.includes(id)) ids.push(id)
    const details = arr(review.details).filter(x => x && typeof x === 'object')
    if (ids.length) { const hit = details.find(d => ids.includes(d.id)); if (hit) return hit }
    return null
  }
  function openNodeDetail(id) {
    if (!id || !mapNodeMaps().byId.has(id)) { showToast('这个知识点在当前导图中已不存在。'); return }
    if (ui.detailNodeId !== id) ui.detailReturn = document.activeElement
    ui.detailNodeId = id; ui.detailTab = 'explain'; ui.detailRaw = false
    renderNodeDetail()
    requestAnimationFrame(() => { const drawer = $('lrNodeDetail'); const close = drawer && drawer.querySelector('.lr-detailClose'); if (close) close.focus({ preventScroll: true }) })
  }
  function closeNodeDetail() {
    if (!ui.detailNodeId) return
    const back = ui.detailReturn; ui.detailNodeId = ''; ui.detailReturn = null
    if (detailRoot) { detailRoot.hidden = true; detailRoot.replaceChildren() }
    if (back && back.isConnected && typeof back.focus === 'function') { try { back.focus({ preventScroll: true }) } catch { /* ignore */ } }
  }
  function renderNodeDetail() {
    if (!detailRoot) return
    const id = ui.detailNodeId
    if (!id) { detailRoot.hidden = true; detailRoot.replaceChildren(); return }
    const st = ui.latest, maps = mapNodeMaps(st), node = maps.byId.get(id)
    if (!node) { closeNodeDetail(); return }
    const detail = findReviewDetail(st, node)
    detailRoot.hidden = false
    detailRoot.replaceChildren()
    const close = h('button', { type: 'button', class: 'lr-iconBtn lr-detailClose', 'aria-label': '关闭知识点详情', title: '关闭（Esc）' }, '✕')
    close.addEventListener('click', closeNodeDetail)
    detailRoot.append(h('header', { class: 'lr-drawerHead' }, h('div', {}, h('h2', { id: 'lrDetailTitle', class: 'lr-drawerTitle', tabindex: '-1' }, '知识点详情'), h('p', { class: 'lr-drawerSub' }, '只是看，不改动导图或原文')), close))
    const chain = mapAncestors(id)
    const nav = h('nav', { class: 'lr-detailPath', 'aria-label': '知识点路径' })
    chain.forEach((cid, i) => {
      if (i) nav.append(h('span', { class: 'lr-crumbSep', 'aria-hidden': 'true' }, ' › '))
      const cn = maps.byId.get(cid); const label = String(cn.label || cid)
      if (cid === id) nav.append(h('span', { class: 'lr-crumbCur', 'aria-current': 'location' }, label))
      else nav.append(h('button', { type: 'button', class: 'lr-crumbBtn', on: { click: () => { openNodeDetail(cid); ensureNodeRevealed(cid); if (WA && WA.centerMapNode) WA.centerMapNode(cid); afterMapRender(); updateBreadcrumb() } } }, label.slice(0, 22)))
    })
    detailRoot.append(nav)
    const card = h('div', { class: 'lr-detailCard' }, h('h3', { class: 'lr-detailNodeTitle' }, node.label || id))
    if (node.relation) card.append(h('p', { class: 'lr-detailRelation' }, '关系：' + node.relation))
    const marks = (st.mindmap && st.mindmap.marks) || {}
    const badges = []
    if (marks && marks[id] && marks[id].important) badges.push('重点')
    if (marks && marks[id] && marks[id].unfamiliar) badges.push('待复习')
    if (badges.length) card.append(h('p', { class: 'lr-detailMarks' }, '本机标记：' + badges.join(' · ')))
    detailRoot.append(card)
    const body = h('div', { class: 'lr-detailBody' })
    if (detail) {
      if (detail.title) body.append(h('h4', { class: 'lr-subTitle' }, detail.title))
      body.append(mdBlocks(detail.bodyMarkdown || '（这条详解暂时没有正文）'))
      const evIds = [...new Set([...arr(detail.evidenceIds), ...arr(node.evidenceIds)])]
      if (evIds.length) body.append(h('div', { class: 'lr-itemActions' }, evidenceButton(evIds, detail.title || node.label)))
      const rm = reminderButton('detail', detail, detail.title || node.label || '')
      if (rm) body.append(h('div', { class: 'lr-itemActions' }, rm))
    } else {
      body.append(h('p', { class: 'lr-emptySmall' }, '这条导图节点没有关联的详解正文。它可能来自 v0.8 的原始导图或旧立即绘制结果；旧导图、总结与标记仍保留显示。'))
      const ev = evidenceButton(node.evidenceIds, node.label); if (ev) body.append(h('div', { class: 'lr-itemActions' }, ev))
    }
    if (node.pinnedLabel) body.append(h('p', { class: 'lr-muted lr-footNote' }, '这个节点的名称曾由用户人工修订。'))
    detailRoot.append(body)
    detailRoot.append(linksDetailSection(id))
    if (isRecall()) detailRoot.append(h('p', { class: 'lr-muted lr-footNote' }, '当前处于背诵自测；这里只查看导图说明，正式版答案仍需在自测题里主动点开。'))
  }
  function renderNodeModal() { const body = $('lrModalBody'); if (!body) return; const id = ui.detailNodeId || (WA && WA.getSelectedNodeId ? WA.getSelectedNodeId() : ''); body.replaceChildren(h('p', { class: 'lr-emptySmall' }, '知识点详情显示在右侧抽屉中。')) ; if (id) { const n = mapNodeMaps().byId.get(id); if (n) body.append(h('h3', { class: 'lr-detailNodeTitle' }, n.label || id)) } }

  // ── 跨课堂知识库（本机搜索、用户确认后关联） ─────────────────────────────────
  function openKnowledgeModal() {
    ui.knowledge = { query: ui.knowledge.query || '', items: null, loading: false, error: '', searched: false, linkConfirm: '', note: '' }
    openModal({ kind: 'knowledge' })
    void ensureLinks()
  }
  async function searchKnowledge() {
    const k = ui.knowledge
    const raw = String(k.query || '').trim()
    if (k.loading) return
    if (!raw) { k.items = []; k.searched = false; k.error = ''; renderKnowledgeModal(); return }
    const words = raw.split(/\s+/).filter(Boolean).slice(0, 6)
    const q = words.join(' ').slice(0, 100)
    k.query = q.slice(0, 100); k.loading = true; k.error = ''; renderKnowledgeModal()
    try {
      const data = await api('/api/classroom/study/search?q=' + encodeURIComponent(q))
      k.items = arr(data.items); k.searched = true
      k.skipped = Number(data.skipped) || 0
      k.index = data.index || null
    } catch (error) { k.error = errText(error); k.items = null; k.searched = false }
    finally { k.loading = false; if (ui.modal && ui.modal.kind === 'knowledge') renderKnowledgeModal() }
  }
  function knowledgeCanLink() {
    return Boolean(getReview() && activeReviewId() && WA && WA.getSelectedNodeId && WA.getSelectedNodeId())
  }
  async function confirmKnowledgeLink(match) {
    const sel = WA && WA.getSelectedNodeId ? WA.getSelectedNodeId() : ''
    const st = ui.latest
    if (!getReview() || !activeReviewId()) { showToast('当前课堂还没有正式复习版，不能在知识点上建立关联。'); return }
    if (!sel) { showToast('先在导图里点选一个节点，再到知识库连接。'); return }
    const node = mapNodeMaps(st).byId.get(sel); const label = node ? String(node.label || sel) : sel
    const other = String(match.title || librarySessionTitle(match.sessionId))
    const ok = await askConfirm({
      title: '连接这两个知识点？',
      body: '将本机的「' + label + '」与「' + other + '」中的「' + String(match.label || '知识点') + '」建立联想关联。只在本机保存指针与备注，不发送到云端，不会移动或删除任何内容；之后可以在知识点详情里移除。',
      ok: '确认本机连接', cancel: '先不连接',
    })
    if (!ok) return
    const key = 'link:' + match.sessionId + ':' + match.itemId
    if (ui.busyLocks.has(key)) return
    ui.busyLocks.add(key)
    try {
      await post('/api/classroom/learn/links/add', {
        from: { sessionId: ui.meetingId, reviewVersionId: activeReviewId(), nodeId: sel },
        to: { sessionId: String(match.sessionId), reviewVersionId: String(match.reviewVersionId), itemId: String(match.itemId) },
        note: '',
      })
      ui.actionNote = '已在本机连接：' + label + ' ↔ ' + other + '。'
      ui.links.loaded = false
      await ensureLinks(true)
    } catch (error) { ui.knowledge.error = takeServerError(error, '连接没有保存：') }
    finally { ui.busyLocks.delete(key); if (ui.modal && ui.modal.kind === 'knowledge') renderKnowledgeModal(); if (ui.detailNodeId) renderNodeDetail() }
  }
  async function ensureLinks(force = false) {
    if (ui.links.loading) return
    if (ui.links.loaded && !force) return
    ui.links.loading = true
    try { const data = await api('/api/classroom/learn/links'); ui.links.items = arr(data.items); ui.links.loaded = true; ui.links.error = '' }
    catch (error) { ui.links.error = errText(error) }
    finally {
      ui.links.loading = false
      if (ui.detailNodeId) renderNodeDetail()
      if (ui.modal && ui.modal.kind === 'knowledge') renderKnowledgeModal()
    }
  }
  function linkBadge(info, prefix) {
    if (!info) return null
    if (!info.exists) return h('span', { class: 'lr-tag lr-tagWarn' }, prefix + '：那堂课已不存在')
    if (!info.versionExists) return h('span', { class: 'lr-tag lr-tagWarn' }, prefix + '：关联的旧版本已不存在')
    if (!info.available) return h('span', { class: 'lr-tag lr-tagWarn' }, prefix + '：来源内容已改或不可用' + (info.reason === 'old-version' ? '（旧版本）' : ''))
    if (info.stale) return h('span', { class: 'lr-tag lr-tagWarn' }, prefix + '：来自旧版本')
    return null
  }
  function linkOther(link) {
    const me = String(ui.meetingId)
    const fromMe = link && link.from && String(link.from.sessionId) === me
    if (fromMe) return { end: link.to, state: link.toState, mine: link.from, out: true }
    return { end: link.from, state: link.fromState, mine: link.to, out: false }
  }
  function linksDetailSection(nodeId) {
    const wrap = h('section', { class: 'lr-linksSection', id: 'lrDetailLinks', 'aria-label': '本机跨课堂关联' })
    wrap.append(h('h3', { class: 'lr-subTitle' }, '本机跨课堂关联'))
    const me = String(ui.meetingId)
    const list = arr(ui.links.items).filter(x => x && ((x.from && String(x.from.sessionId) === me && x.from.nodeId === nodeId) || (x.to && String(x.to.sessionId) === me && x.to.nodeId === nodeId)))
    if (ui.links.loading && !ui.links.loaded) wrap.append(h('p', { class: 'lr-emptySmall' }, '正在读取本机关联…'))
    else if (ui.links.error) { wrap.append(h('p', { class: 'lr-error' }, '读取关联失败：' + ui.links.error)); wrap.append(btn('重试', () => { ui.links.error = ''; void ensureLinks(true) }, 'lr-linkBtn')) }
    else if (!list.length) wrap.append(h('p', { class: 'lr-emptySmall' }, '还没有跨课堂关联。点工具栏「知识库」搜索其他课堂，在结果里确认后可连接到当前知识点。'))
    else for (const link of list) {
      const o = linkOther(link)
      const row = h('div', { class: 'lr-linkRow', dataset: { linkId: link.id || '' } })
      row.append(h('div', { class: 'lr-linkHead' }, h('span', { class: 'lr-tag' }, '本机关联'), h('span', { class: 'lr-reminderSource' }, librarySessionTitle(o.end && o.end.sessionId))))
      if (o.end && o.end.nodeId) row.append(h('p', { class: 'lr-linkMeta' }, '目标知识点：导图节点 ' + String(o.end.nodeId)))
      else row.append(h('p', { class: 'lr-linkMeta' }, '目标知识点：复习条目 ' + String(o.end && o.end.itemId || '')))
      row.append(h('p', { class: 'lr-linkMeta' }, (link.createdAt ? '建立于 ' + fmtDT(link.createdAt) : '') + (link.note ? ' · 备注：' + link.note : '')))
      const badge = linkBadge(o.state, '目标')
      if (badge) row.append(badge)
      if (o.end && o.state && o.state.available) {
        row.append(h('div', { class: 'lr-itemActions' },
          btn('打开目标', () => { void navigateToTarget({ sessionId: o.end.sessionId, reviewVersionId: o.end.reviewVersionId || '', itemId: o.end.itemId || '', nodeId: o.end.nodeId || '', fromLink: true }) }, 'lr-linkBtn', { 'data-testid': 'link-open' }),
          btn('移除关联', () => { void removeLink(link) }, 'lr-linkBtn lr-linkDanger', { 'data-testid': 'link-remove' })))
      } else row.append(h('div', { class: 'lr-itemActions' }, btn('移除关联', () => { void removeLink(link) }, 'lr-linkBtn lr-linkDanger', { 'data-testid': 'link-remove' })))
      wrap.append(row)
    }
    return wrap
  }
  async function removeLink(link) {
    if (!link || !link.id) return
    const ok = await askConfirm({ title: '移除这条本机关联？', body: '只删除这两个知识点之间的关联记录，不会删课堂、导图、正式版或原文；以后可以重新连接。', ok: '移除关联', cancel: '保留', danger: true })
    if (!ok) return
    try { await post('/api/classroom/learn/links/remove', { id: link.id }); ui.actionNote = '已移除本机关联。'; ui.links.loaded = false; await ensureLinks(true) }
    catch (error) { showToast(takeServerError(error, '移除没有成功：')) }
  }
  function renderKnowledgeModal() {
    const body = $('lrModalBody'); if (!body) return
    body.replaceChildren()
    const k = ui.knowledge, links = ui.links
    body.append(h('p', { class: 'lr-safetyNote' }, '只搜索本机保存、当前用户自己的课堂（标题、正式复习条目、术语、重点），不调用云、不写查询日志、不会自动上云或生成关联。点结果可进入对应课堂；建立关联前会再次确认。'))
    const input = h('input', { id: 'lrKnowledgeQuery', type: 'search', class: 'lr-textInput lr-knowledgeInput', maxlength: '100', placeholder: '例如：动作电位 阈值', 'aria-label': '搜索本机课堂的知识点', autocomplete: 'off', 'data-testid': 'knowledge-input' })
    input.value = k.query || ''
    input.addEventListener('input', () => { k.query = input.value })
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void searchKnowledge() } })
    const form = h('form', { id: 'lrKnowledgeForm', class: 'lr-knowledgeForm', on: { submit: event => { event.preventDefault(); void searchKnowledge() } } },
      input, h('button', { type: 'submit', class: 'lr-btn lr-primary', id: 'lrKnowledgeSearchBtn', disabled: Boolean(k.loading), 'data-testid': 'knowledge-search' }, k.loading ? '正在搜索…' : '搜索本机课堂'))
    body.append(form)
    const status = h('p', { class: 'lr-muted', role: 'status', 'aria-live': 'polite' })
    if (k.error) status.textContent = '搜索失败：' + k.error
    else if (k.loading) status.textContent = '正在本机查找，请稍候…'
    else if (k.searched) status.textContent = '找到 ' + arr(k.items).length + ' 堂课' + (k.skipped ? '；' + k.skipped + ' 个文件暂时读不了' : '') + '。只显示本机已保存的课堂。'
    else status.textContent = '全词匹配，中英文按字面；最多 20 堂课、每课 8 条匹配。'
    body.append(status)
    if (k.searched && !k.loading && !k.error) {
      if (!arr(k.items).length) body.append(h('p', { class: 'lr-emptySmall' }, '没有找到匹配内容。可以换一个更短的关键词；不会联机扩展搜索。'))
      for (const course of arr(k.items)) {
        const section = h('section', { class: 'lr-knowledgeCourse', dataset: { sessionId: course.sessionId || course.id || '' } })
        section.append(h('h3', { class: 'lr-subTitle' }, String(course.title || '未命名课堂') + ' · ' + String(course.date || fmtDate(course.createdAt))))
        for (const match of arr(course.matches)) {
          const row = h('article', { class: 'lr-knowledgeMatch', dataset: { itemId: match.itemId || '', where: match.where || match.kind || '' } })
          row.append(h('div', { class: 'lr-reminderHead' },
            h('span', { class: 'lr-tag' }, String(match.label || match.kind || '知识点')),
            String(match.time) ? h('span', { class: 'lr-muted' }, '原文位置 ' + match.time) : null))
          row.append(h('p', { class: 'lr-reminderText' }, String(match.snippet || match.text || '')))
          const can = Boolean(match.itemId && match.reviewVersionId && getReview() && activeReviewId() && WA && WA.getSelectedNodeId && WA.getSelectedNodeId())
          const acts = h('div', { class: 'lr-itemActions' })
          acts.append(btn('进入这堂课', () => { void navigateToTarget({ sessionId: String(match.sessionId || course.sessionId || course.id), reviewVersionId: String(match.reviewVersionId || ''), itemId: String(match.itemId || ''), fromSearch: true }) }, 'lr-linkBtn', { 'data-testid': 'knowledge-enter' }))
          acts.append(btn('连接当前知识点', () => { void confirmKnowledgeLink(match) }, 'lr-linkBtn', { disabled: !can, title: can ? '确认后把当前选中的导图节点与这个条目在本机连接' : '需要当前课堂有正式版，并在导图中先选中一个节点', 'data-testid': 'knowledge-link' }))
          row.append(acts)
          section.append(row)
        }
        body.append(section)
      }
    }
    const linkSection = h('section', { class: 'lr-reminderSection', id: 'lrKnowledgeLinks' })
    linkSection.append(h('h3', { class: 'lr-subTitle' }, '本机已保存的跨课堂关联（' + arr(links.items).length + '）'))
    if (links.error) linkSection.append(h('p', { class: 'lr-error' }, '读取关联失败：' + links.error))
    if (!arr(links.items).length) linkSection.append(h('p', { class: 'lr-emptySmall' }, links.loading ? '正在读取关联…' : '还没有关联。先搜索并确认，连接会保存在本机。'))
    for (const link of arr(links.items).slice(0, 40)) {
      const other = linkOther(link); const otherEnd = other.end || {}
      linkSection.append(h('p', { class: 'lr-linkMeta' }, (other.out ? '从当前课 → ' : '到当前课 ← ') + librarySessionTitle(otherEnd.sessionId) + ' · ' + String(otherEnd.itemId || otherEnd.nodeId || '') + (link.note ? ' · 备注：' + link.note : '')))
    }
    body.append(linkSection)
  }

  // ── 定位到条目 / 原文 / 导图节点 ─────────────────────────────────────────────
  function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }
  async function locateReviewItem(itemId) {
    if (!itemId) return
    await delay(60)
    const nodes = root.querySelectorAll('[data-lr-item-id], [data-lr-detail-id]')
    let target = null
    for (const el of nodes) if (el.dataset.lrItemId === itemId || el.dataset.lrDetailId === itemId) { target = el; break }
    if (!target) { showToast('当前正式版里没有找到这条内容（可能已被修订或来自旧版本）。'); return }
    target.scrollIntoView({ block: 'center', behavior: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    target.classList.add('lr-flash')
    target.setAttribute('tabindex', '-1')
    try { target.focus({ preventScroll: true }) } catch { /* ignore */ }
    setTimeout(() => { if (target.isConnected) target.classList.remove('lr-flash') }, 2400)
  }
  async function navigateToTarget(target) {
    if (!target || !target.sessionId) { showToast('这个目标没有可用的课堂来源。'); return }
    const sid = String(target.sessionId)
    const same = sid === String(ui.meetingId)
    if (!same) {
      const ok = await askConfirm({
        title: '进入另一堂课？',
        body: '将切换到本机保存的「' + librarySessionTitle(sid) + '」并离开当前课堂视图。只读取，不调用云生成；不会改动任何课堂内容、标记或笔记。' + (target.reviewVersionId && target.reviewVersionId !== activeReviewId() ? ' 这个链接指向历史版本，我只会在当前正式版中尽量定位同一 id。' : ''),
        ok: '进入这堂课', cancel: '留在当前课堂',
      })
      if (!ok) return
      if (!WA || !WA.selectMeeting) { showToast('当前工作区不支持切换课堂。'); return }
      try { await WA.selectMeeting(sid) } catch (error) { showToast('切换失败：' + errText(error)); return }
      for (let i = 0; i < 12 && String(ui.meetingId) !== sid; i++) await delay(60)
      if (String(ui.meetingId) !== sid) {
        if (WA && WA.getState && WA.getState() && String(meetingIdOf(WA.getState())) === sid) onState(WA.getState())
        else { showToast('没有切换到这堂课：可能正在录音、保存或另一堂课正在切换。'); return }
      }
    }
    if (ui.modal) closeModal()
    if (target.nodeId) {
      if (WA) { try { if (WA.switchTab) WA.switchTab('review'); } catch { /* ignore */ } }
      if (isNarrow()) { /* map pane 在单列下位于下方，centerMapNode 仍会定位并选中 */ }
      const ok = WA && WA.centerMapNode ? WA.centerMapNode(String(target.nodeId)) : false
      if (!ok) showToast('目标导图节点已不存在或当前导图无法显示。')
      else { ensureNodeRevealed(String(target.nodeId)); openNodeDetail(String(target.nodeId)); afterMapRender(); updateBreadcrumb() }
      return
    }
    if (target.itemId) {
      if (ui.currentTab !== 'review' && WA && WA.switchTab) WA.switchTab('review')
      setMode('review')
      if (target.fromReminder) ui.filter = 'all'
      renderReview(ui.latest)
      await locateReviewItem(String(target.itemId))
      if (target.reviewVersionId && activeReviewId() && target.reviewVersionId !== activeReviewId()) ui.actionNote = '这是来自历史版本的提醒/关联；已在当前正式版中按同一 id 尝试定位。'
    }
  }

  // ── 正式版历史版本、恢复、人工修订 ──────────────────────────────────────────
  async function openHistory() {
    if (!getReview() && !ui.meetingId) return
    ui.history = { items: null, loading: false, error: '', busyId: '', previewId: '', preview: null, confirmRestore: '', revisions: null, revLoading: false, revError: '' }
    openModal({ kind: 'history' })
    await loadHistoryData()
  }
  async function loadHistoryData() {
    const hst = ui.history; hst.loading = true; hst.error = ''
    if (ui.modal && ui.modal.kind === 'history') renderHistoryModal()
    try {
      const [versions, revisions] = await Promise.all([
        api('/api/classroom/learning/versions'),
        api('/api/classroom/learning/revisions').catch(error => ({ ok: false, error: errText(error) })),
      ])
      hst.items = arr(versions.items); hst.current = versions.currentReviewVersionId || ''
      if (revisions && revisions.ok === false) hst.revError = revisions.error || '读取修订日志失败'; else { hst.revisions = arr(revisions.items || revisions.revisions); hst.revError = '' }
    } catch (error) { hst.error = errText(error); hst.items = null }
    finally { hst.loading = false; if (ui.modal && ui.modal.kind === 'history') renderHistoryModal(); if (ui.modal && ui.modal.kind === 'history' && ui.modal.kind === 'history') renderModal() }
  }
  async function previewVersion(id) {
    if (!id || ui.history.busyId) return
    ui.history.previewId = id; ui.history.preview = null; ui.history.previewLoading = true; renderHistoryModal()
    try { const data = await api('/api/classroom/learning/versions?versionId=' + encodeURIComponent(id)); ui.history.preview = data.version || null }
    catch (error) { ui.history.error = errText(error) }
    finally { ui.history.previewLoading = false; if (ui.modal && ui.modal.kind === 'history') renderHistoryModal() }
  }
  async function restoreVersion(version) {
    if (!version || !version.id || ui.history.busyId) return
    const ok = await askConfirm({
      title: '恢复这份历史版本？',
      body: '将把「' + String(version.title || version.id) + '」（' + fmtDT(version.at) + '）作为当前正式版。系统会追加一份恢复快照，旧版本和修订日志都保留；当前自测连对/掌握状态会清零，需要重新作答；恢复会同步导图，旧 marks 保留。不会调用云。',
      ok: '确认恢复', cancel: '先不恢复',
    })
    if (!ok) return
    ui.history.busyId = version.id; renderHistoryModal()
    try {
      const data = await post('/api/classroom/learning/restore', { versionId: version.id, expectedRev: ui.latest && ui.latest.rev })
      ui.history.preview = null; ui.history.previewId = ''; ui.history.busyId = ''
      if (data.state) { adoptState(data.state); if (WA && WA.redrawMapLocal) WA.redrawMapLocal() }
      ui.actionNote = '已恢复所选版本，并追加了新快照；历史版本仍可回看。自测进度已重置。'
      showToast('已恢复：' + String(version.title || version.id))
      await loadHistoryData()
    } catch (error) {
      const msg = takeServerError(error, '恢复没有成功：')
      ui.history.busyId = ''; ui.history.error = msg
      if (error && error.code === 'conflict') { ui.history.error = '内容已被更新（冲突），已载入最新状态。请重新查看后再选择是否恢复。' + msg.replace(/^.*?[:：]/, '') }
      if (ui.modal && ui.modal.kind === 'history') renderHistoryModal()
    }
  }
  function renderHistoryModal() {
    const body = $('lrModalBody'); if (!body) return
    const hst = ui.history
    body.replaceChildren()
    body.append(h('p', { class: 'lr-safetyNote' }, '每次人工修订都会追加一份快照，原版本不会删除。恢复也只是追加一份“恢复”快照，不会覆盖历史。全文只在预览时按需读取，不调用云。'))
    if (hst.loading) body.append(h('p', { class: 'lr-muted', role: 'status' }, '正在读取本课版本元数据与修订日志…'))
    if (hst.error) body.append(h('p', { class: 'lr-error', role: 'alert' }, hst.error))
    const top = h('div', { class: 'lr-modalToolbar' }, h('span', { class: 'lr-muted' }, '共 ' + arr(hst.items).length + ' 个快照' + (hst.current ? ' · 当前 ' + shortVersion(hst.current) : '')), btn('刷新', () => { hst.items = null; hst.revisions = null; void loadHistoryData() }, 'lr-ghost'))
    body.append(top)
    const versions = arr(hst.items)
    if (!versions.length && !hst.loading) body.append(h('p', { class: 'lr-emptySmall' }, '还没有可查看的历史版本。'))
    for (const item of versions.slice().sort((a, b) => Number(b.at) - Number(a.at))) {
      const active = item.active || item.id === hst.current || item.id === activeReviewId()
      const row = h('article', { class: 'lr-versionRow' + (active ? ' is-active' : ''), dataset: { versionId: item.id || '' } })
      const c = item.counts || {}
      row.append(h('div', { class: 'lr-reminderHead' },
        h('span', { class: 'lr-tag' + (active ? ' lr-tagOk' : '') }, active ? '当前正式版' : (item.kind === 'restore' ? '历史 · 恢复快照' : item.kind === 'manual' ? '历史 · 人工修订' : '历史版本')),
        h('span', { class: 'lr-muted' }, fmtDT(item.at) + ' · ' + shortVersion(item.id))))
      row.append(h('p', { class: 'lr-reminderText' }, String(item.title || '（未命名课堂）')))
      row.append(h('p', { class: 'lr-reminderMeta' }, '必点 ' + (Number(c.keyPoints) || 0) + ' · 对比 ' + (Number(c.comparisons) || 0) + ' · 例子 ' + (Number(c.examples) || 0) + ' · 自测 ' + (Number(c.quiz) || 0) + ' · 详解 ' + (Number(c.details) || 0)))
      const acts = h('div', { class: 'lr-itemActions' })
      acts.append(btn(hst.previewId === item.id ? '正在预览…' : '预览', () => { void previewVersion(item.id) }, 'lr-linkBtn', { 'data-testid': 'version-preview', 'aria-expanded': hst.previewId === item.id && hst.preview ? 'true' : 'false' }))
      if (!active) acts.append(btn(hst.busyId === item.id ? '正在恢复…' : '恢复为当前正式版', () => { void restoreVersion(item) }, 'lr-linkBtn', { 'data-testid': 'version-restore', disabled: Boolean(hst.busyId) }))
      row.append(acts)
      if (hst.previewId === item.id) {
        if (hst.previewLoading) row.append(h('p', { class: 'lr-muted' }, '正在按需读取这个版本的全文…'))
        else if (hst.preview) {
          const art = hst.preview.artifact || {}, rv = art.review || {}
          const prev = h('div', { class: 'lr-versionPreview' })
          prev.append(h('p', { class: 'lr-muted' }, h('strong', {}, '预览（只读）：'), ' 必会点 ' + arr(rv.keyPoints).length + ' / 对比 ' + arr(rv.comparisons).length + ' / 例子 ' + arr(rv.examples).length + ' / 自测 ' + arr(rv.quiz).length + ' / 详解 ' + arr(rv.details).length))
          if (rv.conclusion) prev.append(h('p', {}, '结论：' + String(rv.conclusion).slice(0, 220)))
          const firstKp = arr(rv.keyPoints)[0]
          if (firstKp && firstKp.text) prev.append(h('p', {}, '首条必点：' + String(firstKp.text).slice(0, 170)))
          if (!active) prev.append(btn('从这份预览恢复', () => { void restoreVersion(item) }, 'lr-btn lr-ghost', { disabled: Boolean(hst.busyId) }))
          row.append(prev)
        }
      }
      body.append(row)
    }
    const rev = h('section', { class: 'lr-reminderSection' })
    rev.append(h('h3', { class: 'lr-subTitle' }, '修订日志（' + arr(hst.revisions).length + ' 条，旧记录保留）'))
    if (hst.revError) rev.append(h('p', { class: 'lr-error' }, hst.revError))
    else if (!hst.revisions) rev.append(h('p', { class: 'lr-emptySmall' }, hst.loading ? '正在读取…' : '修订日志暂时不可用。'))
    else if (!hst.revisions.length) rev.append(h('p', { class: 'lr-emptySmall' }, '还没有人工修订或恢复记录。'))
    for (const item of arr(hst.revisions).slice().reverse().slice(0, 120)) {
      const textOf = v => v == null ? '（无）' : (typeof v === 'string' ? v : JSON.stringify(v))
      rev.append(h('article', { class: 'lr-revisionRow' },
        h('div', { class: 'lr-reminderHead' }, h('span', { class: 'lr-tag' }, item.kind === 'restore' ? '恢复' : item.kind === 'review' ? '复习修订' : item.kind === 'node' ? '导图修订' : String(item.kind || '修订')), h('span', { class: 'lr-muted' }, fmtDT(item.at) + ' · ' + String(item.label || item.targetId || ''))),
        h('p', { class: 'lr-revisionBefore' }, '修订前：' + textOf(item.before).slice(0, 260)),
        h('p', { class: 'lr-revisionAfter' }, '修订后：' + textOf(item.after).slice(0, 260))))
    }
    body.append(rev)
  }
  function openEditReview() {
    if (!getReview()) { showToast('还没有正式复习版，先整理出正式版再人工修订。'); return }
    ui.editing = { open: true, changed: false, error: '', busy: false, target: 'conclusion', drafts: {} }
    openModal({ kind: 'edit' })
  }
  function editFields(review) {
    const list = []
    list.push({ key: 'conclusion', label: '结论（先记住这一句）', value: String(review.conclusion || ''), targetId: review.id || 'review', field: 'conclusion', multiline: true, max: 1200 })
    for (const kp of arr(review.keyPoints)) if (kp && kp.id) list.push({ key: 'kp:' + kp.id, label: '必会点 · ' + String(kp.text || kp.id).slice(0, 28), value: String(kp.text || ''), targetId: kp.id, field: 'text', max: 1200 })
    for (const cmp of arr(review.comparisons)) if (cmp && cmp.id) for (const [field, label] of [['dimension', '比较维度'], ['left', '左侧对象 A'], ['right', '右侧对象 B'], ['difference', '区别 / 易混点']]) list.push({ key: 'cmp:' + cmp.id + ':' + field, label: '易混对比 · ' + String(cmp.left || cmp.id).slice(0, 16) + ' · ' + label, value: String(cmp[field] || ''), targetId: cmp.id, field, max: 1200 })
    for (const ex of arr(review.examples)) if (ex && ex.id) list.push({ key: 'ex:' + ex.id, label: '例子 / 易错 · ' + String(ex.text || ex.id).slice(0, 28), value: String(ex.text || ''), targetId: ex.id, field: 'text', max: 1500 })
    for (const q of arr(review.quiz)) if (q && q.id) for (const [field, label] of [['question', '题目'], ['answer', '答案'], ['explanation', '解析']]) list.push({ key: 'qz:' + q.id + ':' + field, label: '自测题 · ' + String(q.question || q.id).slice(0, 20) + ' · ' + label, value: String(q[field] || ''), targetId: q.id, field, max: 1500 })
    for (const d of arr(review.details)) if (d && d.id) { list.push({ key: 'dt:' + d.id + ':body', label: '详解 · ' + String(d.title || d.id).slice(0, 22) + ' · 正文', value: String(d.bodyMarkdown || ''), targetId: d.id, field: 'body', multiline: true, max: 6000 }); list.push({ key: 'dt:' + d.id + ':title', label: '详解 · 标题', value: String(d.title || ''), targetId: d.id, field: 'title', max: 200 }) }
    return list
  }
  async function saveEditReview() {
    const ed = ui.editing
    const fields = editFields(getReview() || {})
    const cur = fields.find(f => f.key === ed.target); if (!cur || ed.busy) return
    const text = ed.drafts[cur.key] !== undefined ? ed.drafts[cur.key] : cur.value
    if (text === cur.value) { ed.error = '这个字段没有修改。'; renderEditModal(); return }
    if (!String(text).trim()) { ed.error = '内容不能为空；如果要改回原样，可以取消或切换字段。'; renderEditModal(); return }
    ed.busy = true; ed.error = ''; renderEditModal()
    try {
      const data = await post('/api/classroom/edit', { kind: 'review', targetId: cur.targetId, field: cur.field, text, expectedRev: ui.latest && ui.latest.rev })
      editionApplyState(data.state)
      ed.drafts = {}; ed.changed = false; ed.busy = false
      ui.actionNote = '已保存人工修订；原内容已进入历史版本与修订日志，可随时查看或恢复。' + (cur.key.startsWith('qz:') ? ' 修改自测题后该题连对/掌握记录会清零，相关提醒会标记需重核。' : '')
      showToast('修订已保存')
      renderEditModal()
    } catch (error) {
      ed.busy = false
      if (error && error.state) { adoptState(error.state); renderReview(ui.latest) }
      ed.error = error && error.code === 'conflict'
        ? '内容已被更新（冲突）：已载入最新状态；你刚才输入的文字还留在草稿里，请核对后重新保存或放弃。'
        : takeServerError(error, '保存失败：')
      renderEditModal()
    }
  }
  function editionApplyState(state) { if (state) { adoptState(state); if (WA && WA.redrawMapLocal) WA.redrawMapLocal() } }
  function renderEditModal() {
    const body = $('lrModalBody'); if (!body) return
    const ed = ui.editing; const review = getReview()
    body.replaceChildren()
    if (!review) { body.append(h('p', { class: 'lr-emptySmall' }, '当前没有正式复习版可编辑。')); return }
    body.append(h('p', { class: 'lr-safetyNote' }, '人工修订只在本机保存；每次保存会追加一个新快照并保留修订前后文本。不会改动原始转写，也不会调用云。录音/整理进行中时后端会拒绝保存并说明原因。'))
    const fields = editFields(review)
    if (!fields.some(f => f.key === ed.target)) ed.target = fields[0].key
    const cur = fields.find(f => f.key === ed.target) || fields[0]
    const select = h('select', { id: 'lrEditFieldSelect', class: 'lr-select lr-editSelect', 'aria-label': '选择要修订的字段', 'data-testid': 'edit-field' })
    for (const f of fields) { const o = h('option', { value: f.key }, f.label); select.append(o) }
    select.value = cur.key
    select.addEventListener('change', () => { ed.target = select.value; ed.error = ''; renderEditModal() })
    const draft = ed.drafts[cur.key] !== undefined ? ed.drafts[cur.key] : cur.value
    const area = h('textarea', { id: 'lrEditText', class: 'lr-textarea lr-editText', 'aria-label': '修订内容', rows: '10', maxlength: String(cur.max || 6000), spellcheck: 'false', 'data-testid': 'edit-text' }, draft)
    area.value = draft
    area.addEventListener('input', () => { ed.drafts[cur.key] = area.value; ed.changed = fields.some(f => (ed.drafts[f.key] !== undefined ? ed.drafts[f.key] : f.value) !== f.value); const counter = $('lrEditCounter'); if (counter) counter.textContent = area.value.length + ' / ' + (cur.max || 6000) + ' 字 · 尚未保存' })
    const counter = h('p', { id: 'lrEditCounter', class: 'lr-muted' }, draft.length + ' / ' + (cur.max || 6000) + ' 字 · ' + (draft !== cur.value ? '尚未保存' : '与当前值相同'))
    body.append(h('div', { class: 'lr-editRow' }, h('label', { for: 'lrEditFieldSelect', class: 'lr-editLabel' }, '修订字段'), select))
    body.append(h('div', { class: 'lr-editOriginal' }, h('span', { class: 'lr-tag' }, '当前值'), h('p', {}, '当前值会被保留到修订记录，保存后可对照。')))
    body.append(area, counter)
    if (ed.error) body.append(h('p', { class: 'lr-error', role: 'alert', id: 'lrEditError' }, ed.error))
    const acts = h('div', { class: 'lr-modalActions' },
      h('button', { type: 'button', class: 'lr-btn lr-primary', id: 'lrEditSaveBtn', disabled: Boolean(ed.busy), 'data-testid': 'edit-save', on: { click: () => { void saveEditReview() } } }, ed.busy ? '正在保存…' : '保存这次修订'),
      btn('查看版本与修订记录', () => { void openHistory() }, 'lr-ghost', { 'data-testid': 'edit-history' }),
      btn('取消', () => { void requestCloseModal() }, 'lr-ghost'))
    body.append(acts)
    body.append(h('p', { class: 'lr-muted lr-footNote' }, '如果别处刚改过这堂课，保存时会提示冲突并载入最新内容，不会悄悄覆盖；你的未保存文字仍会留在输入框里。'))
  }
  // ── 背景与装饰（四套配色的增量；全部只在本机） ─────────────────────────────
  const BG_DB = 'classroomLearningLocalV1', BG_STORE = 'kv', BG_KEY = 'background', BG_LS = 'classroomLearning.backgroundImage.v1'
  function openBgDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB 不可用')); return }
      let req
      try { req = window.indexedDB.open(BG_DB, 1) } catch (error) { reject(error); return }
      req.onupgradeneeded = () => { try { if (!req.result.objectStoreNames.contains(BG_STORE)) req.result.createObjectStore(BG_STORE) } catch { /* upgrade 失败时由 onerror 处理 */ } }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'))
      req.onblocked = () => reject(new Error('IndexedDB 被占用'))
    })
  }
  async function bgDb(mode, fn) { const db = await openBgDb(); return new Promise((resolve, reject) => { let tx; try { tx = db.transaction(BG_STORE, mode); fn(tx.objectStore(BG_STORE)) } catch (error) { try { db.close() } catch { /* ignore */ } reject(error); return } tx.oncomplete = () => { try { db.close() } catch { /* ignore */ } resolve() }; tx.onerror = () => reject(tx.error || new Error('本机背景存储失败')); tx.onabort = () => reject(tx.error || new Error('本机背景存储被中止')) }) }
  async function idbGetBg() { const db = await openBgDb(); return new Promise((resolve, reject) => { try { const tx = db.transaction(BG_STORE, 'readonly'); const r = tx.objectStore(BG_STORE).get(BG_KEY); r.onsuccess = () => resolve(typeof r.result === 'string' ? r.result : ''); r.onerror = () => reject(r.error); tx.oncomplete = () => { try { db.close() } catch { /* ignore */ } } } catch (error) { try { db.close() } catch { /* ignore */ } reject(error) } }) }
  async function idbSetBg(value) { await bgDb('readwrite', store => { try { store.put(value, BG_KEY) } catch (error) { /* handled by tx error */ } }); }
  async function idbDelBg() { await bgDb('readwrite', store => { try { store.delete(BG_KEY) } catch (error) { /* handled by tx error */ } }); }
  function applyBackground() {
    const html = document.documentElement
    if (ui.bgUrl) { html.style.setProperty('--lr-bg-image', 'url("' + ui.bgUrl + '")'); html.setAttribute('data-lr-bg', 'on') }
    else { html.style.removeProperty('--lr-bg-image'); html.removeAttribute('data-lr-bg') }
  }
  function applyAppearancePrefs() {
    const prefs = lsGet(LS.bg, {}); const plain = Boolean(prefs && prefs.pattern === false)
    const html = document.documentElement
    html.setAttribute('data-lr-decor', plain ? 'plain' : 'pattern')
    html.classList.toggle('lr-plainBg', plain)
    applyBackground()
  }
  async function loadBackgroundImage() {
    applyAppearancePrefs()
    try {
      let data = ''
      try { data = await idbGetBg() } catch { data = '' }
      if (!data) { try { const raw = localStorage.getItem(BG_LS); if (raw) data = JSON.parse(raw) } catch { data = '' } }
      if (typeof data === 'string' && /^data:image\//.test(data)) { ui.bgUrl = data; applyBackground() }
    } catch (error) { ui.bgError = '读取本机背景图片失败：' + errText(error) }
  }
  function readLocalFile(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || '')); reader.onerror = () => reject(new Error('读取图片失败')); reader.readAsDataURL(file) }) }
  async function encodeLocalImage(file) {
    if (!file || !/^image\//.test(file.type || '')) throw new Error('请选择一张本地图片文件。')
    if (file.size > 12 * 1024 * 1024) throw new Error('这张图片超过 12MB；请先在本机压小，再选为背景（不会上传）。')
    const src = await readLocalFile(file)
    const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('这个图片格式无法在本机解码。')); im.src = src })
    let w = img.naturalWidth || img.width, hgt = img.naturalHeight || img.height
    if (!w || !hgt) throw new Error('没有读到有效的图片尺寸。')
    const k = Math.min(1, 1600 / Math.max(w, hgt)); w = Math.max(1, Math.round(w * k)); hgt = Math.max(1, Math.round(hgt * k))
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = hgt
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('本机浏览器无法压缩图片。')
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, hgt); ctx.drawImage(img, 0, 0, w, hgt)
    let out = canvas.toDataURL('image/jpeg', 0.82)
    if (out.length > 4.5 * 1024 * 1024) out = canvas.toDataURL('image/jpeg', 0.65)
    if (out.length > 4.5 * 1024 * 1024) throw new Error('这张图片压缩后仍然过大，未保存；请换一张更小的图片。')
    return out
  }
  async function saveLocalBackground(file) {
    if (ui.bgBusy) return
    ui.bgBusy = true; ui.bgError = ''; ui.bgNote = ''; if (ui.modal && ui.modal.kind === 'background') renderBackgroundModal()
    try {
      const data = await encodeLocalImage(file)
      let where = ''
      try { await idbSetBg(data); where = '本机 IndexedDB'; try { localStorage.removeItem(BG_LS) } catch { /* ignore */ } }
      catch { if (!lsSet(BG_LS, data)) throw new Error('本机浏览器存储空间不足：图片没有保存，图片也不会被上传。请换一张更小的图片或清除背景。'); where = '本机 localStorage（IndexedDB 不可用，已降级）' }
      ui.bgUrl = data; applyBackground()
      ui.bgNote = '背景图片只保存在这个浏览器里（' + where + '）；不会上传、不会写入课堂 JSON，也不会随课堂数据包分发。'
    } catch (error) { ui.bgError = errText(error) }
    finally { ui.bgBusy = false; if (ui.modal && ui.modal.kind === 'background') renderBackgroundModal() }
  }
  async function clearLocalBackground() {
    if (ui.bgBusy) return
    ui.bgBusy = true; ui.bgError = ''; ui.bgNote = ''
    try { try { await idbDelBg() } catch { /* 继续清理其它存储 */ } try { localStorage.removeItem(BG_LS) } catch { /* ignore */ } ui.bgUrl = ''; applyBackground(); ui.bgNote = '已清除这台电脑此浏览器里的背景图片；课堂数据没有改动。' }
    catch (error) { ui.bgError = '清除背景失败：' + errText(error) }
    finally { ui.bgBusy = false; if (ui.modal && ui.modal.kind === 'background') renderBackgroundModal() }
  }
  function renderBackgroundModal() {
    const body = $('lrModalBody'); if (!body) return
    body.replaceChildren()
    const prefs = lsGet(LS.bg, {}) || {}; const plain = prefs.pattern === false
    body.append(h('p', { class: 'lr-safetyNote' }, '这里的背景只影响这台电脑的观感：可选图片只存本机浏览器（IndexedDB，失败时降级 localStorage），不上传、不写课堂 JSON、不随包分发。四套配色、三布局和字号仍由顶栏“外观”管理。'))
    const plainBox = h('label', { class: 'lr-toggleRow', for: 'lrPlainBg' }, h('input', { type: 'checkbox', id: 'lrPlainBg', 'data-testid': 'decor-plain', checked: plain }), h('span', {}, '纯色背景：关闭背景纹样与装饰'))
    plainBox.querySelector('input').addEventListener('change', event => {
      const next = Object.assign({}, prefs, { pattern: !event.target.checked }); lsSet(LS.bg, next); applyAppearancePrefs()
      ui.bgNote = event.target.checked ? '已关闭背景纹样与装饰，改用配色的纯色背景。' : '已恢复四套配色的背景纹样与装饰。'
      renderBackgroundModal()
    })
    body.append(plainBox)
    const imgBox = h('div', { class: 'lr-bgBox' }, h('h3', { class: 'lr-subTitle' }, '可选本地背景图片'))
    if (ui.bgUrl) imgBox.append(h('img', { class: 'lr-bgPreview', src: ui.bgUrl, alt: '当前本地背景图片预览（仅本机）' }))
    else imgBox.append(h('p', { class: 'lr-emptySmall' }, '还没有设置本机背景图片。'))
    const file = h('input', { type: 'file', id: 'lrBgFile', accept: 'image/*', class: 'lr-file', 'data-testid': 'bg-file', disabled: ui.bgBusy })
    file.addEventListener('change', () => { const f = file.files && file.files[0]; if (f) void saveLocalBackground(f) })
    const actions = h('div', { class: 'lr-modalActions' }, h('label', { class: 'lr-fileLabel' + (ui.bgBusy ? ' is-disabled' : '') }, ui.bgBusy ? '正在本机处理图片…' : '选择本地图片', file), btn('清除背景图片', () => { void clearLocalBackground() }, 'lr-ghost lr-dangerText', { id: 'lrBgClear', 'data-testid': 'bg-clear', disabled: ui.bgBusy || !ui.bgUrl }))
    imgBox.append(actions)
    imgBox.append(h('p', { class: 'lr-muted lr-footNote' }, '支持常见图片格式；超过 12MB 或压缩后仍然过大的图片会被拒绝并提示。图片在本机缩到最长边 1600px 后保存。'))
    body.append(imgBox)
    if (ui.bgNote) body.append(h('p', { class: 'lr-note', role: 'status' }, ui.bgNote))
    if (ui.bgError) body.append(h('p', { class: 'lr-error', role: 'alert' }, ui.bgError))
    body.append(h('div', { class: 'lr-modalActions' }, btn('完成', () => { void requestCloseModal() }, 'lr-primary')))
  }

  // ── 用户主动导出 / 打印（只读快照、不联网、不改数据） ─────────────────────
  function exportOutline(st) {
    const maps = mapNodeMaps(st), out = [], seen = new Set()
    const walk = (id, depth, guard) => { if (seen.has(id) || depth > 12 || guard > maps.nodes.length + 2) return; seen.add(id); const n = maps.byId.get(id); if (!n) return; out.push({ depth, label: String(n.label || '') }); for (const child of maps.kids.get(id) || []) walk(child, depth + 1, guard + 1) }
    for (const n of maps.nodes) if (!maps.parentOf.get(n.id)) walk(n.id, 0, 0)
    for (const n of maps.nodes) if (!seen.has(n.id)) walk(n.id, 0, 0)
    return out
  }
  function exportData(st = ui.latest) {
    const review = getReview(st) || {}, l = lr(st), marks = (st && st.mindmap && st.mindmap.marks) || {}, quizState = l.quizState || {}
    const quiz = arr(review.quiz).filter(q => q && typeof q === 'object' && q.question)
    const important = [], unfamiliar = [], mastered = []
    // 正式版导图可能换了节点 id；旧导图上的本机重点/待复习也必须随打印保留。
    const labels = new Map()
    for (const n of mapNodes(st)) labels.set(String(n.id), String(n.label || ''))
    for (const n of arr(st && st.mindmap && st.mindmap.nodes)) if (n && !labels.has(String(n.id))) labels.set(String(n.id), String(n.label || ''))
    const addOnce = (list, label) => { if (label && !list.includes(label)) list.push(label) }
    for (const [id, m] of Object.entries(marks)) {
      if (!m || typeof m !== 'object') continue
      const label = String(labels.get(String(id)) || m.label || id || '')
      if (m.important) addOnce(important, label)
      if (m.unfamiliar) addOnce(unfamiliar, label)
    }
    for (const q of quiz) { const qs = quizState[q.id]; if (qs && qs.mastered) mastered.push(String(q.question || '')) }
    return {
      title: sessionTitle(st), reviewId: activeReviewId(st), exportedAt: new Date(),
      conclusion: String(review.conclusion || ''),
      keyPoints: arr(review.keyPoints).filter(x => x && typeof x === 'object').map(x => String(x.text || '')),
      comparisons: arr(review.comparisons).filter(x => x && typeof x === 'object'),
      examples: arr(review.examples).filter(x => x && typeof x === 'object'),
      details: arr(review.details).filter(x => x && typeof x === 'object' && (x.title || x.bodyMarkdown)),
      uncertainties: arr(review.uncertainties).filter(x => x && typeof x === 'object' && x.text).map(x => String(x.text)),
      quiz, glossary: arr(l.glossary).filter(x => x && typeof x === 'object'), outline: exportOutline(st), important, unfamiliar, mastered,
    }
  }
  function exportOptions() { if (!ui.exportOpts) ui.exportOpts = { details: false, outline: true, marks: true, glossary: true }; return ui.exportOpts }
  function openExport() {
    const review = getReview(); const id = activeReviewId()
    if (!review || !id) { showToast('还不能导出：当前课还没有正式复习版。请先主动点“整合成本课正式复习版”，生成后再导出。'); return }
    openModal({ kind: 'export' })
  }
  function renderExportModal() {
    const body = $('lrModalBody'); if (!body) return
    body.replaceChildren()
    const review = getReview(), id = activeReviewId()
    if (!review || !id) { body.append(h('p', { class: 'lr-emptySmall' }, '当前课还没有正式复习版，不能导出；请先主动点“整合成本课正式复习版”。')); return }
    const data = exportData(), opts = exportOptions(), st = ui.latest
    body.append(h('p', { class: 'lr-safetyNote' }, '这里只读当前正式版和你点名的本机数据，生成一个独立、可打印的文档窗口；不联网、不调用云、不修改课堂数据、不改动自测掌握记录。旧 summary 不会被当成正式复习版。'))
    const box = h('div', { class: 'lr-exportBox' }, h('p', { class: 'lr-muted' }, '当前课堂：' + data.title + ' · 正式版 ' + shortVersion(id)))
    const addOpt = (key, label) => { const cb = h('input', { type: 'checkbox', id: 'lrExportOpt-' + key, 'data-testid': 'export-option-' + key, checked: opts[key] }); cb.addEventListener('change', () => { opts[key] = cb.checked; renderExportModal() }); box.append(h('label', { class: 'lr-toggleRow', for: 'lrExportOpt-' + key }, cb, h('span', {}, label))) }
    addOpt('outline', '导图大纲（' + data.outline.length + ' 个节点）'); addOpt('marks', '本机重点 / 待复习 / 待核对（' + (data.important.length + data.unfamiliar.length) + ' 个标记，已掌握 ' + data.mastered.length + ' 题）'); addOpt('glossary', '本课术语表与人工备注（' + data.glossary.length + ' 条）'); addOpt('details', '可选详解正文（' + data.details.length + ' 条，较长）')
    box.append(h('p', { class: 'lr-muted lr-footNote' }, '固定包含：简短结论、必须掌握、易混对比、例子与应用；自测只先列题目，答案与解析只集中附在文末核对区。没有内容的部分会诚实标注，不补写。'))
    body.append(box)
    body.append(h('div', { class: 'lr-modalActions' }, btn('打开打印版窗口', () => openPrintDocument(), 'lr-primary', { 'data-testid': 'export-print' }), btn('关闭', () => { void requestCloseModal() }, 'lr-ghost')))
  }
  function openPrintDocument() {
    const st = ui.latest, data = exportData(st), opts = exportOptions()
    if (!getReview() || !activeReviewId()) { showToast('当前没有正式复习版，不能导出。'); return }
    let win = null
    try { win = window.open('', '_blank', 'noopener=no,popup=yes,width=920,height=1000') } catch { win = null }
    if (!win) { showToast('浏览器拦截了独立窗口。请允许此页弹出窗口后再点“打开打印版窗口”；本页数据没有被修改。'); return }
    const d = win.document
    d.open(); d.close(); d.title = data.title + ' · 正式复习版导出'
    const mk = (tag, text, cls) => { const e = d.createElement(tag); if (text != null) e.textContent = String(text); if (cls) e.className = cls; return e }
    const style = mk('style'); style.textContent = 'body{font-family:"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;color:#1d2c2e;background:#fff;line-height:1.68;max-width:880px;margin:0 auto;padding:32px 34px}h1{font-size:26px;line-height:1.3;margin:0 0 6px}h2{font-size:18px;border-bottom:2px solid #2b6e62;padding-bottom:4px;margin:28px 0 10px;color:#174b45}h3{font-size:15px;margin:14px 0 4px}.meta{color:#5c6d70;font-size:12.5px;margin:0 0 18px}.lede{font-size:17px;font-weight:600;background:#f0f8f6;border-left:4px solid #2b6e62;padding:12px 16px;margin:12px 0}ol,ul{padding-left:24px;margin:8px 0}li{margin:5px 0}.tag{display:inline-block;border:1px solid #8fb5ae;border-radius:5px;padding:0 6px;margin-right:6px;font-size:12px;color:#1f5a53}.muted{color:#5c6d70}.outline-row{margin:2px 0}.q{margin:8px 0 10px}.answer{border-left:3px solid #b0c9c4;padding:4px 12px;margin:10px 0}.foot{margin-top:26px;color:#5c6d70;font-size:12px;border-top:1px solid #cfddda;padding-top:8px}.no-print{margin:14px 0}.no-print button{font:inherit;padding:6px 14px;margin-right:8px;cursor:pointer}@media print{body{padding:0}.no-print{display:none}.appendix{break-before:page}h2,h3,.lede{break-after:avoid}.answer,li{break-inside:avoid}}'
    d.head.appendChild(style)
    const bar = mk('div', null, 'no-print')
    const pb = mk('button', '打印 / 另存为 PDF'); pb.addEventListener('click', () => { try { win.print() } catch { /* ignore */ } })
    const cb = mk('button', '关闭'); cb.addEventListener('click', () => { try { win.close() } catch { /* ignore */ } })
    bar.append(pb, cb); d.body.appendChild(bar)
    d.body.appendChild(mk('h1', data.title + ' · 正式复习版'))
    d.body.appendChild(mk('p', '导出时间：' + data.exportedAt.toLocaleString('zh-CN', { hour12: false }) + ' · 版本：' + shortVersion(data.reviewId) + ' · 课堂助教本机导出', 'meta'))
    const sec = (title) => d.body.appendChild(mk('h2', title))
    sec('简短结论'); d.body.appendChild(mk('p', data.conclusion || '（正式版没有可用的简短结论）', 'lede'))
    sec('必须掌握'); if (data.keyPoints.length) { const ol = mk('ol'); for (const t of data.keyPoints) ol.appendChild(mk('li', t || '（空）')); d.body.appendChild(ol) } else d.body.appendChild(mk('p', '这一课没有列出的必须掌握条目。', 'muted'))
    sec('易混对比'); if (data.comparisons.length) { for (const c of data.comparisons) { d.body.appendChild(mk('h3', String(c.dimension || '比较维度'))); const p = mk('p'); const a = mk('strong', String(c.left || '')); p.append(a, d.createTextNode(' ↔ '), mk('strong', String(c.right || ''))); d.body.appendChild(p); d.body.appendChild(mk('p', String(c.difference || ''))) } } else d.body.appendChild(mk('p', '这一课没有列出易混对比。', 'muted'))
    sec('例子与应用'); if (data.examples.length) { const ul = mk('ul'); for (const ex of data.examples) { const li = mk('li'); li.append(mk('span', ex.kind === 'pitfall' ? '易错' : '例子', 'tag'), d.createTextNode(String(ex.text || ''))); ul.appendChild(li) } d.body.appendChild(ul) } else d.body.appendChild(mk('p', '这一课没有列出例子或易错点。', 'muted'))
    if (data.uncertainties.length) { d.body.appendChild(mk('h3', '原文中不太确定、需要核对的内容')); const ul = mk('ul'); for (const t of data.uncertainties) ul.appendChild(mk('li', t)); d.body.appendChild(ul) }
    if (opts.details && data.details.length) { sec('详解（可选）'); for (const dt of data.details) { d.body.appendChild(mk('h3', String(dt.title || '详解'))); const bodyText = String(dt.bodyMarkdown || '').trim(); d.body.appendChild(mk('p', bodyText || '（这一条没有正文）')) } }
    sec('导图大纲' + (opts.outline ? '' : '（未选择）')); if (opts.outline && data.outline.length) { for (const row of data.outline) { const p = mk('p', '· ' + row.label, 'outline-row'); p.style.marginLeft = (row.depth * 18) + 'px'; p.style.fontWeight = row.depth === 0 ? '600' : '400'; d.body.appendChild(p) } } else d.body.appendChild(mk('p', '未选择导出导图大纲。', 'muted'))
    sec('本机重点 / 待复习' + (opts.marks ? '' : '（未选择）')); if (opts.marks) { d.body.appendChild(mk('h3', '重点节点（' + data.important.length + '）')); if (data.important.length) { const ul = mk('ul'); data.important.forEach(t => ul.appendChild(mk('li', t))); d.body.appendChild(ul) } else d.body.appendChild(mk('p', '暂无重点标记。', 'muted')); d.body.appendChild(mk('h3', '待复习 / 还没掌握（' + data.unfamiliar.length + '）')); if (data.unfamiliar.length) { const ul = mk('ul'); data.unfamiliar.forEach(t => ul.appendChild(mk('li', t))); d.body.appendChild(ul) } else d.body.appendChild(mk('p', '暂无待复习标记。', 'muted')); d.body.appendChild(mk('h3', '自测已掌握（' + data.mastered.length + ' 题）')); if (data.mastered.length) { const ul = mk('ul'); data.mastered.forEach(t => ul.appendChild(mk('li', t))); d.body.appendChild(ul) } else d.body.appendChild(mk('p', '暂无已掌握的自测题。', 'muted')) }
    sec('术语表' + (opts.glossary ? '' : '（未选择）')); if (opts.glossary && data.glossary.length) { const ul = mk('ul'); for (const g of data.glossary) ul.appendChild(mk('li', String(g.term || '') + (g.note ? ' — ' + String(g.note) : ''))); d.body.appendChild(ul) } else d.body.appendChild(mk('p', opts.glossary ? '这一课还没有术语或人工备注。' : '未选择导出术语表。', 'muted'))
    sec('自测题（先回忆，答案集中后附）'); if (data.quiz.length) { data.quiz.forEach((q, i) => { d.body.appendChild(mk('p', (i + 1) + '. ' + String(q.question || ''), 'q')) }) } else d.body.appendChild(mk('p', '这一课没有自测题。', 'muted'))
    const ap = mk('div', null, 'appendix'); ap.appendChild(mk('h2', '附：自测题答案与解析')); if (data.quiz.length) { data.quiz.forEach((q, i) => { const card = mk('div', null, 'answer'); card.appendChild(mk('p', (i + 1) + '. ' + String(q.question || ''), 'q')); card.appendChild(mk('p', '答案：' + String(q.answer || '（未提供）'))); if (q.explanation) card.appendChild(mk('p', '解析：' + String(q.explanation))); ap.appendChild(card) }) } else ap.appendChild(mk('p', '没有自测题答案。', 'muted')); d.body.appendChild(ap)
    d.body.appendChild(mk('p', '本文件由课堂助教在浏览器本机生成。生成过程不联网、不改课堂数据；打印/另存为 PDF 由浏览器完成。自测题答案只出现在本页末尾核对区。', 'foot'))
    try { win.focus() } catch { /* ignore */ }
    showToast('已打开独立打印文档窗口；没有修改任何课堂数据。')
  }

  async function loadReminders() { ui.reminders.loading = true; try { const data = await api('/api/classroom/learn/reminders'); ui.reminders.now = data.now || Date.now(); ui.reminders.due = arr(data.due); ui.reminders.items = arr(data.items); ui.reminders.loaded = true; ui.reminders.error = '' } catch (error) { ui.reminders.error = errText(error) } finally { ui.reminders.loading = false; renderToolbarState(ui.latest); renderReview(ui.latest); if (ui.modal && ui.modal.kind === 'reminders') renderRemindersModal() } }
  async function refreshDueBadge() { try { const data = await api('/api/classroom/learn/reminders'); ui.reminders.now = data.now || Date.now(); ui.reminders.due = arr(data.due); ui.reminders.items = arr(data.items); ui.reminders.loaded = true; renderToolbarState(ui.latest); if (ui.modal && ui.modal.kind === 'reminders') { renderRemindersModal(); } } catch { /* 静默；不打断阅读 */ } }
  async function loadLibraryCache(force = false) { if (!force && Date.now() - ui.libraryAt < 5000) return; ui.libraryAt = Date.now(); try { const data = await api('/api/classroom/workspace/library'); ui.libraryCache = arr(data.items); if (ui.modal && ui.modal.kind === 'reminders') renderRemindersModal(); if (ui.detailNodeId) renderNodeDetail() } catch { /* 标题缺失时回退为 ID */ } }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true })
  else init()
})()
