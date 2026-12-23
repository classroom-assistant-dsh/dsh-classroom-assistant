(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const NS = 'http://www.w3.org/2000/svg'
  const viewToken = new URLSearchParams(location.search).get('viewToken') || ''
  const authQuery = '?viewToken=' + encodeURIComponent(viewToken)
  const PALETTE = [
    { main: '#0f9b8c', dark: '#0f5e57', soft: '#e6f6f2', border: '#9cd9ce' },
    { main: '#3b82f6', dark: '#1d4ed8', soft: '#eaf2ff', border: '#a9c8ff' },
    { main: '#f97316', dark: '#9a3412', soft: '#fff0e5', border: '#f6b991' },
    { main: '#8b5cf6', dark: '#6d28d9', soft: '#f2ebff', border: '#c9b4fa' },
    { main: '#ec4899', dark: '#9d174d', soft: '#ffebf5', border: '#f5afd1' },
    { main: '#0ea5e9', dark: '#075985', soft: '#e9f7ff', border: '#a7d7f4' },
  ]
  const WIDTHS = [226, 190, 176, 162], ROW_H = 86, GAP = 66, PAD_X = 56, PAD_Y = 44
  const canvas = $('mapCanvas'), world = $('mapWorld'), wires = $('mapWires'), layer = $('mapNodes')
  const notesBody = $('notesBody'), mapEmpty = $('mapEmpty'), sourceDrawer = $('sourceDrawer')
  const qaInput = $('qaInput'), qaForm = $('qaForm'), qaSubmit = $('qaSubmit')
  let latest = null, lastRev = null, library = [], currentId = '', librarySig = '', libraryAt = 0
  let activeTab = 'notes', noticeTimer = null, polling = false, switching = false
  let selectedNodeId = null, selectedBlockId = null, selectedSegId = null, selectionOrigin = 'map'
  let scrollToSelection = false, sourceOpen = false
  let summaryBlocks = [], summaryMeeting = ''
  let qaSeenMeeting = '', qaSeenSig = ''
  let layoutBox = null, placed = new Map(), effectiveZoom = 1, manualZoom = null
  let cameraX = 14, cameraY = 14, dragging = null, knownIds = new Set(), knownLabels = new Map()
  let marking = false, asking = false, updating = false, starting = false, stopping = false
  let capture = null, accumulator = { blocks: [], total: 0 }, uploadQueue = Promise.resolve(), uploadSeq = 0

  function errorText(e) { return e && e.message ? e.message : String(e || '未知错误') }
  function clock(sec) { const s = Math.max(0, Math.floor(Number(sec) || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') }
  function fmtTime(ts) { if (!ts) return ''; const d = new Date(ts); return isNaN(d) ? '' : d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }) }
  function fmtFullDate(ts) { if (!ts) return ''; const d = new Date(ts); return isNaN(d) ? '' : d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }) }
  function fmtDateTime(ts) { if (!ts) return ''; const d = new Date(ts); return isNaN(d) ? '' : d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) }
  function showNotice(text) {
    const el = $('workspaceNotice')
    el.textContent = text || ''
    el.hidden = !text
    clearTimeout(noticeTimer)
    if (text) noticeTimer = setTimeout(() => { el.hidden = true; el.textContent = '' }, 9000)
  }
  function setSaved(text) { $('savedText').textContent = text || '本机自动保存' }

  async function api(path, options = {}) {
    const url = path + (path.includes('?') ? '&' : '?') + 'viewToken=' + encodeURIComponent(viewToken)
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options })
    let data = null
    try { data = await response.json() } catch { /* non-json */ }
    if (!response.ok || !data || data.ok === false) throw new Error((data && data.error) || '本机课堂服务返回 HTTP ' + response.status)
    return data
  }
  async function post(path, body) {
    return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  }

  // ── 课堂库 ─────────────────────────────────────────────────────────────
  function dayLabel(ts) {
    const d = new Date(ts || 0), now = new Date()
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
    const delta = Math.round((day(now) - day(d)) / 86400000)
    if (delta === 0) return '今天'
    if (delta === 1) return '昨天'
    if (delta > 1 && delta < 7) return delta + ' 天前'
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月'
  }
  function renderLibrary() {
    const list = $('libraryList'), query = $('searchInput').value.trim().toLowerCase()
    const items = library.filter(item => !query || [item.title, item.originalTitle, fmtDateTime(item.createdAt)].some(x => String(x || '').toLowerCase().includes(query)))
    const sig = JSON.stringify([items.map(x => [x.id, x.title, x.nodes, x.summaryChars, x.marked, x.createdAt, x.durationSec]), currentId, query])
    if (sig === librarySig) return
    librarySig = sig
    list.replaceChildren()
    $('libraryCount').textContent = items.length + ' 节'
    if (!items.length) {
      const empty = document.createElement('div'); empty.className = 'libraryEmpty'
      empty.textContent = query ? '没有匹配的课堂。试试课程名或日期。' : '还没有课堂记录。点上方“开始听课”，第一堂会保存在这里。'
      list.appendChild(empty); return
    }
    let lastGroup = ''
    items.forEach(item => {
      const group = dayLabel(item.createdAt)
      if (group !== lastGroup) {
        const head = document.createElement('div'); head.className = 'dayLabel'; head.textContent = group
        const em = document.createElement('em'); em.textContent = item.createdAt ? new Date(item.createdAt).toLocaleDateString('zh-CN', { weekday: 'short' }) : ''; head.appendChild(em); list.appendChild(head); lastGroup = group
      }
      const button = document.createElement('button'); button.type = 'button'; button.className = 'sessionItem' + (item.id === currentId ? ' active' : '')
      button.dataset.id = item.id; button.title = item.originalTitle || item.title; button.setAttribute('aria-current', item.id === currentId ? 'true' : 'false')
      const top = document.createElement('div'); top.className = 'rowTop'
      const title = document.createElement('span'); title.className = 'sessionTitle'; title.textContent = item.title
      const time = document.createElement('span'); time.className = 'sessionTime'; time.textContent = fmtTime(item.createdAt)
      top.append(title, time)
      const meta = document.createElement('div'); meta.className = 'sessionMeta'
      const info = document.createElement('span'); info.textContent = clock(item.durationSec) + ' · ' + item.transcriptCount + ' 段'
      meta.appendChild(info)
      if (item.summaryChars) { const tag = document.createElement('span'); tag.className = 'miniTag summary'; tag.textContent = '✓ 总结'; meta.appendChild(tag) }
      if (item.nodes) { const tag = document.createElement('span'); tag.className = 'miniTag map'; tag.textContent = '⌘ 导图 ' + item.nodes; meta.appendChild(tag) }
      if (item.marked) { const tag = document.createElement('span'); tag.className = 'miniTag marked'; tag.textContent = '★ ' + item.marked; meta.appendChild(tag) }
      button.append(top, meta); list.appendChild(button)
    })
  }
  async function loadLibrary(force = false) {
    if (!force && Date.now() - libraryAt < 2200) return
    libraryAt = Date.now()
    const data = await api('/api/classroom/workspace/library')
    library = data.items || []; currentId = data.current || currentId || ''
    renderLibrary()
  }
  async function selectMeeting(id) {
    if (!id || id === currentId || switching) return
    if (starting || stopping) { showNotice('正在听课或保存，结束当前课堂后再切换。'); return }
    switching = true
    try {
      const data = await post('/api/classroom/workspace/select', { meetingId: id })
      if (data.state) { latest = data.state; lastRev = data.rev; currentId = id; clearSelection(); render(latest) }
      await loadLibrary(true); setSaved('本机自动保存')
    } catch (e) { showNotice(errorText(e)); await loadLibrary(true) }
    finally { switching = false }
  }

  // ── 顶部、标签与状态 ─────────────────────────────────────────────────────
  function transcriptCount(st) {
    const m = st?.meetily || {}
    return Array.isArray(m.transcript) ? m.transcript.length : Number(m.transcriptCount || st?.mindmap?.transcriptCount) || 0
  }
  function recognizedSeconds(st) {
    const seconds = Number(st?.cloud?.audioSeconds) || 0
    if (seconds > 0) return seconds
    const list = st?.meetily?.transcript || []
    return Math.max(0, ...list.map(seg => Number(seg?.end) || 0))
  }
  function switchTab(tab) {
    if (!['notes', 'review', 'qa'].includes(tab)) tab = 'notes'
    activeTab = tab
    for (const [name, id] of [['notes', 'notesTab'], ['review', 'reviewTab'], ['qa', 'qaTab']]) {
      const b = $(id); if (!b) continue
      b.classList.toggle('active', name === tab); b.setAttribute('aria-selected', name === tab ? 'true' : 'false')
    }
    notesBody.hidden = tab !== 'notes'; $('qaPane').hidden = tab !== 'qa'; $('scrollHint').hidden = tab !== 'notes' || nearNotesBottom()
    if ($('learningReviewPane')) $('learningReviewPane').hidden = tab !== 'review'
    if ($('notesMeta')) $('notesMeta').hidden = tab !== 'notes'
    if (tab === 'qa') requestAnimationFrame(() => { const list = $('qaList'); list.scrollTop = list.scrollHeight })
    if (tab === 'qa' && latest && !latest.qaBusy && transcriptCount(latest) > 0) setTimeout(() => qaInput.focus(), 0)
    window.dispatchEvent(new CustomEvent('classroom:tabchange', { detail: { tab } }))
  }
  function nearNotesBottom() { return notesBody.scrollHeight - notesBody.scrollTop - notesBody.clientHeight < 24 }
  function meetingTitle(st) {
    const mapTitle = String(st.mindmap?.title || '').trim()
    if (mapTitle) return mapTitle
    if (st.cloud?.recording) return '正在听课…'
    if (transcriptCount(st) > 0) return '课堂笔记'
    return '准备开始一堂课'
  }
  function render(st) {
    const map = st.mindmap || {}, cloud = st.cloud || {}, meeting = st.meetily || {}, summary = st.summary || {}
    const recording = Boolean(cloud.recording), finalizing = Boolean(cloud.finalizing), summaryBusy = summary.status === 'thinking'
    const count = transcriptCount(st)
    $('sessionTitle').textContent = meetingTitle(st)
    $('crumbTitle').textContent = meetingTitle(st)
    $('sessionDate').textContent = fmtFullDate(meeting.createdAt || st.now)
    $('subtitle').textContent = (summary.updatedAt ? '笔记更新于 ' + fmtTime(summary.updatedAt) : summaryBusy ? '云端正在整理笔记…' : '滚动总结会随老师讲解更新')
      + ' · 已识别 ' + clock(recognizedSeconds(st)) + ' · ' + count + ' 段 / ' + (meeting.chars || 0) + ' 字'
    let status = '等待开始', kind = ''
    if (recording) { status = map.status === 'thinking' ? '正在听课 · 本机整理导图' : '正在听课'; kind = 'recording' }
    else if (finalizing) { status = '正在保存最后一段…'; kind = 'working' }
    else if (summaryBusy) { status = '云端正在整理笔记…'; kind = 'working' }
    else if (map.status === 'thinking') { status = '正在增量收尾导图…'; kind = 'working' }
    else if (count > 0 && summary.status === 'error') { status = '笔记更新失败 · 保留上一版'; kind = 'error' }
    else if (count > 0) { status = summary.text ? '笔记与导图已整理' : '已有转写 · 等待总结'; kind = 'done' }
    const pill = $('statusPill'); pill.className = 'donePill ' + kind; $('statusText').textContent = status
    $('statusIcon').textContent = kind === 'recording' ? '●' : kind === 'error' ? '!' : kind === 'working' ? '…' : '✓'
    $('sideStatusText').textContent = status
    $('sideStatusIcon').style.background = kind === 'recording' || kind === 'error' ? '#e57469' : kind === 'working' ? '#e4b052' : '#41b89f'

    const startBtn = $('startBtn')
    startBtn.disabled = starting || stopping || finalizing || summaryBusy && false
    startBtn.classList.toggle('recording', recording)
    startBtn.setAttribute('aria-label', recording ? '结束并保存当前课堂' : '开始听课')
    $('startLabel').textContent = starting ? '正在打开麦克风…' : stopping ? '正在保存…' : finalizing ? '正在保存最后一段…' : recording ? '结束并保存' : '开始听课'
    $('startSub').textContent = recording ? '正使用本机麦克风 · 再点一次结束本堂' : count ? '继续新的一堂课（旧课堂已保存在左侧）' : '课堂实时助教 · 转写、总结、思维导图一起工作'

    $('updateBtn').disabled = updating || summaryBusy || count === 0
    $('updateBtn').textContent = updating ? '正在提交…' : summaryBusy ? '云端整理中…' : '↻ 立即更新笔记'
    $('askBtn').disabled = count === 0
    $('summaryState').textContent = summaryBusy ? '整理中…' : summary.error ? '上次更新失败' : summary.updatedAt ? '更新 ' + fmtTime(summary.updatedAt) : '尚未生成'
    $('summaryChars').textContent = String(summary.text || '').length + ' 字'
    const mapBtn = $('drawBtn'); mapBtn.disabled = map.status === 'thinking' || count === 0
    mapBtn.textContent = map.status === 'thinking' ? '云端绘制中…' : '立即绘制'
    mapBtn.title = '用户主动点击才执行：立即用云端模型重新梳理整堂内容，不受5分钟间隔限制'
    $('nodeCount').textContent = Math.max(0, displayMapNodes(st).length - 1) + ' 个知识点'
    const autoName = String(map.autoModel || 'qwen3.5:2b').replace(/^ollama\//, '')
    const every = Math.max(1, Math.round((st.mindmapIntervalSec || 300) / 60))
    $('engineLabel').textContent = '自动：本机 ' + autoName + ' / ' + every + ' 分钟'
    $('engineLabel').title = '自动与结束收尾：本机 Ollama ' + autoName + '，只整理新增转写，每约 ' + every + ' 分钟按需运行。手动“立即绘制”：DeepSeek 云端按整堂内容重绘。'
    $('sidebarEngine').textContent = 'ASR、总结、问答：云端 · 自动导图：本机'

    const notices = []
    if (map.status === 'error' && map.error) notices.push('导图更新失败：' + map.error + '  保留上一版，可在上方点“立即绘制”重试。')
    if (summary.status === 'error' && summary.error) notices.push('笔记更新失败：' + summary.error + '  保留上一版，可点“立即更新笔记”重试。')
    if (cloud.lastError) notices.push('上一段语音识别失败：' + cloud.lastError + '  不影响继续听课。')
    renderSummary(st)
    renderMap(st)
    renderQA(st)
    if (notices.length) $('dataNotice').textContent = notices.join(' ')
    else $('dataNotice').textContent = ''
    $('dataNotice').hidden = !notices.length
    setSaved(recording || finalizing ? '录音中 · 自动保存' : '本机自动保存')
    window.dispatchEvent(new CustomEvent('classroom:state', { detail: { state: st } }))
  }

  // ── 完整总结（安全 Markdown 渲染，不使用 innerHTML）──────────────────────
  function appendInline(container, text) {
    const input = String(text || ''), re = /\*\*([^*]+)\*\*|`([^`]+)`/g
    let last = 0, m
    while ((m = re.exec(input))) {
      if (m.index > last) container.appendChild(document.createTextNode(input.slice(last, m.index)))
      if (m[1] !== undefined) { const b = document.createElement('strong'); b.textContent = m[1]; container.appendChild(b) }
      else { const c = document.createElement('code'); c.textContent = m[2]; container.appendChild(c) }
      last = m.index + m[0].length
    }
    if (last < input.length) container.appendChild(document.createTextNode(input.slice(last)))
  }
  function plainLabel(md) { return String(md || '').replace(/[*_`#]/g, '').replace(/^[-•\s]+/, '').trim() }
  function renderSummary(st) {
    const summary = st.summary || {}, text = summary.text || '', busy = summary.status === 'thinking'
    const prior = notesBody.scrollTop, meetingId = st.meetily?.meetingId || 'unknown'
    if (!text) {
      notesBody.replaceChildren(); summaryBlocks = []
      const box = document.createElement('div'); box.className = 'notesEmpty'
      const icon = document.createElement('div'); icon.className = 'notesEmptyIcon'; icon.textContent = busy ? '✦' : '✎'
      const h = document.createElement('h3'); h.textContent = busy ? '正在生成第一版课堂笔记…' : '还没有课堂笔记'
      const p = document.createElement('p'); p.textContent = busy ? '云端正在根据目前的转写梳理这节课的主线、概念和例子。结果会自动出现在这里。' : st.cloud?.recording ? '正在听课。第一段转写到达后，约 2 分钟会自动生成滚动总结；也可以点上方“立即更新笔记”。' : '点左侧“开始听课”，这里会把这节课的完整总结整理出来。每约 2 分钟更新，结束听课时再补齐最后一段。'
      if (busy) { const bar = document.createElement('div'); bar.className = 'thinkingBar'; box.append(icon, h, p, bar) } else box.append(icon, h, p)
      notesBody.appendChild(box); $('scrollHint').hidden = true; return
    }
    const lines = text.replace(/\r\n/g, '\n').split('\n')
    let n = 0, current = null
    const nodes = []
    function addBlock(kind, title, content, raw) {
      const id = 'md-' + n++; const el = document.createElement(kind === 'concept' ? 'div' : 'div')
      el.dataset.blockId = id
      if (kind === 'concept') {
        el.className = 'concept mdBlock'; el.tabIndex = 0; el.setAttribute('role', 'button')
        const head = document.createElement('div'); head.className = 'conceptHead'
        const mark = document.createElement('span'); mark.className = 'linkTag mdLinkTag'; mark.textContent = '⌘ 定位导图'; head.append(title, mark)
        const body = document.createElement('p'); body.className = 'conceptText'; appendInline(body, content)
        el.append(head, body); current = { id, title: plainLabel(title), text: plainLabel(content), el }; summaryBlocks.push(current); nodes.push(el)
      } else if (kind === 'heading') {
        el.className = 'mdHeading'; el.textContent = title; current = null; nodes.push(el)
      } else {
        el.className = 'summaryParagraph mdBlock'; el.tabIndex = 0; el.setAttribute('role', 'button')
        appendInline(el, raw)
        current = { id, title: '', text: plainLabel(raw), el }; summaryBlocks.push(current); nodes.push(el)
      }
    }
    for (const raw of lines) {
      const line = raw.trim(); if (!line) continue
      if (/^[-*_]{3,}$/.test(line)) { const hr = document.createElement('div'); hr.className = 'mdRule'; nodes.push(hr); continue }
      const heading = line.match(/^#{1,6}\s+(.+)$/)
      if (heading) { addBlock('heading', plainLabel(heading[1])); continue }
      const bullet = line.match(/^[-*•]\s+(.+)$/)
      if (bullet) {
        const content = bullet[1], lead = content.match(/^\*\*([^*]+)\*\*\s*[:：]?\s*(.*)$/)
        if (lead) addBlock('concept', lead[1].replace(/[：:]\s*$/, ''), lead[2], content)
        else addBlock('concept', '', content, content)
        continue
      }
      const numbered = line.match(/^\d+[.)、]\s+(.+)$/)
      if (numbered) { addBlock('concept', '', numbered[1], numbered[1]); continue }
      addBlock('paragraph', '', '', line)
    }
    notesBody.replaceChildren(...nodes)
    if (summaryMeeting === meetingId) notesBody.scrollTop = prior; else { notesBody.scrollTop = 0; summaryMeeting = meetingId }
    $('scrollHint').hidden = nearNotesBottom()
    if (selectionOrigin !== 'map' && selectedBlockId && !summaryBlocks.some(b => b.id === selectedBlockId)) selectedBlockId = null
    if (selectedNodeId && selectionOrigin === 'map') { const block = bestSummaryBlock(getNode(selectedNodeId)?.label || ''); selectedBlockId = block ? block.id : null }
    applySelectionStyles()
  }
  notesBody.addEventListener('scroll', () => { $('scrollHint').hidden = nearNotesBottom() || activeTab !== 'notes' })
  notesBody.addEventListener('click', event => {
    const block = event.target.closest('[data-block-id]'); if (!block) return
    selectBlock(block.dataset.blockId)
  })
  notesBody.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const block = event.target.closest('[data-block-id]'); if (!block) return
    event.preventDefault(); selectBlock(block.dataset.blockId)
  })

  // ── 双向定位：节点 ↔ 总结 ↔ 转写原文 ─────────────────────────────────────
  function norm(s) { return String(s || '').toLowerCase().replace(/[\s\u3000，。；：、！？!?,.;:()（）\[\]【】“”"'`*_#—\-·/\\]/g, '') }
  function lcsLen(a, b) {
    if (!a || !b) return 0
    let prev = new Uint16Array(b.length + 1), cur = new Uint16Array(b.length + 1), best = 0
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        if (a.charCodeAt(i - 1) === b.charCodeAt(j - 1)) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) best = cur[j] } else cur[j] = 0
      }
      const t = prev; prev = cur; cur = t
    }
    return best
  }
  function matchScore(key, target) {
    const a = norm(key), b = norm(target); if (a.length < 2 || b.length < 2) return 0
    if (b.includes(a)) return 1 + Math.min(.25, a.length / 500)
    if (a.includes(b) && b.length >= 2) return .8 + Math.min(.15, b.length / 500)
    if (a.length < 3 || b.length < 3) return 0
    const bigrams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const x = s.slice(i, i + 2); m.set(x, (m.get(x) || 0) + 1) } return m }
    const ma = bigrams(a), mb = bigrams(b); let overlap = 0
    for (const [x, c] of ma) overlap += Math.min(c, mb.get(x) || 0)
    const dice = 2 * overlap / Math.max(1, a.length - 1 + Math.max(0, b.length - 1))
    const sub = lcsLen(a.slice(0, 90), b.slice(0, 900))
    return Math.max(sub / a.length * .82, dice * .9)
  }
  // 正式版存在时，学习层的 learning.mapNodes 才是规范图；旧 raw 图只在没有正式骨架时兼容回退。
  // 不能把两张图混在一起绘制或定位：搜索、面包屑、折叠、标记和节点详情都读取同一份来源。
  function displayMapNodes(st) {
    const formal = st && st.learning && Array.isArray(st.learning.mapNodes)
      ? st.learning.mapNodes.filter(n => n && n.id && n.label) : []
    if (formal.length) return formal
    return st && st.mindmap && Array.isArray(st.mindmap.nodes) ? st.mindmap.nodes : []
  }
  function getNode(id) { return displayMapNodes(latest).find(n => n.id === id) || null }
  function bestSummaryBlock(label) {
    let best = null, score = 0
    for (const b of summaryBlocks) {
      const s = Math.max(matchScore(label, b.title), matchScore(label, b.text), b.title && norm(b.title) === norm(label) ? 2 : 0)
      if (s > score) { score = s; best = b }
    }
    return score >= .28 ? best : null
  }
  function bestNodeForBlock(block) {
    let best = null, score = 0
    for (const node of displayMapNodes(latest)) {
      if (!node || node.id === 'root') continue
      const s = Math.max(matchScore(node.label, block.title), matchScore(node.label, block.text))
      if (s > score) { score = s; best = node }
    }
    return score >= .28 ? best : null
  }
  function bestTranscriptSegment(label) {
    let best = null, score = 0
    for (const seg of latest?.meetily?.transcript || []) {
      const s = Math.max(matchScore(label, seg.text), norm(seg.text).includes(norm(label)) && norm(label).length >= 2 ? 1.1 : 0)
      if (s > score) { score = s; best = seg }
    }
    return score >= .28 ? best : null
  }
  function clearSelection() {
    selectedNodeId = null; selectedBlockId = null; selectedSegId = null; sourceOpen = false
    window.dispatchEvent(new CustomEvent('classroom:selection', { detail: { nodeId: null, source: null } }))
  }
  function selectBlock(blockId) {
    const block = summaryBlocks.find(b => b.id === blockId); if (!block) return
    const node = bestNodeForBlock(block)
    selectedBlockId = block.id; selectionOrigin = 'notes'
    selectedNodeId = node ? node.id : null; selectedSegId = node ? bestTranscriptSegment(node.label)?.id || null : null
    applySelectionStyles()
    if (node) ensureNodeVisible(node.id)
    updateLinkBar()
    window.dispatchEvent(new CustomEvent('classroom:selection', { detail: { nodeId: selectedNodeId, source: 'notes' } }))
  }
  function selectMapNode(id) {
    const node = getNode(id); if (!node || id === 'root') return
    const block = bestSummaryBlock(node.label)
    selectedNodeId = id; selectionOrigin = 'map'; selectedBlockId = block ? block.id : null
    selectedSegId = bestTranscriptSegment(node.label)?.id || null
    scrollToSelection = true
    applySelectionStyles(); updateLinkBar()
    if (sourceOpen) renderSourceDrawer()
    window.dispatchEvent(new CustomEvent('classroom:selection', { detail: { nodeId: selectedNodeId, source: 'map' } }))
  }
  function applySelectionStyles() {
    for (const block of summaryBlocks) block.el.classList.toggle('selected', block.id === selectedBlockId)
    for (const el of layer.querySelectorAll('.node')) el.classList.toggle('mg-selected', el.dataset.nodeId === selectedNodeId)
    if (selectedBlockId && scrollToSelection) {
      const b = summaryBlocks.find(x => x.id === selectedBlockId); scrollToSelection = false
      if (b && activeTab === 'notes') {
        const top = b.el.offsetTop - notesBody.offsetTop - 16
        notesBody.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
      }
    }
  }
  function updateLinkBar() {
    const main = $('linkMain'), origin = $('linkOrigin'), node = getNode(selectedNodeId)
    if (!node) { main.textContent = '点选导图节点，或点击左侧总结条目，两边会同步定位'; origin.replaceChildren(); origin.hidden = true; return }
    main.replaceChildren(); const lab = document.createElement('b'); lab.textContent = node.label; main.append(document.createTextNode('已定位：'), lab)
    origin.replaceChildren(); const seg = (latest?.meetily?.transcript || []).find(x => x.id === selectedSegId)
    if (seg) {
      const time = document.createElement('button'); time.type = 'button'; time.className = 'timeChip'; time.textContent = clock(seg.start); time.title = '查看对应的随堂转写原文'; time.addEventListener('click', openSource)
      origin.append('原文', time); const open = document.createElement('button'); open.type = 'button'; open.className = 'openOrigin'; open.textContent = '查看原文 ↗'; open.addEventListener('click', openSource); origin.append(open); origin.hidden = false
    } else { const span = document.createElement('span'); span.textContent = '暂无直接匹配的原文'; origin.append(span); origin.hidden = false }
  }
  function openSource() { if (!selectedSegId) return; sourceOpen = true; renderSourceDrawer(); sourceDrawer.hidden = false }
  function closeSource() { sourceOpen = false; sourceDrawer.hidden = true }
  function renderSourceDrawer() {
    sourceDrawer.replaceChildren()
    const head = document.createElement('div'); head.className = 'drawerHead'
    const title = document.createElement('strong'); title.textContent = '随堂原文 · 定位“' + (getNode(selectedNodeId)?.label || '') + '”'
    const close = document.createElement('button'); close.type = 'button'; close.className = 'drawerClose'; close.setAttribute('aria-label', '关闭原文'); close.textContent = '✕'; close.addEventListener('click', closeSource)
    head.append(title, close)
    const note = document.createElement('div'); note.className = 'drawerNote'; note.textContent = '以下为本堂实时识别的原始转写，可能含同音字或断句错误；以老师原话和教材为准。'
    const list = document.createElement('div'); list.className = 'segList'
    let hit = null
    for (const seg of latest?.meetily?.transcript || []) {
      const row = document.createElement('div'); row.className = 'segRow' + (seg.id === selectedSegId ? ' selected' : '')
      const t = document.createElement('span'); t.className = 'segTime'; t.textContent = clock(seg.start)
      const p = document.createElement('p'); p.textContent = seg.text || ''
      row.append(t, p); list.append(row)
      if (seg.id === selectedSegId) hit = row
    }
    sourceDrawer.append(head, note, list)
    if (hit) requestAnimationFrame(() => hit.scrollIntoView({ block: 'center' }))
  }

  // ── 实时导图（本机增量；手动立即绘制由后端送云端）──────────────────────────
  function computeDepths(nodes) {
    const byId = new Map(nodes.map(n => [n.id, n])), children = new Map()
    for (const n of nodes) { if (!n.id || n.id === 'root' || !n.parent || !byId.has(n.parent)) continue; if (!children.has(n.parent)) children.set(n.parent, []); children.get(n.parent).push(n) }
    const depth = new Map([['root', 0]]), colorIndex = new Map([['root', -1]])
    ;(children.get('root') || []).forEach((n, i) => colorIndex.set(n.id, i % PALETTE.length))
    const queue = ['root']
    while (queue.length) { const id = queue.shift(); for (const child of children.get(id) || []) { if (depth.has(child.id)) continue; depth.set(child.id, Math.min(3, (depth.get(id) || 0) + 1)); if (id !== 'root') colorIndex.set(child.id, colorIndex.get(id)); queue.push(child.id) } }
    return { byId, children, depth, colorIndex }
  }
  function applyZoom() {
    if (!layoutBox) return
    const vw = canvas.clientWidth, vh = canvas.clientHeight
    if (vw <= 0 || vh <= 0) return
    if (manualZoom == null) effectiveZoom = Math.max(.15, Math.min(1.04, (vw - 30) / layoutBox.width, (vh - 58) / layoutBox.height))
    else effectiveZoom = manualZoom
    world.style.width = layoutBox.width + 'px'; world.style.height = layoutBox.height + 'px'
    if (manualZoom == null) { cameraX = Math.max(12, (vw - layoutBox.width * effectiveZoom) / 2); cameraY = Math.max(30, (vh - layoutBox.height * effectiveZoom) / 2) }
    world.style.transform = 'translate(' + cameraX + 'px,' + cameraY + 'px) scale(' + effectiveZoom + ')'
  }
  function zoomAt(nextZoom, vx, vy) {
    if (!layoutBox) return
    if (canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return
    const next = Math.max(.16, Math.min(2.6, nextZoom)), wx = (vx - cameraX) / effectiveZoom, wy = (vy - cameraY) / effectiveZoom
    manualZoom = next; effectiveZoom = next; cameraX = vx - wx * next; cameraY = vy - wy * next; applyZoom()
  }
  function ensureNodeVisible(id) {
    const p = placed.get(id); if (!p || !layoutBox) return
    const vw = canvas.clientWidth, vh = canvas.clientHeight, sx = cameraX + p.x * effectiveZoom, sy = cameraY + p.y * effectiveZoom
    if (vw <= 0 || vh <= 0) return
    let changed = false
    if (sx < 40) { cameraX += 70 - sx; changed = true } else if (sx > vw - 40) { cameraX -= sx - (vw - 70); changed = true }
    if (sy < 60) { cameraY += 100 - sy; changed = true } else if (sy > vh - 45) { cameraY -= sy - (vh - 100); changed = true }
    if (changed) applyZoom()
  }
  // 供学习层使用：把命中节点移到画布中央；手动设定当前缩放后仍可继续拖动/滚轮缩放。
  function centerMapNode(id) {
    const p = placed.get(id); if (!p || !layoutBox) return false
    if (id !== 'root') selectMapNode(id)
    const vw = canvas.clientWidth, vh = canvas.clientHeight
    if (vw <= 0 || vh <= 0) return false
    manualZoom = effectiveZoom
    cameraX = vw / 2 - (p.x + p.w / 2) * effectiveZoom
    cameraY = vh / 2 - (p.y + 36) * effectiveZoom
    applyZoom()
    return true
  }
  function redrawMapLocal() { if (latest) renderMap(latest) }
  function updateMapEmpty(st) {
    const map = st.mindmap || {}, cloud = st.cloud || {}, count = transcriptCount(st)
    const shownNodes = displayMapNodes(st), has = shownNodes.length > 1, formal = shownNodes !== (map.nodes || [])
    mapEmpty.hidden = has
    if (!has) {
      $('mapEmptyTitle').textContent = map.status === 'thinking' ? '正在生成第一版导图…' : cloud.recording ? '正在听，等第一版导图…' : count > 0 ? '这堂课还没有导图' : '开始听课后，导图会在这里生长'
      $('mapEmptyText').textContent = map.status === 'thinking' ? '自动模式使用本机 Qwen3.5 2B，只读当前新增转写。第一版出现后，后续只做增量操作，保留已有节点与学习标记。' : cloud.recording ? '第一段转写到达后会安排本机模型生成，之后每约 5 分钟仅在出现新内容时更新；原始音频不会发给导图模型。' : count > 0 ? '点右上角“立即绘制”，由云端模型立即按当前转写重画整张图；自动增量仍由本机小模型完成。' : '点左侧“开始听课”。语音识别和总结在云端，导图的自动增量在本机完成。'
    }
    let status = map.status === 'thinking' ? (map.trigger === 'manual' ? '云端正在按整堂内容绘制…' : '本机 Qwen3.5 2B 正在增量整理…') : map.status === 'error' ? '上一版已保留 · 可点立即绘制重试' : '导图自动增量：本机 Qwen3.5 2B'
    if (has && map.status !== 'thinking' && map.status !== 'error') {
      const oldCloud = String(map.model || '').startsWith('deepseek-account')
      status = formal ? '正式复习导图 · ' + Math.max(0, shownNodes.length - 1) + ' 个知识点（与当前复习版同步）' : oldCloud ? '旧版云端导图 · 新增量改用本机' : '已同步 ' + fmtTime(map.updatedAt) + ' · ' + Math.max(0, (map.nodes || []).length - 1) + ' 个知识点'
    } else if (!has && map.status !== 'thinking' && map.status !== 'error') status = count > 0 ? '等待第一次绘制 · 自动更新每 5 分钟处理新增' : '导图自动增量：本机 Qwen3.5 2B'
    $('mapStatusText').textContent = status
  }
  function renderMap(st) {
    const map = st.mindmap || {}, marks = map.marks || {}, inputNodes = displayMapNodes(st)
    updateMapEmpty(st)
    const hadSelection = selectedNodeId
    const fullNodes = inputNodes.filter(n => n && n.id && n.label)
    if (!fullNodes.some(n => n.id === 'root')) { clearMap(); return }
    const nodes = typeof window.ClassroomMapTools?.filterNodes === 'function'
      ? window.ClassroomMapTools.filterNodes(fullNodes, st).filter(n => n && n.id && n.label)
      : fullNodes
    if (!nodes.some(n => n.id === 'root')) { clearMap(); return }
    const info = computeDepths(nodes), root = info.byId.get('root'), rootChildren = info.children.get('root') || []
    if (!rootChildren.length) { clearMap(); return }
    const maxDepth = Math.max(1, ...Array.from(info.depth.values())), leafMemo = new Map()
    function leaves(node) { if (leafMemo.has(node.id)) return leafMemo.get(node.id); const ch = info.children.get(node.id) || []; const n = ch.length ? ch.reduce((s, c) => s + leaves(c), 0) : 1; leafMemo.set(node.id, n); return n }
    const right = [], left = []; rootChildren.forEach((n, i) => (i % 2 === 0 ? right : left).push(n))
    const rr = right.reduce((s, n) => s + leaves(n), 0), lr = left.reduce((s, n) => s + leaves(n), 0), rows = Math.max(1, rr, lr)
    let extent = 0; for (let d = 1; d <= maxDepth; d++) extent += GAP + (WIDTHS[d] || 164)
    const rootW = WIDTHS[0], width = 2 * PAD_X + rootW + 2 * extent, height = 2 * PAD_Y + rows * ROW_H, cx = PAD_X + extent + rootW / 2, top = PAD_Y, rootY = top + rows * ROW_H / 2
    layoutBox = { width, height }; layer.replaceChildren(); wires.replaceChildren(); wires.setAttribute('width', width); wires.setAttribute('height', height); wires.setAttribute('viewBox', '0 0 ' + width + ' ' + height); placed = new Map()
    const newIds = new Set(), changedIds = new Set()
    function addElement(node, x, y, depth) {
      const w = WIDTHS[Math.min(depth, 3)], el = document.createElement('div'); el.className = 'node depth' + depth; el.style.width = w + 'px'; el.style.left = x + 'px'; el.style.top = y + 'px'; el.dataset.nodeId = node.id
      if (depth === 0) el.title = '本堂主题'
      const label = document.createElement('span'); label.className = 'node-label'; label.textContent = node.label; el.appendChild(label)
      if (depth > 0) {
        const color = info.colorIndex.get(node.id), pal = PALETTE[color >= 0 && color < PALETTE.length ? color : 0]
        el.style.setProperty('--main', pal.main); el.style.setProperty('--dark', pal.dark); el.style.setProperty('--soft', pal.soft); el.style.setProperty('--border', pal.border)
        const mark = marks[node.id] || {}; el.classList.toggle('is-important', Boolean(mark.important)); el.classList.toggle('is-unfamiliar', Boolean(mark.unfamiliar))
        if (mark.important || mark.unfamiliar) { const badges = document.createElement('span'); badges.className = 'node-badges'; if (mark.important) { const b = document.createElement('span'); b.className = 'node-badge important'; b.textContent = '★ 重点'; badges.appendChild(b) } if (mark.unfamiliar) { const b = document.createElement('span'); b.className = 'node-badge unfamiliar'; b.textContent = '? 待复习'; badges.appendChild(b) } el.appendChild(badges) }
        const actions = document.createElement('span'); actions.className = 'node-actions'
        const addAction = (key, text, name) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'mark-btn ' + key; b.dataset.mark = key; b.dataset.node = node.id; b.setAttribute('aria-pressed', mark[key] ? 'true' : 'false'); b.setAttribute('aria-label', name + '：' + node.label); b.title = mark[key] ? '再点一次取消该标记' : name; b.textContent = text; b.addEventListener('click', event => { event.stopPropagation(); toggleMark(node.id, key, !mark[key]) }); actions.appendChild(b) }
        addAction('important', '★ 重点', '标为重点'); addAction('unfamiliar', '? 待复习', '记为不熟悉、待复习'); el.appendChild(actions)
      }
      if (!knownIds.has(node.id)) { newIds.add(node.id); el.classList.add('is-new') } else if (knownLabels.get(node.id) !== node.label) { changedIds.add(node.id); el.classList.add('is-updated') }
      el.addEventListener('click', event => { if (event.target.closest('.mark-btn') || depth === 0) return; selectMapNode(node.id) })
      layer.appendChild(el); placed.set(node.id, { node, x, y, w, depth, el })
    }
    addElement(root, cx, rootY, 0)
    function placeSubtree(node, side, depth, startRow, baseRow) {
      const span = leaves(node), rowCenter = baseRow + startRow + span / 2; let x, edgeX = side > 0 ? cx + rootW / 2 : cx - rootW / 2
      for (let d = 1; d <= depth; d++) { edgeX += side * GAP; x = edgeX + side * (WIDTHS[d] || 164) / 2; edgeX += side * (WIDTHS[d] || 164) }
      const y = top + rowCenter * ROW_H; addElement(node, x, y, depth)
      let childStart = startRow; for (const child of info.children.get(node.id) || []) { const cs = leaves(child); placeSubtree(child, side, depth + 1, childStart, baseRow); childStart += cs }
    }
    right.forEach((node, i) => { const baseRow = (rows - rr) / 2; let startRow = 0; for (let k = 0; k < i; k++) startRow += leaves(right[k]); placeSubtree(node, 1, 1, startRow, baseRow) })
    left.forEach((node, i) => { const baseRow = (rows - lr) / 2; let startRow = 0; for (let k = 0; k < i; k++) startRow += leaves(left[k]); placeSubtree(node, -1, 1, startRow, baseRow) })
    for (const item of placed.values()) {
      if (item.depth === 0) continue
      const p = placed.get(item.node.parent); if (!p) continue
      const side = item.x > p.x ? 1 : -1, x1 = p.x + side * p.w / 2, x2 = item.x - side * item.w / 2, bend = Math.max(24, Math.abs(x2 - x1) * .48)
      const path = document.createElementNS(NS, 'path'); path.setAttribute('d', 'M ' + x1 + ' ' + p.y + ' C ' + (x1 + side * bend) + ' ' + p.y + ', ' + (x2 - side * bend) + ' ' + item.y + ', ' + x2 + ' ' + item.y); path.setAttribute('class', 'edge'); const color = info.colorIndex.get(item.node.id), pal = PALETTE[color >= 0 && color < PALETTE.length ? color : 0]; path.setAttribute('stroke', pal.main); path.setAttribute('pathLength', '1'); wires.appendChild(path)
    }
    knownIds = new Set(nodes.map(n => n.id)); knownLabels = new Map(nodes.map(n => [n.id, n.label]))
    if (hadSelection && !getNode(hadSelection)) clearSelection()
    selectedBlockId = selectedNodeId && selectionOrigin === 'map' ? bestSummaryBlock(getNode(selectedNodeId)?.label || '')?.id || null : selectedBlockId
    applyZoom(); applySelectionStyles(); updateLinkBar()
    window.dispatchEvent(new CustomEvent('classroom:maprendered', { detail: { state: st } }))
  }
  function clearMap() {
    layer.replaceChildren(); wires.replaceChildren(); placed = new Map(); layoutBox = null; knownIds = new Set(); knownLabels = new Map()
    window.dispatchEvent(new CustomEvent('classroom:maprendered', { detail: { state: latest } }))
  }
  async function toggleMark(id, mark, active) {
    if (marking) return; marking = true
    try { await post('/api/classroom/mindmap/mark', { id, mark, active }); await poll(true) }
    catch (e) { showNotice('学习标记没有保存：' + errorText(e)) }
    finally { marking = false }
  }
  async function drawMapNow() {
    if (!latest || latest.mindmap?.status === 'thinking') return
    try { showNotice(''); await post('/api/classroom/mindmap', {}); lastRev = null; await poll(true) }
    catch (e) { showNotice('立即绘制失败：' + errorText(e)) }
  }
  $('drawBtn').addEventListener('click', drawMapNow)
  $('zoomIn').addEventListener('click', () => zoomAt(effectiveZoom * 1.16, canvas.clientWidth / 2, canvas.clientHeight / 2))
  $('zoomOut').addEventListener('click', () => zoomAt(effectiveZoom / 1.16, canvas.clientWidth / 2, canvas.clientHeight / 2))
  $('fit').addEventListener('click', () => { manualZoom = null; applyZoom() })
  canvas.addEventListener('wheel', event => { if (!layoutBox) return; event.preventDefault(); const r = canvas.getBoundingClientRect(); zoomAt(effectiveZoom * Math.exp(-event.deltaY * .0015), event.clientX - r.left, event.clientY - r.top) }, { passive: false })
  canvas.addEventListener('pointerdown', event => { if (event.button !== 0 || event.target.closest('button, a, input, textarea, select, .node')) return; dragging = { id: event.pointerId, x: event.clientX, y: event.clientY }; canvas.classList.add('dragging'); canvas.setPointerCapture?.(event.pointerId); event.preventDefault() })
  canvas.addEventListener('pointermove', event => { if (!dragging || dragging.id !== event.pointerId) return; cameraX += event.clientX - dragging.x; cameraY += event.clientY - dragging.y; dragging.x = event.clientX; dragging.y = event.clientY; world.style.transform = 'translate(' + cameraX + 'px,' + cameraY + 'px) scale(' + effectiveZoom + ')' })
  function endDrag(event) { if (!dragging || dragging.id !== event.pointerId) return; dragging = null; canvas.classList.remove('dragging'); try { canvas.releasePointerCapture?.(event.pointerId) } catch {} }
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag)
  function refitVisibleMap() {
    if (!layoutBox || canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return
    applyZoom()
    if (selectedNodeId) ensureNodeVisible(selectedNodeId)
  }
  window.addEventListener('resize', () => { if (layoutBox) applyZoom() })
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(refitVisibleMap).observe(canvas)

  function revealSelectedBlock() {
    if (activeTab !== 'notes' || !selectedBlockId) return
    const b = summaryBlocks.find(x => x.id === selectedBlockId)
    if (!b) return
    const view = notesBody.getBoundingClientRect(), box = b.el.getBoundingClientRect()
    const top = box.top - view.top, bottom = box.bottom - view.top
    if (top < 8) notesBody.scrollTop += top - 12
    else if (bottom > notesBody.clientHeight - 8) notesBody.scrollTop += bottom - notesBody.clientHeight + 12
  }
  window.addEventListener('classroom:appearancechange', event => {
    const current = event.detail?.current || {}
    if (current.layout === 'notes') {
      closeSource()
      if (activeTab !== 'notes') switchTab('notes')
    }
    requestAnimationFrame(() => {
      refitVisibleMap()
      revealSelectedBlock()
    })
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && sourceOpen) closeSource()
  })

  // ── 课堂问答 ─────────────────────────────────────────────────────────────
  function renderQA(st) {
    const list = $('qaList'), qa = st.qa || [], count = transcriptCount(st)
    const meetingId = st.meetily?.meetingId || '', priorTop = list.scrollTop
    const sig = qa.map(item => [item.id || '', item.status || '', item.updatedAt || '', (item.answer || '').length].join(':')).join('|')
    const qaChanged = qaSeenMeeting !== meetingId || qaSeenSig !== sig
    list.replaceChildren()
    if (!qa.length) {
      const box = document.createElement('div'); box.className = 'notesEmpty'
      const icon = document.createElement('div'); icon.className = 'notesEmptyIcon'; icon.textContent = '?'
      const h = document.createElement('h3'); h.textContent = count ? '有不懂的，随时问助教' : '开始听课后可以随时提问'
      const p = document.createElement('p'); p.textContent = count ? '助教会结合这堂课的转写和之前的问答回答。回答只在当前课堂上使用，不会去查找其他生活记录。' : '先开始听课，等已有转写后就能针对老师刚讲的内容提问。'
      box.append(icon, h, p); list.appendChild(box)
    }
    for (const item of qa) {
      const card = document.createElement('article'); card.className = 'qaCard'
      const q = document.createElement('div'); q.className = 'qaQuestion'; q.textContent = item.question; card.appendChild(q)
      const a = document.createElement('div'); a.className = 'qaAnswer ' + (item.status === 'error' ? 'error' : '')
      if (item.status === 'done') { appendInline(a, item.answer || ''); if (item.updatedAt) { const meta = document.createElement('span'); meta.className = 'qaMeta'; meta.textContent = '回答于 ' + fmtTime(item.updatedAt) + ' · 仅供学习参考，以老师原话和教材为准'; a.appendChild(meta) } }
      else if (item.status === 'thinking') a.textContent = '助教正在看这堂课的转写，思考中…'
      else a.textContent = item.error || '这个问题没有回答成功，可以再点一次发送重试。'
      card.appendChild(a); list.appendChild(card)
    }
    qaSubmit.disabled = asking || st.qaBusy || count === 0 || !qaInput.value.trim()
    qaSubmit.textContent = asking ? '发送中…' : st.qaBusy ? '助教思考中…' : '发送问题'
    qaInput.disabled = st.qaBusy || asking || count === 0
    qaInput.placeholder = count ? '例如：刚才说的××是什么意思？' : '开始听课并出现转写后，可在这里提问…'
    list.scrollTop = qaChanged ? list.scrollHeight : priorTop
    qaSeenMeeting = meetingId; qaSeenSig = sig
  }
  qaInput.addEventListener('input', () => { if (latest) renderQAButtonOnly(latest) })
  function renderQAButtonOnly(st) { qaSubmit.disabled = asking || st.qaBusy || transcriptCount(st) === 0 || !qaInput.value.trim(); qaSubmit.textContent = asking ? '发送中…' : st.qaBusy ? '助教思考中…' : '发送问题' }
  async function submitQuestion(event) {
    if (event) event.preventDefault(); const q = qaInput.value.trim(); if (!q || asking || !latest || latest.qaBusy || !(transcriptCount(latest) > 0)) return
    asking = true; qaSubmit.disabled = true; qaSubmit.textContent = '发送中…'
    try { const data = await post('/api/classroom/ask', { question: q }); qaInput.value = ''; if (data.state) { latest = data.state; lastRev = data.rev; render(latest) } lastRev = null; await poll(true) }
    catch (e) { showNotice('问题没有发送成功：' + errorText(e)) }
    finally { asking = false; if (latest) renderQAButtonOnly(latest) }
  }
  qaForm.addEventListener('submit', submitQuestion)
  qaInput.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitQuestion() } })

  // ── 麦克风采集、10 秒 PCM16 分块、上传与总结触发 ───────────────────────────
  function createResampler(sourceRate, targetRate) {
    let buffer = new Float32Array(0), position = 0; const ratio = sourceRate / targetRate
    return { push(input) {
      if (!input || !input.length) return new Int16Array(0)
      const joined = new Float32Array(buffer.length + input.length); joined.set(buffer); joined.set(input, buffer.length); const out = []
      while (position + 1 < joined.length) { const i = Math.floor(position), frac = position - i, sample = joined[i] + (joined[i + 1] - joined[i]) * frac, clamped = Math.max(-1, Math.min(1, sample)); out.push(Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767)); position += ratio }
      const keep = Math.min(joined.length, Math.floor(position)); buffer = joined.slice(keep); position -= keep; return Int16Array.from(out)
    } }
  }
  function pcmToBase64(pcm) { const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength); let binary = ''; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + 0x8000))); return btoa(binary) }
  function micError(error) { const n = error && error.name; if (n === 'NotAllowedError' || n === 'SecurityError') return '麦克风权限被拒绝。请在浏览器的地址栏权限中允许本窗口使用麦克风后重试。'; if (n === 'NotFoundError' || n === 'DevicesNotFoundError') return '没有找到可用麦克风，请检查默认录音设备。'; if (n === 'NotReadableError' || n === 'TrackStartError') return '麦克风被其他程序占用或无法启动，请关闭占用麦克风的程序后重试。'; if (n === 'OverconstrainedError') return '麦克风不支持当前录音参数，请更换默认输入设备。'; return '无法打开麦克风：' + errorText(error) }
  function teardownAudio() {
    const c = capture || {}; c.armed = false
    if (c.processor) { c.processor.onaudioprocess = null; try { c.processor.disconnect() } catch {} }
    try { c.source?.disconnect() } catch {}; try { c.sink?.disconnect() } catch {}
    if (c.stream?.getTracks) for (const track of c.stream.getTracks()) { try { track.stop() } catch {} }
    if (c.ctx && c.ctx.state !== 'closed') { try { void c.ctx.close().catch(() => {}) } catch {} }
    capture = null; accumulator = { blocks: [], total: 0 }
  }
  function enqueueChunk(pcm) {
    if (!pcm.length) return uploadQueue
    const chunkId = 'mic-' + Date.now() + '-' + (++uploadSeq), base64 = pcmToBase64(pcm)
    uploadQueue = uploadQueue.then(async () => {
      let lastError = null
      for (let attempt = 0; attempt < 2; attempt++) {
        try { const res = await fetch('/api/classroom/audio' + authQuery, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chunkId, pcmBase64: base64 }) }); const data = await res.json().catch(() => null); if (res.ok && data && data.ok) return; lastError = new Error(data?.error || '语音识别服务返回 HTTP ' + res.status); if (res.status >= 400 && res.status < 500) break } catch (e) { lastError = e }
        if (attempt === 0) await new Promise(r => setTimeout(r, 700))
      }
      showNotice('有一段录音识别失败：' + errorText(lastError) + '。可以继续听课，但这一段不会进入笔记；若反复出现，请结束本堂并重新开始。')
    }).catch(e => showNotice('音频上传队列异常：' + errorText(e))).finally(() => { lastRev = null })
    return uploadQueue
  }
  function flushCapture(final) {
    if (!accumulator.total) return; const target = 160000, take = final ? accumulator.total : Math.floor(accumulator.total / target) * target; if (!take) return
    const all = new Int16Array(accumulator.total); let offset = 0; for (const b of accumulator.blocks) { all.set(b, offset); offset += b.length }
    const chunk = all.slice(0, take), rest = all.slice(take); accumulator.blocks = rest.length ? [rest] : []; accumulator.total = rest.length; if (chunk.length >= 160) void enqueueChunk(chunk)
  }
  async function startLecture() {
    if (starting || stopping || latest?.cloud?.recording) return
    starting = true; showNotice(''); if (latest) render(latest)
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') throw new Error('当前窗口无法访问麦克风。请从 DSH 主窗口点击“课堂助教”重新打开本机窗口，并通过 localhost 或 127.0.0.1 访问。')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) { stream.getTracks().forEach(t => t.stop()); throw new Error('当前浏览器不支持 Web Audio 录音。') }
      const ctx = new AC({ sampleRate: 16000 }), resampler = createResampler(ctx.sampleRate, 16000), source = ctx.createMediaStreamSource(stream), processor = ctx.createScriptProcessor(4096, 1, 1), sink = ctx.createGain(); sink.gain.value = 0
      capture = { stream, ctx, source, processor, sink, resampler, armed: false }; accumulator = { blocks: [], total: 0, resampler }
      processor.onaudioprocess = event => { if (!capture?.armed || !capture.processor) return; const pcm = capture.resampler.push(event.inputBuffer.getChannelData(0)); if (pcm.length) { accumulator.blocks.push(pcm); accumulator.total += pcm.length }; if (accumulator.total >= 160000) flushCapture(false) }
      source.connect(processor); processor.connect(sink); sink.connect(ctx.destination); await ctx.resume(); await post('/api/classroom/record/start'); if (!capture) throw new Error('录音启动被中断。'); capture.armed = true; lastRev = null; await poll(true)
    } catch (e) { teardownAudio(); showNotice(micError(e)) }
    finally { starting = false; if (latest) render(latest) }
  }
  async function stopLecture() {
    if (stopping) return; stopping = true; showNotice(''); if (latest) render(latest)
    try { if (capture?.armed) { capture.armed = false; flushCapture(true) }; teardownAudio(); await uploadQueue; await post('/api/classroom/record/stop'); lastRev = null; await poll(true); await loadLibrary(true) }
    catch (e) { teardownAudio(); showNotice('结束录音时出错：' + errorText(e)) }
    finally { stopping = false; if (latest) render(latest) }
  }
  $('startBtn').addEventListener('click', () => { if (latest?.cloud?.recording) void stopLecture(); else void startLecture() })
  async function updateSummary() {
    if (updating || !latest || latest.summary?.status === 'thinking' || !(transcriptCount(latest) > 0)) return
    updating = true; render(latest); showNotice('')
    try { const data = await post('/api/classroom/summary', {}); if (data.state) { latest = data.state; lastRev = data.rev }; lastRev = null; await poll(true) }
    catch (e) { showNotice('立即更新笔记失败：' + errorText(e)) }
    finally { updating = false; if (latest) render(latest) }
  }
  $('updateBtn').addEventListener('click', updateSummary)
  $('askBtn').addEventListener('click', () => switchTab('qa'))
  $('notesTab').addEventListener('click', () => switchTab('notes')); $('qaTab').addEventListener('click', () => switchTab('qa'))
  $('reviewTab')?.addEventListener('click', () => switchTab('review'))
  $('libraryList').addEventListener('click', event => { const item = event.target.closest('.sessionItem'); if (item?.dataset.id) void selectMeeting(item.dataset.id) })
  $('searchInput').addEventListener('input', () => { librarySig = ''; renderLibrary() })
  document.addEventListener('keydown', event => { if (event.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) { event.preventDefault(); $('searchInput').focus() } })
  window.addEventListener('beforeunload', teardownAudio)

  // ── 轮询与连接恢复 ───────────────────────────────────────────────────────
  async function poll(force = false) {
    if (polling) return
    polling = true
    try {
      const st = await api('/api/classroom/state?workspaceWindow=' + Date.now())
      if (!st || !st.mindmap || !st.meetily) throw new Error('课堂状态格式不完整。')
      latest = st
      if (force || st.rev !== lastRev) { lastRev = st.rev; render(st) }
      if (st.meetily.meetingId && st.meetily.meetingId !== currentId) currentId = st.meetily.meetingId
      await loadLibrary()
      $('connection').hidden = true
    } catch (e) {
      $('connection').hidden = false
      $('connectionText').textContent = e && /401|403|失效|凭证/.test(errorText(e)) ? '访问凭证已失效。请回到 DSH 主窗口重新点“课堂助教”。' : '暂时连不上课堂服务，正在重试… ' + errorText(e)
    } finally { polling = false }
  }
  $('retryConnection').addEventListener('click', () => { void poll(true) })
  setInterval(() => { void poll() }, 900)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(true) })
  window.ClassroomWorkspace = {
    getState: () => latest,
    getActiveTab: () => activeTab,
    getLibrary: () => library.slice(),
    getSelectedNodeId: () => selectedNodeId,
    switchTab, refresh: () => poll(true), redrawMapLocal, centerMapNode, selectMapNode, selectMeeting,
    showNotice, clock, fmtDateTime,
  }
  void poll(true)
})()
