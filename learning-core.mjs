// Pure learning-layer rules for classroom-assistant v0.9.
// No I/O, timers, network or hidden state: index.js owns persistence and jobs.

export const LEARNING_SCHEMA_VERSION = 1
export const DAY_MS = 24 * 60 * 60 * 1000
export const REMINDER_INTERVALS = [1, 2, 4, 5, 7, 15, 30]
export const RELATION_TERMS = ['导致', '例如', '区别', '包括', '前提', '分为', '阶段', '作用', '属于']
export const RELATION_TERMS_TEXT = RELATION_TERMS.join(' / ')
export const MAX_SHORT_LABEL = 18
export const MAX_MAP_NODES = 60
export const MAX_MAP_DEPTH = 4
export const MAX_DETAILS = 40
export const REMINDER_KINDS = ['keyPoint', 'comparison', 'example', 'detail', 'quiz']

export const LIMITS = {
  conclusion: 80, keyPoint: 40, comparison: 80, example: 120,
  quizQuestion: 160, quizAnswer: 80, quizExplanation: 240,
  detailTitle: 80, detailBody: 60000, keyword: 30, keywords: 12,
  uncertainty: 160, focusQuestion: 160, focusQuestions: 3,
  emphasis: 160, emphasisCount: 6, glossaryTerm: 60, glossaryNote: 300,
  reminderSnapshot: 300, linkNote: 500, title: 100,
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function cloneJson(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

export function charLength(value) {
  return Array.from(String(value ?? '')).length
}

export function cleanLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function cleanBlock(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

function normCompare(value) {
  return String(value ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** Strict JSON object parser: one optional fenced block, no extra prose, no repair. */
export function parseStrictJsonObject(raw) {
  const text = String(raw ?? '').trim()
  if (!text) throw new Error('模型返回为空；上一版保持不变。')
  let body = text
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)
  if (fenced) body = fenced[1].trim()
  else if (/^```/.test(text)) throw new Error('模型返回的 JSON 围栏未闭合（可能被截断）；上一版保持不变。')
  let parsed
  try { parsed = JSON.parse(body) } catch (error) {
    const reason = /JSON/.test(String(error?.message)) ? '语法错误或末尾被截断' : '语法错误'
    throw new Error(`模型返回的不是一个完整可解析的 JSON 对象（${reason}）；上一版保持不变。`)
  }
  if (!isPlainObject(parsed)) throw new Error('模型返回的 JSON 顶层不是对象；上一版保持不变。')
  return parsed
}

/** Validate a model/UI short node label. Never truncates. */
export function validateShortLabel(value) {
  if (typeof value !== 'string') return { ok: false, error: '标签必须是文字' }
  if (/[\r\n]/.test(value)) return { ok: false, error: '短标签不能换行或是整句说明' }
  const label = cleanLine(value)
  if (!label) return { ok: false, error: '标签不能为空' }
  if (charLength(label) > MAX_SHORT_LABEL) return { ok: false, error: `短标签最多 ${MAX_SHORT_LABEL} 个字符；不截字，请改短或放进详情` }
  if (/[。！？!?；;]/.test(label)) return { ok: false, error: '短标签不能是带句末标点的整句说明' }
  if (/^[•·▪◦*\-–—]\s*/.test(label)) return { ok: false, error: '短标签不能是项目符号或整句' }
  if (/(老师说|老师强调|老师指出|老师讲到|同学们|大家注意|本节课|这一节|本课主要|需要注意的是|^\s*第[一二三四五六七八九十\d]+[、.．)）])/.test(label)) {
    return { ok: false, error: '短标签应是知识点短语，不是教师口吻或整句' }
  }
  return { ok: true, label }
}

export function validateRelation(value) {
  if (value === undefined || value === null) return { ok: true, relation: '' }
  if (typeof value !== 'string') return { ok: false, error: '关系词必须是文字' }
  const relation = value.trim()
  if (!relation) return { ok: true, relation: '' }
  if (!RELATION_TERMS.includes(relation)) return { ok: false, error: `关系词必须是空串或白名单之一：${RELATION_TERMS_TEXT}` }
  return { ok: true, relation }
}

function listRefs(value, field) {
  if (value === undefined || value === null) return []
  if (typeof value === 'string') value = [value]
  if (!Array.isArray(value)) throw new Error(`${field} 必须是数组`)
  const out = []
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error(`${field} 只能包含 ID 字符串`)
    const id = entry.trim()
    if (!id) throw new Error(`${field} 不能包含空 ID`)
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function uniqueId(prefix, preferred, used) {
  if (typeof preferred === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(preferred) && !used.has(preferred) && preferred !== 'root') {
    used.add(preferred)
    return preferred
  }
  let n = 1
  while (used.has(`${prefix}${n}`)) n += 1
  const id = `${prefix}${n}`
  used.add(id)
  return id
}

function boundedText(value, field, max, { multiline = false } = {}) {
  if (typeof value !== 'string') throw new Error(`${field} 缺失或不是文字`)
  const text = multiline ? cleanBlock(value) : cleanLine(value)
  if (!text) throw new Error(`${field} 不能为空`)
  if (charLength(text) > max) throw new Error(`${field} 超过 ${max} 字符上限；请改短（服务端不截字）`)
  return text
}

function optionalTextArray(value, field, max, maxCount) {
  if (value === undefined || value === null) return []
  if (typeof value === 'string') value = value.split(/[,，、]/)
  if (!Array.isArray(value)) throw new Error(`${field} 必须是数组`)
  const out = []
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error(`${field} 只能包含文字`)
    const text = cleanLine(entry)
    if (!text) continue
    if (charLength(text) > max) throw new Error(`${field} 单条超过 ${max} 字符上限`)
    if (!out.includes(text)) out.push(text)
  }
  if (out.length > maxCount) throw new Error(`${field} 最多 ${maxCount} 条`)
  return out
}

function evidenceArray(raw, field, validEvidence) {
  const ids = listRefs(raw, field)
  for (const id of ids) if (!validEvidence.has(id)) throw new Error(`${field} 引用了不存在的转写段 ${id}`)
  return ids
}

/**
 * Validate and normalise a loose but legal-shaped raw review object.
 * Throws on bad/truncated/incomplete output. Never invents prose or evidence.
 * Returns a new object with stable unique IDs.
 * context: { transcriptIds: string[]|Set<string> }
 */
export function sanitizeLearningReview(raw, context = {}) {
  try {
    if (typeof raw === 'string') raw = parseStrictJsonObject(raw)
    if (!isPlainObject(raw)) throw new Error('顶层必须是对象')
    const transcriptIds = context?.transcriptIds
    const validEvidence = new Set()
    if (transcriptIds && typeof transcriptIds[Symbol.iterator] === 'function') {
      for (const id of transcriptIds) if (typeof id === 'string' && id.trim()) validEvidence.add(id.trim())
    }
    if (!validEvidence.size) throw new Error('本课没有可验证的转写段 ID，不能认证正式复习版')

    const used = new Set(['root'])

    // Details first: other items reference them. Evidence may be backfilled from items.
    if (!Array.isArray(raw.details)) throw new Error('details 必须是数组')
    if (raw.details.length < 1) throw new Error('details 至少需要 1 条详细解释')
    if (raw.details.length > MAX_DETAILS) throw new Error(`details 最多 ${MAX_DETAILS} 条`)
    const details = raw.details.map((entry, index) => {
      const field = `details[${index}]`
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象`)
      const id = uniqueId('d', entry.id, used)
      const title = boundedText(entry.title, `${field}.title`, LIMITS.detailTitle)
      const bodyMarkdown = boundedText(entry.bodyMarkdown ?? entry.body, `${field}.bodyMarkdown`, LIMITS.detailBody, { multiline: true })
      if (/^(回看原文|见原文|原文|听录音|见录音|同上|见上|详见原文|略)[。.!！\s]*$/.test(bodyMarkdown)) {
        throw new Error(`${field}.bodyMarkdown 只是占位提示，必须写出本课讲解`)
      }
      const meaningful = value => charLength(String(value).replace(/[#>*_`~\-\[\]()]/g, '').replace(/[\s\p{P}\p{S}]/gu, ''))
      const paragraphs = bodyMarkdown.split(/\n\s*\n+/)
        .map(part => part.replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)、])\s*/, ''))
        .filter(part => meaningful(part) >= 12)
      if (meaningful(bodyMarkdown) < 40 && !(paragraphs.length >= 2 && paragraphs.every(part => meaningful(part) >= 12))) {
        throw new Error(`${field}.bodyMarkdown 不是有实质内容的详细解释（至少 40 个有效字符，或两段各有不少于 12 个有效字符的解释）`)
      }
      return { id, title, bodyMarkdown, evidenceIds: evidenceArray(entry.evidenceIds, `${field}.evidenceIds`, validEvidence), _raw: entry }
    })
    const detailIds = new Set(details.map(d => d.id))
    const detailEvidence = id => details.find(d => d.id === id)?.evidenceIds || []

    function references(entry, field) {
      const refs = listRefs(entry.detailIds, `${field}.detailIds`)
      for (const id of refs) if (!detailIds.has(id)) throw new Error(`${field}.detailIds 引用了不存在的详情 ${id}`)
      const evidence = evidenceArray(entry.evidenceIds, `${field}.evidenceIds`, validEvidence)
      return { detailIds: refs, evidenceIds: evidence }
    }

    const conclusion = boundedText(raw.conclusion, 'conclusion', LIMITS.conclusion)

    if (!Array.isArray(raw.keyPoints)) throw new Error('keyPoints 必须是数组')
    if (raw.keyPoints.length < 2 || raw.keyPoints.length > 4) throw new Error('keyPoints 必须为 2–4 条')
    const keyPoints = raw.keyPoints.map((entry, index) => {
      const field = `keyPoints[${index}]`
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象`)
      const id = uniqueId('kp', entry.id, used)
      const text = boundedText(entry.text, `${field}.text`, LIMITS.keyPoint)
      return { id, text, ...references(entry, field) }
    })

    const rawComparisons = raw.comparisons ?? []
    if (!Array.isArray(rawComparisons)) throw new Error('comparisons 必须是数组')
    const comparisons = rawComparisons.map((entry, index) => {
      const field = `comparisons[${index}]`
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象`)
      const id = uniqueId('cmp', entry.id, used)
      const out = { id }
      for (const key of ['left', 'right', 'dimension', 'difference']) {
        out[key] = boundedText(entry[key], `${field}.${key}`, LIMITS.comparison)
      }
      return { ...out, ...references(entry, field) }
    })

    const rawExamples = raw.examples ?? []
    if (!Array.isArray(rawExamples)) throw new Error('examples 必须是数组')
    const examples = rawExamples.map((entry, index) => {
      const field = `examples[${index}]`
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象`)
      const id = uniqueId('ex', entry.id, used)
      const rawKind = cleanLine(entry.kind).toLowerCase()
      const kind = ['example', '例子', '示例', '实例', '举例'].includes(rawKind) ? 'example'
        : ['pitfall', '易错', '易错点', '误区', '错误', '坑'].includes(rawKind) ? 'pitfall' : null
      if (!kind) throw new Error(`${field}.kind 只能是 example 或 pitfall`)
      const text = boundedText(entry.text, `${field}.text`, LIMITS.example)
      return { id, kind, text, ...references(entry, field) }
    })

    if (!Array.isArray(raw.quiz)) throw new Error('quiz 必须是数组')
    if (raw.quiz.length < 2 || raw.quiz.length > 5) throw new Error('quiz 必须为 2–5 题')
    const seenQuestions = new Set()
    const quiz = raw.quiz.map((entry, index) => {
      const field = `quiz[${index}]`
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象`)
      const id = uniqueId('q', entry.id, used)
      const question = boundedText(entry.question, `${field}.question`, LIMITS.quizQuestion)
      const answer = boundedText(entry.answer, `${field}.answer`, LIMITS.quizAnswer)
      const explanation = boundedText(entry.explanation, `${field}.explanation`, LIMITS.quizExplanation)
      const normalizedQuestion = normCompare(question)
      const normalizedAnswer = normCompare(answer)
      if (!normalizedQuestion) throw new Error(`${field}.question 没有有效文字`)
      if (seenQuestions.has(normalizedQuestion)) throw new Error(`${field}.question 与本课另一题重复`)
      seenQuestions.add(normalizedQuestion)
      if (/答案是|答案[:：]|正确答案/.test(question)) throw new Error(`${field}.question 不能在题干里泄露答案`)
      if (charLength(normalizedAnswer) >= 2 && normalizedQuestion.includes(normalizedAnswer)) {
        throw new Error(`${field}.question 字面包含了答案，必须改成分开的自测题`)
      }
      const refs = references(entry, field)
      return { id, question, answer, explanation, ...refs, _evidenceOptional: refs.evidenceIds.length === 0 }
    })

    const keywords = optionalTextArray(raw.keywords, 'keywords', LIMITS.keyword, LIMITS.keywords)

    const rawUncertainties = raw.uncertainties ?? []
    if (!Array.isArray(rawUncertainties)) throw new Error('uncertainties 必须是数组')
    if (rawUncertainties.length > 20) throw new Error('uncertainties 最多 20 条')
    const uncertainties = rawUncertainties.map((entry, index) => {
      const field = `uncertainties[${index}]`
      if (typeof entry === 'string') entry = { text: entry }
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象或字符串`)
      const id = uniqueId('u', entry.id, used)
      const text = boundedText(entry.text, `${field}.text`, LIMITS.uncertainty)
      const refs = references(entry, field)
      return { id, text, ...refs }
    })

    const rawFocus = raw.focusQuestions ?? []
    if (!Array.isArray(rawFocus)) throw new Error('focusQuestions 必须是数组')
    if (rawFocus.length > LIMITS.focusQuestions) throw new Error(`focusQuestions 最多 ${LIMITS.focusQuestions} 条`)
    const focusQuestions = rawFocus.map((entry, index) => {
      const field = `focusQuestions[${index}]`
      if (typeof entry === 'string') entry = { text: entry }
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象或字符串`)
      const id = uniqueId('fq', entry.id, used)
      const text = boundedText(entry.text, `${field}.text`, LIMITS.focusQuestion)
      return { id, text, ...references(entry, field) }
    })

    const rawEmphasis = raw.emphasis ?? []
    if (!Array.isArray(rawEmphasis)) throw new Error('emphasis 必须是数组')
    if (rawEmphasis.length > LIMITS.emphasisCount) throw new Error(`emphasis 最多 ${LIMITS.emphasisCount} 条`)
    const emphasis = rawEmphasis.map((entry, index) => {
      const field = `emphasis[${index}]`
      if (typeof entry === 'string') entry = { text: entry }
      if (!isPlainObject(entry)) throw new Error(`${field} 必须是对象或字符串`)
      const id = uniqueId('em', entry.id, used)
      const text = boundedText(entry.text, `${field}.text`, LIMITS.emphasis)
      return { id, text, ...references(entry, field) }
    })

    // Evidence backfill (no invented prose): details <-> items that cite them.
    const backfillDetail = (id, evidence) => {
      const detail = details.find(d => d.id === id)
      if (detail && !detail.evidenceIds.length) detail.evidenceIds = [...evidence]
    }
    const fillFromDetails = (item, field) => {
      if (!item.evidenceIds.length && item.detailIds.length) {
        const filled = [...new Set(item.detailIds.flatMap(detailEvidence))]
        item.evidenceIds = filled
      }
      return item
    }
    for (const item of [...keyPoints, ...comparisons, ...examples, ...quiz]) {
      for (const id of item.detailIds) if (item.evidenceIds.length) backfillDetail(id, item.evidenceIds)
    }
    for (const item of [...uncertainties, ...focusQuestions, ...emphasis]) {
      for (const id of item.detailIds) if (item.evidenceIds.length) backfillDetail(id, item.evidenceIds)
    }
    const requiredEvidence = [...keyPoints, ...comparisons, ...examples, ...quiz]
    for (let index = 0; index < requiredEvidence.length; index++) fillFromDetails(requiredEvidence[index], 'item')
    for (const item of [...uncertainties, ...focusQuestions, ...emphasis]) fillFromDetails(item)
    for (let index = 0; index < details.length; index++) {
      if (!details[index].evidenceIds.length) {
        throw new Error(`details[${index}].evidenceIds 缺少有效转写证据，不能用空证据或捏造原文通过校验`)
      }
    }
    const requiredLabels = ['keyPoints', 'comparisons', 'examples', 'quiz']
    const requiredCounts = [keyPoints.length, comparisons.length, examples.length, quiz.length]
    let flatIndex = 0
    for (let block = 0; block < requiredLabels.length; block++) {
      for (let index = 0; index < requiredCounts[block]; index++, flatIndex++) {
        if (!requiredEvidence[flatIndex].evidenceIds.length) {
          throw new Error(`${requiredLabels[block]}[${index}].evidenceIds 补全后仍为空；必须以有效转写段或引用的详情为证`)
        }
      }
    }
    for (const item of quiz) delete item._evidenceOptional
    for (const detail of details) delete detail._raw

    return {
      conclusion, keyPoints, comparisons, examples, quiz, keywords, details,
      uncertainties, focusQuestions, emphasis,
    }
  } catch (error) {
    const message = String(error?.message || error)
    throw new Error(message.startsWith('正式复习版校验失败') ? message : `正式复习版校验失败：${message}`)
  }
}

function fallbackMap(review, context = {}) {
  let rootLabel = '本课'
  if (typeof context.title === 'string') {
    const checked = validateShortLabel(context.title)
    if (checked.ok) rootLabel = checked.label
  }
  const nodes = [{ id: 'root', label: rootLabel, parent: null, relation: '' }]
  for (const detail of review.details) {
    if (nodes.length >= MAX_MAP_NODES) break
    const checked = validateShortLabel(detail.title)
    if (!checked.ok) continue
    // Avoid duplicate sibling labels; details stay available even when not mapped.
    if (nodes.some(n => n.parent === 'root' && n.label === checked.label)) continue
    nodes.push({ id: detail.id, label: checked.label, parent: 'root', relation: '', detailId: detail.id, detailIds: [detail.id] })
  }
  return nodes
}

/**
 * Validate model mapSkeleton (short map only), else fall back to short nodes
 * derived from legal details. Never adds/rephrases detail prose.
 * Returns {mapNodes, source:'model'|'fallback', note?}.
 */
export function buildLearningMap(mapSkeleton, review, context = {}) {
  let note = ''
  const fallback = () => {
    const mapNodes = fallbackMap(review, context)
    return { mapNodes, source: 'fallback', ...(note ? { note } : {}) }
  }
  if (!Array.isArray(mapSkeleton) || !mapSkeleton.length) {
    note = '模型未给合法 mapSkeleton，已从合法详情生成短节点骨架'
    return fallback()
  }
  if (mapSkeleton.length > MAX_MAP_NODES) {
    note = `mapSkeleton 超过 ${MAX_MAP_NODES} 个节点，已从合法详情生成骨架`
    return fallback()
  }
  const detailIds = new Set(review.details.map(d => d.id))
  const entries = []
  const byClient = new Map()
  let root = null
  for (let index = 0; index < mapSkeleton.length; index++) {
    const raw = mapSkeleton[index]
    if (!isPlainObject(raw)) { note = `mapSkeleton[${index}] 不是对象`; return fallback() }
    const clientKey = typeof raw.clientKey === 'string' ? raw.clientKey.trim() : ''
    if (!clientKey || clientKey.length > 40 || byClient.has(clientKey)) { note = `mapSkeleton[${index}].clientKey 缺失或重复`; return fallback() }
    const labelCheck = validateShortLabel(raw.label)
    if (!labelCheck.ok) { note = `mapSkeleton[${index}]：${labelCheck.error}`; return fallback() }
    const relationCheck = validateRelation(raw.relation)
    if (!relationCheck.ok) { note = `mapSkeleton[${index}]：${relationCheck.error}`; return fallback() }
    let refs = raw.detailIds
    if (refs === undefined && raw.detailId !== undefined) refs = [raw.detailId]
    if (typeof refs === 'string') refs = [refs]
    if (!Array.isArray(refs) || !refs.length) { note = `mapSkeleton[${index}] 缺少 detailIds`; return fallback() }
    refs = [...new Set(refs.map(id => typeof id === 'string' ? id.trim() : ''))]
    if (refs.some(id => !id || !detailIds.has(id))) { note = `mapSkeleton[${index}] 引用了不存在的详情`; return fallback() }
    const parentKey = raw.parentKey === undefined || raw.parentKey === null ? '' : String(raw.parentKey).trim()
    const entry = { clientKey, label: labelCheck.label, relation: relationCheck.relation, detailIds: refs, parentKey, index }
    entries.push(entry)
    byClient.set(clientKey, entry)
    if (!parentKey) {
      if (root) { note = 'mapSkeleton 有多个根'; return fallback() }
      root = entry
    }
  }
  if (!root) { note = 'mapSkeleton 缺少根节点'; return fallback() }
  for (const entry of entries) {
    if (entry === root) continue
    if (!byClient.has(entry.parentKey) || entry.parentKey === entry.clientKey) { note = `mapSkeleton 节点 ${entry.clientKey} 的 parentKey 无效`; return fallback() }
  }
  // Cycle + depth check.
  const depth = new Map()
  for (const entry of entries) {
    let cur = entry
    let d = 0
    const seen = new Set()
    while (cur && cur !== root) {
      if (seen.has(cur.clientKey) || d > entries.length) { note = 'mapSkeleton 存在环'; return fallback() }
      seen.add(cur.clientKey)
      cur = byClient.get(cur.parentKey)
      d += 1
    }
    if (!cur) { note = 'mapSkeleton 的父链没有连到根'; return fallback() }
    if (d > MAX_MAP_DEPTH) { note = `mapSkeleton 超过 ${MAX_MAP_DEPTH} 层`; return fallback() }
    depth.set(entry.clientKey, d)
  }
  const usedNodeIds = new Set(['root'])
  let seq = 0
  const keyToId = new Map()
  for (const entry of entries) {
    let id = 'root'
    if (entry !== root) {
      if (/^[A-Za-z0-9_-]{1,40}$/.test(entry.clientKey) && !usedNodeIds.has(entry.clientKey)) id = entry.clientKey
      else {
        do { seq += 1; id = `n${seq}` } while (usedNodeIds.has(id))
      }
      usedNodeIds.add(id)
    }
    keyToId.set(entry.clientKey, id)
  }
  const mapNodes = entries.map(entry => ({
    id: keyToId.get(entry.clientKey), label: entry.label,
    parent: entry === root ? null : keyToId.get(entry.parentKey),
    relation: entry.relation, detailId: entry.detailIds[0], detailIds: [...entry.detailIds],
  }))
  return { mapNodes, source: 'model' }
}

/** Parse and validate a complete formal model result (flat review fields + mapSkeleton). */
export function parseLearningResult(raw, context = {}) {
  const parsed = typeof raw === 'string' ? parseStrictJsonObject(raw) : raw
  if (!isPlainObject(parsed)) throw new Error('正式复习版校验失败：顶层必须是对象')
  const mapRaw = parsed.mapSkeleton
  const clean = { ...parsed }
  delete clean.mapSkeleton
  const review = sanitizeLearningReview(clean, context)
  const map = buildLearningMap(mapRaw, review, context)
  return { review, mapNodes: map.mapNodes, mapSource: map.source, ...(map.note ? { mapNote: map.note } : {}) }
}

/** Public contract name used by docs/API-v090.md. */
export function parseLearningJson(raw, context = {}) {
  return parseLearningResult(raw, context)
}

export function emptyLearning(sessionId = '') {
  return {
    schemaVersion: LEARNING_SCHEMA_VERSION,
    status: 'idle',
    error: null,
    generatedAt: null,
    updatedAt: null,
    model: null,
    reviewId: `review-${sessionId}`,
    reviewVersionId: null,
    activeReviewId: null,
    inputFingerprint: null,
    inputCoverage: null,
    review: null,
    mapNodes: [],
    versions: [],
    revisions: [],
    quizState: {},
    glossary: [],
    lastRunId: null,
    runStartedAt: null,
  }
}

function normalizeStoredReview(raw) {
  if (!isPlainObject(raw)) return null
  const out = cloneJson(raw)
  for (const key of ['keyPoints', 'comparisons', 'examples', 'quiz', 'details', 'uncertainties', 'focusQuestions', 'emphasis']) {
    out[key] = Array.isArray(out[key]) ? out[key] : []
  }
  out.keywords = Array.isArray(out.keywords) ? out.keywords.filter(k => typeof k === 'string') : []
  out.conclusion = typeof out.conclusion === 'string' ? out.conclusion : ''
  return out
}

/** Lenient load of persisted learning state; unknown fields survive. */
export function normalizeLearning(raw, sessionId = '', now = Date.now()) {
  const base = emptyLearning(sessionId)
  const source = isPlainObject(raw) ? cloneJson(raw) : {}
  const out = { ...base, ...source }
  out.schemaVersion = LEARNING_SCHEMA_VERSION
  out.reviewId = typeof source.reviewId === 'string' && source.reviewId ? source.reviewId : base.reviewId
  out.status = ['idle', 'running', 'done', 'error', 'canceled'].includes(out.status) ? out.status : 'idle'
  out.error = typeof out.error === 'string' ? out.error : null
  out.generatedAt = Number.isFinite(out.generatedAt) ? out.generatedAt : null
  out.updatedAt = Number.isFinite(out.updatedAt) ? out.updatedAt : null
  out.model = typeof out.model === 'string' ? out.model : null
  out.reviewVersionId = typeof out.reviewVersionId === 'string' ? out.reviewVersionId : null
  out.activeReviewId = typeof out.activeReviewId === 'string' ? out.activeReviewId : out.reviewVersionId
  if (!out.reviewVersionId) out.reviewVersionId = out.activeReviewId
  out.review = normalizeStoredReview(out.review)
  out.mapNodes = Array.isArray(out.mapNodes) ? out.mapNodes.filter(isPlainObject) : []
  out.versions = Array.isArray(out.versions) ? out.versions.filter(v => isPlainObject(v) && typeof v.id === 'string' && isPlainObject(v.artifact)) : []
  out.revisions = Array.isArray(out.revisions) ? out.revisions.filter(isPlainObject) : []
  out.quizState = isPlainObject(out.quizState) ? out.quizState : {}
  out.glossary = Array.isArray(out.glossary) ? out.glossary.filter(isPlainObject) : []
  out.inputCoverage = isPlainObject(out.inputCoverage) ? out.inputCoverage : null
  if (out.status === 'running') {
    out.status = 'error'
    out.error = '上次整合被中断，上一版仍有效，请重试。'
  }
  return out
}

export function versionMeta(version, activeId) {
  const artifact = isPlainObject(version?.artifact) ? version.artifact : {}
  const review = isPlainObject(artifact.review) ? artifact.review : {}
  const count = key => Array.isArray(review[key]) ? review[key].length : 0
  return {
    id: version.id, kind: version.kind || 'model', at: version.at || 0, parentId: version.parentId ?? null,
    model: version.model ?? null, active: version.id === activeId,
    title: artifact.title || version.title || '', reviewVersionId: version.id,
    counts: {
      keyPoints: count('keyPoints'), comparisons: count('comparisons'), examples: count('examples'),
      quiz: count('quiz'), details: count('details'),
    },
  }
}

export function revisionMeta(revision, limit = 160) {
  const before = String(revision.before ?? '')
  const after = String(revision.after ?? '')
  const preview = text => charLength(text) > limit ? Array.from(text).slice(0, limit).join('') + '…' : text
  return {
    id: revision.id, at: revision.at, kind: revision.kind, targetId: revision.targetId ?? null,
    field: revision.field ?? null, label: revision.label ?? '', source: revision.source ?? 'manual',
    mode: revision.mode ?? null, versionId: revision.versionId ?? null,
    beforeChars: charLength(before), afterChars: charLength(after),
    beforePreview: preview(before), afterPreview: preview(after),
    hasDetail: before.length > limit || after.length > limit,
  }
}

// ---- reminders: pure state transitions -------------------------------------

export function normalizeReminderResult(value) {
  const raw = cleanLine(value).toLowerCase()
  if (['remembered', 'remember', '记住', '记得', '会了', 'right', 'correct'].includes(raw)) return 'remembered'
  if (['forgot', 'forget', '没记住', '忘记', '不会', '未记住', 'wrong'].includes(raw)) return 'forgot'
  return null
}

export function applyReminderResult(item, result, now = Date.now()) {
  const normalized = normalizeReminderResult(result)
  if (!normalized) throw new Error('result 只能是 remembered（记住）或 forgot（还没记住）')
  const out = { ...cloneJson(item), lastResultAt: now, needsRecheck: false }
  if (normalized === 'remembered') {
    out.consecutiveCorrect = (Number(out.consecutiveCorrect) || 0) + 1
    out.intervalIndex = Math.min(REMINDER_INTERVALS.length - 1, (Number(out.intervalIndex) || 0) + 1)
    out.mastered = out.consecutiveCorrect >= 3
  } else {
    out.consecutiveCorrect = 0
    out.intervalIndex = 0
    out.mastered = false
  }
  out.nextAt = now + REMINDER_INTERVALS[out.intervalIndex] * DAY_MS
  return out
}

export function newReminderRecord(input, now = Date.now()) {
  return {
    id: input.id, sessionId: input.sessionId, reviewVersionId: input.reviewVersionId,
    itemId: input.itemId, kind: input.kind, textSnapshot: input.textSnapshot,
    addedAt: now, nextAt: now + REMINDER_INTERVALS[0] * DAY_MS,
    intervalIndex: 0, consecutiveCorrect: 0, mastered: false,
    lastResultAt: null, needsRecheck: false,
  }
}

export function reminderKey(value) {
  return [value?.sessionId, value?.reviewVersionId, value?.itemId, value?.kind].map(v => String(v ?? '')).join('|')
}

export function reminderItemKind(ref) {
  if (Array.isArray(ref?.keyPoints) && ref.keyPoints.some(i => i?.id)) return 'keyPoint'
  return ''
}

/** Locate an item in a review by id; returns {kind, text} or null. */
export function findReviewItem(review, itemId) {
  if (!isPlainObject(review) || typeof itemId !== 'string' || !itemId) return null
  const maps = [
    ['keyPoint', 'keyPoints', i => i.text],
    ['comparison', 'comparisons', i => [i.left, i.right, i.dimension, i.difference].filter(Boolean).join('｜')],
    ['example', 'examples', i => i.text],
    ['detail', 'details', i => i.title],
    ['quiz', 'quiz', i => i.question],
    ['focusQuestion', 'focusQuestions', i => i.text],
    ['emphasis', 'emphasis', i => i.text],
  ]
  for (const [kind, key, textOf] of maps) {
    const found = (Array.isArray(review[key]) ? review[key] : []).find(i => i?.id === itemId)
    if (found) return { kind, key, index: review[key].indexOf(found), item: found, text: String(textOf(found) ?? '') }
  }
  return null
}
