// Synthetic cross-class data: reminders, links and search expectations.
// "@current" in reviewVersionId is resolved by build-fixtures.mjs to that
// course's final active version snapshot id.
const t = (iso) => Date.parse(iso)

export const NEURO = 'cloud-syn-a1-neuro'
export const SYNAPSE = 'cloud-syn-b2-synapse'

export const remindersFile = {
  version: 1,
  items: [
    {
      id: 'rem-syn-a-kp1', sessionId: NEURO, reviewVersionId: '@current', itemId: 'kp1', kind: 'keyPoint',
      textSnapshot: '反射的结构基础是反射弧，任一环节中断反射都不能完成',
      addedAt: t('2026-12-15T02:20:00.000Z'), nextAt: t('2026-12-22T02:20:00.000Z'),
      intervalIndex: 2, consecutiveCorrect: 2, mastered: false,
      lastResultAt: t('2026-12-18T02:20:00.000Z'), needsRecheck: false,
    },
    {
      id: 'rem-syn-a-q3', sessionId: NEURO, reviewVersionId: '@current', itemId: 'q3', kind: 'quiz',
      textSnapshot: '在静息状态下，神经纤维膜电位的分布特点是？',
      addedAt: t('2026-12-15T02:30:00.000Z'), nextAt: t('2026-12-26T05:00:00.000Z'),
      intervalIndex: 3, consecutiveCorrect: 3, mastered: true,
      lastResultAt: t('2026-12-21T05:00:00.000Z'), needsRecheck: false,
    },
    {
      id: 'rem-syn-b-q3', sessionId: SYNAPSE, reviewVersionId: '@current', itemId: 'q3', kind: 'quiz',
      textSnapshot: '关于突触后膜上的IPSP，下列说法正确的是？',
      addedAt: t('2026-12-17T06:50:00.000Z'), nextAt: t('2026-12-18T06:50:00.000Z'),
      intervalIndex: 0, consecutiveCorrect: 0, mastered: false,
      lastResultAt: null, needsRecheck: true,
    },
    {
      id: 'rem-syn-b-kp1', sessionId: SYNAPSE, reviewVersionId: '@current', itemId: 'kp1', kind: 'keyPoint',
      textSnapshot: '钙离子内流触发突触小泡以胞吐方式释放神经递质',
      addedAt: t('2026-12-18T02:00:00.000Z'), nextAt: t('2026-12-21T02:10:00.000Z'),
      intervalIndex: 1, consecutiveCorrect: 1, mastered: false,
      lastResultAt: t('2026-12-19T02:10:00.000Z'), needsRecheck: false,
    },
    {
      id: 'rem-syn-b-q1', sessionId: SYNAPSE, reviewVersionId: '@current', itemId: 'q1', kind: 'quiz',
      textSnapshot: '动作电位到达突触前末梢时，触发突触小泡释放递质的关键离子是？',
      addedAt: t('2026-12-17T06:45:00.000Z'), nextAt: t('2026-12-27T08:00:00.000Z'),
      intervalIndex: 3, consecutiveCorrect: 3, mastered: true,
      lastResultAt: t('2026-12-22T08:00:00.000Z'), needsRecheck: false,
    },
  ],
}

export const linksFile = {
  version: 1,
  items: [
    {
      id: 'lnk-syn-001',
      from: { sessionId: NEURO, reviewVersionId: '@current', nodeId: 'k31' },
      to: { sessionId: SYNAPSE, reviewVersionId: '@current', nodeId: 'b13' },
      note: '对照学习：反射弧中兴奋经突触单向传递；化学突触传递课从这里继续讲受体结合后的电位改变。',
      createdAt: t('2026-12-21T03:00:00.000Z'),
    },
    {
      id: 'lnk-syn-002',
      // Deliberately points at an older (non-current) source version to exercise stale/old-version display.
      from: { sessionId: NEURO, reviewVersionId: 'v-neuro-model', nodeId: 'k31' },
      to: { sessionId: SYNAPSE, reviewVersionId: '@current', nodeId: 'b13' },
      note: '旧版本快照关联（合成演示：来源版本已不是当前版）。',
      createdAt: t('2026-12-17T08:00:00.000Z'),
    },
  ],
}

// Expected search results for the in-memory mock search index.
// The mock implements literal, case-insensitive, all-terms-AND substring search.
export const searchQueries = [
  { q: '胆碱酯酶', sessions: [SYNAPSE], minMatches: 1 },
  { q: '反射弧', sessions: [NEURO], minMatches: 1 },
  { q: '全或无', sessions: [NEURO, SYNAPSE], minMatches: 1 },
  { q: '突触小泡', sessions: [SYNAPSE], minMatches: 1 },
  { q: '静电不存在的词', sessions: [], minMatches: 0 },
]

// Explicit anchor used by assertions (NOT "now": the harness reads the real clock).
export const nowAnchor = '2026-12-23T02:00:00.000Z'
