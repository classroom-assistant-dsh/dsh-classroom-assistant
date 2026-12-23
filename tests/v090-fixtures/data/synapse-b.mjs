// 100% SYNTHETIC acceptance data for classroom-assistant v0.9.
// This is a made-up lesson script (fictional transcript, IDs and timestamps).
// It was authored for tests only. It is NOT a recording, a real classroom,
// a real teacher, a real student, a life log, a voiceprint or a credential.
const t = (iso) => Date.parse(iso)

export const source = {
  sessionId: 'cloud-syn-b2-synapse',
  title: '化学突触传递',
  originalTitle: '化学突触传递（合成样课）',
  meetingCreatedAt: '2026-12-17T06:00:00.000Z',
  generatedAt: '2026-12-17T06:31:00.000Z',
  summaryUpdatedAt: '2026-12-17T06:30:00.000Z',
  modelName: 'synthetic/mock-model-v090',
  synthetic: true,

  transcripts: [
    { id: 'synB-s01', start: 0, end: 80, text: '（合成样课）今天从一次简单的突触传递讲起：电信号到了轴突末梢，怎样变成化学信号，再变回电信号？' },
    { id: 'synB-s02', start: 80, end: 190, text: '当动作电位传到突触前末梢时，膜去极化使电压门控钙通道开放，钙离子内流，这是触发递质释放的关键一步。' },
    { id: 'synB-s03', start: 190, end: 320, text: '钙离子浓度升高后，突触小泡与突触前膜融合，以胞吐的方式把神经递质释放到突触间隙。注意递质释放不是靠主动运输直接穿膜。' },
    { id: 'synB-s04', start: 320, end: 450, text: '神经递质穿过突触间隙，与突触后膜上的特异性受体结合。这里的间隙很窄，所以化学传递虽然要经过扩散，速度仍然很快，但比电传导慢。' },
    { id: 'synB-s05', start: 450, end: 580, text: '递质和受体结合后，引起突触后膜离子通透性改变，产生电位变化。我们重点区分兴奋性突触后电位和抑制性突触后电位，它们都是局部电位。' },
    { id: 'synB-s06', start: 580, end: 710, text: '兴奋性递质常使钠离子内流为主，后膜去极化，形成EPSP；抑制性递质常使氯离子内流，后膜超极化，形成IPSP，使突触后神经元更不容易兴奋。' },
    { id: 'synB-s07', start: 710, end: 840, text: '突触后膜产生的EPSP或IPSP是等级电位，没有全或无，也不能沿轴突远距离传播；它们可以叠加，总和达到阈电位时才可能在轴突始段触发动作电位。' },
    { id: 'synB-s08', start: 840, end: 970, text: '递质发挥效应后必须及时清除：有的被酶分解，比如乙酰胆碱被胆碱酯酶水解；有的被前膜重新摄取。这样突触传递才能适时终止。' },
    { id: 'synB-s09', start: 970, end: 1100, text: '还要注意，同一个递质在不同受体上可能有不同作用，不能简单说乙酰胆碱只引起兴奋；药物也可以作用于递质释放、受体或清除等环节。' },
    { id: 'synB-s10', start: 1100, end: 1220, text: '（合成样课）请把流程再复述一遍：动作电位到末梢、钙内流、小泡释放递质、递质结合受体、后膜电位改变、递质被清除。' },
  ],

  oldSummary: [
    '化学突触传递把电信号转换为化学信号，再转换为电信号。动作电位到达突触前末梢后，钙离子内流触发突触小泡以胞吐方式释放神经递质。',
    '递质与突触后膜特异性受体结合，使后膜离子通透性改变。EPSP以后膜去极化为主，IPSP以后膜超极化为主；二者都是可总和的局部电位。',
    '递质作用后可被酶水解或被前膜重摄取，使突触传递及时终止。',
    '（以上内容来自本文件的合成样课文本，不是任何真实课堂的转写。）',
  ].join('\n\n'),

  oldMindmap: {
    title: '化学突触传递',
    nodes: [
      { id: 'root', label: '化学突触传递', parent: null, relation: '' },
      { id: 'b1', label: '传递流程', parent: 'root', relation: '包括' },
      { id: 'legacy-long-1', label: '老师说化学突触传递的过程可以记成一句话：电信号到末梢后钙离子内流，突触小泡释放递质，递质结合后膜受体，引起后膜电位改变，最后递质被清除', parent: 'root', relation: '包括' },
      { id: 'legacy-2', label: '突触后电位', parent: 'root', relation: '包括' },
      { id: 'legacy-3', label: '递质的清除', parent: 'root', relation: '包括' },
      { id: 'legacy-4', label: '药物作用环节', parent: 'root', relation: '包括' },
    ],
    // "unfamiliar" mark = pending review (待复习). b23 is a formal map node ("局部电位").
    marks: {
      b1: { important: true, unfamiliar: false, at: t('2026-12-17T06:40:00.000Z') },
      'legacy-long-1': { important: true, unfamiliar: false, at: t('2026-12-17T06:41:00.000Z') },
      b23: { important: false, unfamiliar: true, at: t('2026-12-20T02:20:00.000Z') },
    },
    updatedAt: t('2026-12-20T02:20:00.000Z'),
    status: 'done',
    error: null,
    trigger: 'synthetic-seed',
    model: 'synthetic/mock-model-v090',
    cursor: null,
    nextNodeSeq: 5,
    history: [],
  },

  // Model-authored review. Two deliberate defects are fixed by manual edits:
  //  - quiz q3 explanation says Cl⁻外流 (wrong; should be Cl⁻内流)
  //  - keyPoint kp2 claims binding always excites (wrong; can be excitatory or inhibitory)
  modelReview: {
    conclusion: '化学突触传递把电信号转换为化学信号再转换为电信号：Ca²⁺内流触发递质释放，递质结合受体后产生可总和的突触后局部电位。',
    keyPoints: [
      { id: 'kp1', text: '钙离子内流触发突触小泡以胞吐方式释放神经递质', detailIds: ['d1'], evidenceIds: ['synB-s02', 'synB-s03'] },
      { id: 'kp2', text: '递质与突触后膜特异性受体结合后，一定引起兴奋', detailIds: ['d2'], evidenceIds: ['synB-s05', 'synB-s09'] },
      { id: 'kp3', text: 'EPSP与IPSP都是局部电位，可以总和，达到阈电位才触发动作电位', detailIds: ['d2'], evidenceIds: ['synB-s06', 'synB-s07'] },
      { id: 'kp4', text: '递质作用后被酶水解或被前膜重摄取，以保证突触传递及时终止', detailIds: ['d3'], evidenceIds: ['synB-s08', 'synB-s09'] },
    ],
    comparisons: [
      { id: 'cmp1', left: 'EPSP', right: 'IPSP', dimension: '突触后膜电位变化', difference: 'EPSP以Na⁺内流为主，后膜去极化；IPSP常由Cl⁻内流引起，后膜超极化', detailIds: ['d2'], evidenceIds: ['synB-s06', 'synB-s07'] },
      { id: 'cmp2', left: '兴奋在神经纤维上的传导', right: '兴奋在突触处的传递', dimension: '速度与方式', difference: '传导以局部电流形式较快传播；突触传递需经递质扩散与受体结合，速度较慢且通常单向', detailIds: ['d1', 'd2', 'd4'], evidenceIds: ['synB-s04'] },
    ],
    examples: [
      { id: 'ex1', kind: 'example', text: '动作电位到末梢→Ca²⁺内流→小泡胞吐释放递质→递质与后膜受体结合→后膜电位改变。', detailIds: ['d1'], evidenceIds: ['synB-s01', 'synB-s02', 'synB-s03', 'synB-s04', 'synB-s05'] },
      { id: 'ex2', kind: 'pitfall', text: '易错：递质与受体结合并不必然引起兴奋，也可能是抑制；递质的释放是胞吐，不是主动运输。', detailIds: ['d2', 'd4'], evidenceIds: ['synB-s03', 'synB-s06', 'synB-s09'] },
    ],
    quiz: [
      { id: 'q1', question: '动作电位到达突触前末梢时，触发突触小泡释放递质的关键离子是？', answer: 'Ca²⁺内流', explanation: '膜去极化使电压门控钙通道开放，Ca²⁺内流触发突触小泡与突触前膜融合，并以胞吐方式释放递质。', detailIds: ['d1'], evidenceIds: ['synB-s02', 'synB-s03'] },
      { id: 'q2', question: '兴奋性突触后电位（EPSP）主要与哪种离子内流有关？', answer: 'Na⁺内流', explanation: 'EPSP以Na⁺内流为主，突触后膜去极化；它是一种可总和的局部电位，不具有全或无。', detailIds: ['d2'], evidenceIds: ['synB-s06', 'synB-s07'] },
      { id: 'q3', question: '关于突触后膜上的IPSP，下列说法正确的是？', answer: '后膜超极化，使神经元更不易兴奋', explanation: '抑制性递质使Cl⁻外流，突触后膜超极化，形成IPSP。', detailIds: ['d2'], evidenceIds: ['synB-s06'] },
      { id: 'q4', question: '乙酰胆碱发挥作用后，突触间隙中的递质主要如何被清除？', answer: '被胆碱酯酶水解', explanation: '突触间隙中的乙酰胆碱可被胆碱酯酶水解；有些递质也可能被前膜重摄取，从而及时终止作用。', detailIds: ['d3'], evidenceIds: ['synB-s08'] },
    ],
    keywords: ['化学突触', '递质释放', 'Ca²⁺内流', '胞吐', 'EPSP', 'IPSP', '局部电位', '受体', '重摄取'],
    details: [
      {
        id: 'd1', title: '递质释放：从电信号到化学信号',
        bodyMarkdown: '动作电位传到突触前末梢 → 膜去极化 → **电压门控钙通道开放** → Ca²⁺内流。\n\nCa²⁺内流触发突触小泡向突触前膜移动，并与此膜融合，以**胞吐**的方式把神经递质释放到突触间隙。\n\n> 易错：递质释放依赖胞吐，不是主动运输直接穿过突触前膜；Ca²⁺是触发释放的关键信号。',
        evidenceIds: ['synB-s01', 'synB-s02', 'synB-s03'],
      },
      {
        id: 'd2', title: '突触后电位：EPSP 与 IPSP',
        bodyMarkdown: '神经递质扩散通过突触间隙，与突触后膜上的**特异性受体**结合，引起后膜离子通透性改变。\n\n### 兴奋性突触后电位（EPSP）\n\n突触后膜以 Na⁺ 内流为主而发生**去极化**，称为 EPSP。\n\n### 抑制性突触后电位（IPSP）\n\n突触后膜常因 Cl⁻ 内流而发生**超极化**，称为 IPSP，使突触后神经元更不容易兴奋。\n\n### 局部电位的特点\n\n- EPSP 和 IPSP 都是**等级电位**，没有“全或无”；\n- 它们不能沿轴突远距离传播，但可以**叠加**；\n- 总和达到阈电位时，才可能在轴突始段触发动作电位。\n\n> 注意：同一个递质作用于不同受体时，效应可能不同，不能简单说乙酰胆碱只引起兴奋。',
        evidenceIds: ['synB-s04', 'synB-s05', 'synB-s06', 'synB-s07', 'synB-s09'],
      },
      {
        id: 'd3', title: '递质的清除：让信号及时终止',
        bodyMarkdown: '递质与受体结合并发挥作用后，必须及时从突触间隙清除，否则突触后膜会受到持续刺激。\n\n- **酶解**：例如乙酰胆碱被胆碱酯酶水解；\n- **重摄取**：有些递质被突触前膜重新回收到末梢内。\n\n药物可以作用于递质释放、受体结合或递质清除等不同环节。理解这些环节，有助于分析药物或毒物为什么会影响突触传递。',
        evidenceIds: ['synB-s08', 'synB-s09'],
      },
      {
        id: 'd4', title: '化学突触传递的完整流程',
        bodyMarkdown: '把化学突触传递串成一条线：\n\n1. 动作电位到达突触前末梢；\n2. 电压门控钙通道开放，Ca²⁺内流；\n3. 突触小泡以胞吐方式释放神经递质；\n4. 递质扩散通过突触间隙，与突触后膜特异性受体结合；\n5. 后膜离子通透性改变，产生 EPSP 或 IPSP；\n6. 递质被酶水解或被前膜重摄取。\n\n其中第 5 步产生的局部电位需要总和达到阈电位，才可能触发动作电位。与在神经纤维上的传导相比，突触传递经过递质扩散和受体结合，速度较慢。',
        evidenceIds: ['synB-s01', 'synB-s02', 'synB-s03', 'synB-s04', 'synB-s05', 'synB-s06', 'synB-s07', 'synB-s08', 'synB-s10'],
      },
    ],
    uncertainties: [
      { id: 'u1', text: '转写用“常使氯离子内流”概括典型抑制性递质的作用；不要推论所有IPSP都只由Cl⁻引起。', detailIds: ['d2'], evidenceIds: ['synB-s06'] },
      { id: 'u2', text: '转写中酶的举例是乙酰胆碱被胆碱酯酶水解；其他递质的清除方式课堂没有逐一列举。', detailIds: ['d3'], evidenceIds: ['synB-s08'] },
    ],
    focusQuestions: [
      { id: 'fq1', text: '突触传递为什么比神经纤维上的传导慢？', detailIds: ['d2', 'd4'], evidenceIds: ['synB-s04'] },
      { id: 'fq2', text: 'EPSP为什么不能直接看作动作电位？', detailIds: ['d2'], evidenceIds: ['synB-s07'] },
      { id: 'fq3', text: '递质被及时清除有什么生理意义？', detailIds: ['d3'], evidenceIds: ['synB-s08'] },
    ],
    emphasis: [
      { id: 'em1', text: 'EPSP和IPSP都是局部电位，可以叠加；只有达到阈电位，才可能在轴突始段触发动作电位。', detailIds: ['d2'], evidenceIds: ['synB-s07'] },
      { id: 'em2', text: '递质与受体结合后的效应取决于递质和受体类型，不能简单认为乙酰胆碱只引起兴奋。', detailIds: ['d2', 'd4'], evidenceIds: ['synB-s09'] },
      { id: 'em3', text: '递质释放是胞吐，不是主动运输直接穿膜；Ca²⁺内流是触发释放的关键步骤。', detailIds: ['d1'], evidenceIds: ['synB-s02', 'synB-s03'] },
    ],
  },

  mapSkeleton: [
    { clientKey: 'root', parentKey: '', label: '化学突触传递', relation: '', detailIds: ['d4'] },
    { clientKey: 'b1', parentKey: 'root', label: '传递流程', relation: '包括', detailIds: ['d4'] },
    { clientKey: 'b11', parentKey: 'b1', label: 'Ca²⁺内流', relation: '阶段', detailIds: ['d1'] },
    { clientKey: 'b12', parentKey: 'b1', label: '小泡胞吐', relation: '阶段', detailIds: ['d1'] },
    { clientKey: 'b13', parentKey: 'b1', label: '受体结合', relation: '阶段', detailIds: ['d2'] },
    { clientKey: 'b14', parentKey: 'b1', label: '后膜电位改变', relation: '阶段', detailIds: ['d2'] },
    { clientKey: 'b15', parentKey: 'b1', label: '递质清除', relation: '阶段', detailIds: ['d3'] },
    { clientKey: 'b2', parentKey: 'root', label: '突触后电位', relation: '包括', detailIds: ['d2'] },
    { clientKey: 'b21', parentKey: 'b2', label: 'EPSP', relation: '分为', detailIds: ['d2'] },
    { clientKey: 'b211', parentKey: 'b21', label: '后膜去极化', relation: '导致', detailIds: ['d2'] },
    { clientKey: 'b22', parentKey: 'b2', label: 'IPSP', relation: '分为', detailIds: ['d2'] },
    { clientKey: 'b221', parentKey: 'b22', label: '后膜超极化', relation: '导致', detailIds: ['d2'] },
    { clientKey: 'b23', parentKey: 'b2', label: '局部电位', relation: '', detailIds: ['d2'] },
    { clientKey: 'b3', parentKey: 'root', label: '递质清除方式', relation: '包括', detailIds: ['d3'] },
    { clientKey: 'b31', parentKey: 'b3', label: '酶解', relation: '例如', detailIds: ['d3'] },
    { clientKey: 'b32', parentKey: 'b3', label: '前膜重摄取', relation: '例如', detailIds: ['d3'] },
  ],

  manualEdits: [
    {
      at: '2026-12-18T01:05:00.000Z', kind: 'review', targetId: 'q3', field: 'explanation', label: '自测题 · explanation',
      before: '抑制性递质使Cl⁻外流，突触后膜超极化，形成IPSP。',
      after: '抑制性递质常使Cl⁻内流，突触后膜超极化，形成IPSP，使突触后神经元更不容易兴奋。',
    },
    {
      at: '2026-12-19T04:40:00.000Z', kind: 'review', targetId: 'kp2', field: 'text', label: '要点 · text',
      before: '递质与突触后膜特异性受体结合后，一定引起兴奋',
      after: '递质与突触后膜特异性受体结合后，可引起兴奋性或抑制性反应',
    },
    {
      at: '2026-12-20T02:15:00.000Z', kind: 'node', targetId: 'b23', field: 'relation', label: '知识点关系',
      before: '', after: '属于',
    },
  ],

  // After the q3 explanation edit, q3's practice progress is cleared (see API §3.3).
  quizState: {
    q1: { attempts: 3, correctStreak: 3, mastered: true, lastResult: 'remembered', updatedAt: t('2026-12-20T06:00:00.000Z') },
    q2: { attempts: 1, correctStreak: 1, mastered: false, lastResult: 'remembered', updatedAt: t('2026-12-20T06:05:00.000Z') },
    q4: { attempts: 2, correctStreak: 1, mastered: false, lastResult: 'remembered', updatedAt: t('2026-12-20T06:08:00.000Z') },
  },
  quizClearedByEdit: ['q3'],

  glossary: [
    { id: 'gl-b-1', term: '突触小泡', note: '突触前末梢内储存神经递质的囊泡，Ca²⁺内流可触发其与前膜融合。', at: t('2026-12-17T06:45:00.000Z') },
    { id: 'gl-b-2', term: 'EPSP', note: '兴奋性突触后电位，后膜以Na⁺内流为主发生去极化，属于可总和的局部电位。', at: t('2026-12-17T06:46:00.000Z') },
    { id: 'gl-b-3', term: 'IPSP', note: '抑制性突触后电位，后膜常因Cl⁻内流而超极化，使神经元不易兴奋。', at: t('2026-12-17T06:47:00.000Z') },
    { id: 'gl-b-4', term: '重摄取', note: '突触前膜把突触间隙中的递质重新回收到末梢，以终止其作用。', at: t('2026-12-17T06:48:00.000Z') },
  ],
}

export default source
