// Incremental, evidence-bounded mind-map operations.
// The local model proposes small edits; this module validates and applies them
// against the saved graph. It never lets a model replace the whole map at once.

import { cleanLine, validateRelation, validateShortLabel } from './learning-core.mjs'

export const LOCAL_MINDMAP_SYSTEM = [
  '你是课堂思维导图增量整理器。你只根据老师已经讲过的转写整理知识，不借助外部知识补写。',
  '转写来自自动语音识别，可能有同音错字、断句错误和没说完的句子。只有上下文证据充分时才纠正明显错字；不确定就保留为待确认，不能把猜测写成事实。',
  '每次只输出少量、可审计的修改操作，不要返回整张导图。没有足够的新知识就返回 {"ops":[]}。',
  '只输出合法 JSON，不要 Markdown、解释或思考过程。',
].join('\n')

// Ollama structured-output schema. Requiring every field keeps the 2B grammar
// from emitting endless id-only `add` objects when a field is optional. Each
// operation just leaves fields it does not use as empty strings.
export const MINDMAP_OPS_SCHEMA = {
  type: 'object',
  properties: {
    ops: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['add', 'rename', 'move'] },
          id: { type: 'string' },
          parent: { type: 'string' },
          label: { type: 'string' },
          relation: { type: 'string' },
        },
        required: ['op', 'id', 'parent', 'label', 'relation'],
        additionalProperties: false,
      },
    },
  },
  required: ['ops'],
  additionalProperties: false,
}

export function parseMindmapOpsJson(raw) {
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
  }
  throw new Error('导图模型返回的不是可解析的 JSON；上一版保持不变。')
}

function rawRef(value) {
  return String(value ?? '').trim().slice(0, 48)
}

function rebuildChildren(nodes) {
  const map = new Map(nodes.map(n => [n.id, []]))
  for (const node of nodes) {
    if (node.id === 'root' || !node.parent) continue
    if (map.has(node.parent)) map.get(node.parent).push(node.id)
  }
  return map
}

function depthOf(nodes, id) {
  const byId = new Map(nodes.map(n => [n.id, n]))
  let depth = 0
  const seen = new Set()
  let current = byId.get(id)
  while (current && current.parent && !seen.has(current.id)) {
    seen.add(current.id)
    depth += 1
    current = byId.get(current.parent)
  }
  return depth
}

function subtreeHeight(children, id, seen = new Set()) {
  if (seen.has(id)) return 0
  seen.add(id)
  const list = children.get(id) || []
  return list.length ? 1 + Math.max(...list.map(child => subtreeHeight(children, child, seen))) : 0
}

/**
 * Apply a model's proposed ops without ever deleting nodes.
 * Returned ids are local and stable, so learning marks survive rename/move.
 */
export function applyMindmapOps(previous, rawValue, options = {}) {
  if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue) || !Array.isArray(rawValue.ops)) {
    throw new Error('导图模型缺少 ops 列表；上一版保持不变。')
  }
  const maxNodes = Math.max(4, Math.min(120, Number(options.maxNodes) || 80))
  const maxDepth = Math.max(1, Math.min(6, Number(options.maxDepth) || 4))
  const maxOps = Math.max(1, Math.min(24, Number(options.maxOps) || 8))
  const nodes = (Array.isArray(previous?.nodes) ? previous.nodes : [])
    .filter(n => n && typeof n === 'object' && typeof n.id === 'string' && typeof n.label === 'string')
    // Keep relation/detail/pinnedLabel/coordinates/marks and unknown fields.
    .map(n => ({ ...n, id: n.id, label: n.label, parent: n.parent ?? null }))
  if (!nodes.some(n => n.id === 'root')) {
    const candidate = validateShortLabel(cleanLine(previous?.title))
    nodes.unshift({ id: 'root', label: candidate.ok ? candidate.label : '本课', parent: null })
  }
  const byId = new Map(nodes.map(n => [n.id, n]))
  const aliases = new Map()
  const labelKey = value => cleanLine(value).replace(/\s+/g, '').toLowerCase()
  const rememberLabel = node => {
    const key = `label:${labelKey(node.label)}`
    const matches = nodes.filter(n => labelKey(n.label) === labelKey(node.label))
    if (matches.length === 1) aliases.set(key, node.id)
    else aliases.delete(key)
  }
  // Small local models sometimes copy a visible label where the protocol asks
  // for a stable node id. Accept it only when that label identifies exactly one
  // current node; never guess between duplicates.
  const resolveNode = value => {
    const ref = rawRef(value)
    if (!ref) return ''
    if (aliases.has(ref)) return aliases.get(ref)
    if (byId.has(ref)) return ref
    const byLabel = aliases.get(`label:${labelKey(ref)}`)
    return byLabel && byId.has(byLabel) ? byLabel : ''
  }
  for (const node of nodes) rememberLabel(node)
  // nextNodeSeq is the next candidate number (starting at 1); seq below is
  // the high-water mark already allocated, so an empty map still starts at m1.
  let seq = Math.max(0, (Number(options.nextNodeSeq) || 1) - 1)
  for (const node of nodes) {
    const m = /^m(\d+)$/.exec(node.id)
    if (m) seq = Math.max(seq, Number(m[1]))
  }
  const applied = []
  const rejected = []
  const reused = []
  const ops = rawValue.ops

  for (let index = 0; index < ops.length; index++) {
    if (index >= maxOps) {
      rejected.push({ index, op: 'batch', reason: `单批最多应用 ${maxOps} 项修改，余下 ${ops.length - maxOps} 项留待下次` })
      break
    }
    const raw = ops[index] && typeof ops[index] === 'object' ? ops[index] : {}
    const rawOp = String(raw.op || '').trim().toLowerCase()
    const op = rawOp === 'add' || rawOp === 'create' ? 'add'
      : rawOp === 'rename' || rawOp === 'setlabel' || rawOp === 'update' ? 'rename'
        : rawOp === 'move' || rawOp === 'reparent' ? 'move' : rawOp
    const ref = rawRef(raw.id)
    const targetId = resolveNode(ref)

    if (op === 'add') {
      const checkedLabel = validateShortLabel(raw.label === undefined || raw.label === null ? '' : raw.label)
      if (!checkedLabel.ok) { rejected.push({ index, op, ref, reason: `新增节点标签无效：${checkedLabel.error}` }); continue }
      const label = checkedLabel.label
      const checkedRelation = validateRelation(raw.relation)
      if (!checkedRelation.ok) { rejected.push({ index, op, ref, label, reason: `新增节点关系无效：${checkedRelation.error}` }); continue }
      const relation = checkedRelation.relation
      if (nodes.length >= maxNodes) { rejected.push({ index, op, ref, label, reason: `已达到最多 ${maxNodes} 个节点，未新增；请先合并或改名已有节点` }); continue }
      const rawParent = rawRef(raw.parent) || 'root'
      const parentId = resolveNode(rawParent)
      if (!parentId || !byId.has(parentId)) { rejected.push({ index, op, ref, label, reason: `找不到父节点 ${rawParent}，未新增` }); continue }
      const parentDepth = depthOf(nodes, parentId)
      if (parentDepth + 1 > maxDepth) { rejected.push({ index, op, ref, label, reason: `超过最大 ${maxDepth} 层，未新增` }); continue }
      const sibling = nodes.find(n => n.parent === parentId && n.label.replace(/\s+/g, '').toLowerCase() === label.replace(/\s+/g, '').toLowerCase())
      if (sibling) {
        if (ref && ref !== 'root') aliases.set(ref, sibling.id)
        rememberLabel(sibling)
        reused.push({ index, op, id: sibling.id, label: sibling.label, reason: '同一父节点下已有同名知识点，复用原节点' })
        continue
      }
      seq += 1
      let id = `m${seq}`
      while (byId.has(id)) { seq += 1; id = `m${seq}` }
      const node = { id, label, parent: parentId, relation }
      nodes.push(node); byId.set(id, node)
      if (ref && ref !== 'root') aliases.set(ref, id)
      rememberLabel(node)
      applied.push({ index, op, id, label, parent: parentId, relation })
      continue
    }

    if (op === 'rename') {
      if (!targetId || !byId.has(targetId)) { rejected.push({ index, op, ref, label: rawRef(raw.label), reason: `找不到要改名的节点 ${ref || '（空）'}` }); continue }
      const checkedLabel = validateShortLabel(raw.label === undefined || raw.label === null ? '' : raw.label)
      if (!checkedLabel.ok) { rejected.push({ index, op, id: targetId, reason: `改名标签无效：${checkedLabel.error}` }); continue }
      const label = checkedLabel.label
      if (targetId === 'root') { rejected.push({ index, op, id: targetId, reason: '根节点是固定容器，不能改名；请在 root 下新增主题分支' }); continue }
      const node = byId.get(targetId)
      if (node.pinnedLabel === true) { rejected.push({ index, op, id: targetId, label, reason: '人工修订的标签已锁定，自动改名不覆盖' }); continue }
      if (node.label === label) continue
      const before = node.label
      const oldLabelKey = `label:${labelKey(before)}`
      node.label = label
      if (aliases.get(oldLabelKey) === targetId) aliases.delete(oldLabelKey)
      rememberLabel(node)
      applied.push({ index, op, id: targetId, label, before })
      continue
    }

    if (op === 'move') {
      if (!targetId || !byId.has(targetId)) { rejected.push({ index, op, ref, label: rawRef(raw.label), reason: `找不到要移动的节点 ${ref || '（空）'}` }); continue }
      const checkedRelation = validateRelation(raw.relation)
      if (!checkedRelation.ok) { rejected.push({ index, op, id: targetId, reason: `移动关系无效：${checkedRelation.error}` }); continue }
      const newRelation = raw.relation === undefined ? '' : checkedRelation.relation
      if (targetId === 'root') { rejected.push({ index, op, id: targetId, reason: '根节点不能移动' }); continue }
      const rawParent = rawRef(raw.parent)
      const parentId = resolveNode(rawParent)
      if (!parentId || !byId.has(parentId)) { rejected.push({ index, op, id: targetId, label: rawParent, reason: `找不到新的父节点 ${rawParent || '（空）'}` }); continue }
      const node = byId.get(targetId)
      if (node.parent === parentId) continue
      if (parentId === targetId) { rejected.push({ index, op, id: targetId, reason: '不能把节点移动到自己下面' }); continue }
      let ancestor = parentId
      let cycle = false
      while (ancestor && ancestor !== 'root') {
        if (ancestor === targetId) { cycle = true; break }
        ancestor = byId.get(ancestor)?.parent || null
      }
      if (cycle) { rejected.push({ index, op, id: targetId, reason: '移动后会形成循环，未应用' }); continue }
      const newDepth = depthOf(nodes, parentId) + 1
      const height = subtreeHeight(rebuildChildren(nodes), targetId)
      if (newDepth + height > maxDepth) { rejected.push({ index, op, id: targetId, reason: `移动后会超过最大 ${maxDepth} 层，未应用` }); continue }
      const beforeParent = node.parent
      const beforeRelation = typeof node.relation === 'string' ? node.relation : ''
      node.parent = parentId
      // A new parent invalidates the old relationship phrase. Explicit legal relation may replace it.
      node.relation = newRelation
      applied.push({ index, op, id: targetId, label: node.label, parent: parentId, beforeParent, beforeRelation, relation: newRelation })
      continue
    }

    rejected.push({ index, op: rawOp || '?', ref, reason: `不支持的修改类型“${rawOp || '空'}”` })
  }

  const root = byId.get('root')
  return {
    title: root?.label || validateShortLabel(cleanLine(previous?.title) || '本课').label || '本课',
    nodes,
    applied,
    rejected,
    reused,
    nextNodeSeq: seq + 1,
  }
}
