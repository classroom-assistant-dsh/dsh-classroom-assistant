// 100% SYNTHETIC acceptance data for classroom-assistant v0.9.
// This is a made-up lesson script (fictional transcript, IDs and timestamps).
// It was authored for tests only. It is NOT a recording, a real classroom,
// a real teacher, a real student, a life log, a voiceprint or a credential.
const t = (iso) => Date.parse(iso)

export const source = {
  sessionId: 'cloud-syn-a1-neuro',
  title: '神经调节基础',
  originalTitle: '神经调节基础（合成样课）',
  meetingCreatedAt: '2026-12-15T01:00:00.000Z',
  generatedAt: '2026-12-15T01:32:00.000Z',
  summaryUpdatedAt: '2026-12-15T01:31:00.000Z',
  modelName: 'synthetic/mock-model-v090',
  synthetic: true,

  transcripts: [
    { id: 'synA-s01', start: 0, end: 95, text: '（合成样课）同学们好，今天用三组现象把神经调节的基础串起来，先看一个简化的缩手反射例子。' },
    { id: 'synA-s02', start: 95, end: 210, text: '感受器接受刺激后产生兴奋，兴奋沿传入神经到达脊髓，再经传出神经到达效应器。反射弧的任何一环中断，这个反射都不能完成。' },
    { id: 'synA-s03', start: 210, end: 330, text: '神经纤维在安静时膜外为正、膜内为负，这叫静息电位；它的主要基础是钾离子外流，而不是钠离子大量内流。' },
    { id: 'synA-s04', start: 330, end: 455, text: '受到足够强的刺激后，电压门控钠通道开放，钠离子内流，膜电位迅速上升，形成动作电位的上升支。' },
    { id: 'synA-s05', start: 455, end: 600, text: '这里要抓住全或无：同一根神经纤维上，刺激达到阈值就产生幅度相近的动作电位；继续加大强度，不会让单个动作电位更高。' },
    { id: 'synA-s06', start: 600, end: 720, text: '动作电位产生后，钠钾泵和钾离子外流等过程参与恢复；在兴奋部位与未兴奋部位之间形成局部电流，使兴奋向前传播。' },
    { id: 'synA-s07', start: 720, end: 850, text: '在体内，兴奋在反射弧中通常单向传递，主要是因为突触处的传递只能从突触前膜到突触后膜。' },
    { id: 'synA-s08', start: 850, end: 980, text: '下一个例子说明分级和总和：给神经元几个较弱的刺激，单独一个不达标，但短时间内连续出现或来自多个部位，就可能叠加到阈电位。' },
    { id: 'synA-s09', start: 980, end: 1100, text: '交感神经和副交感神经对同一器官的作用常常相反，比如运动时心率加快，安静时心率减慢。这不是说它们一个有益一个有害。' },
    { id: 'synA-s10', start: 1100, end: 1230, text: '（合成样课）最后留一个易错点：兴奋在离体神经纤维上可以双向传导，但反射弧里的传递不是双向的。' },
    { id: 'synA-s11', start: 1230, end: 1360, text: '还有同学问静息电位是否为钾离子平衡电位；基础课通常用钾外流解释静息电位，但不能把静息电位直接等同于钾平衡电位。' },
    { id: 'synA-s12', start: 1360, end: 1500, text: '请用自己的话复述：刺激、阈电位、动作电位和局部电流之间先后是什么关系。' },
  ],

  oldSummary: [
    '本节先用缩手反射说明反射弧五个环节缺一不可，再讲静息电位和动作电位的产生。',
    '静息时膜外正、膜内负，主要与钾离子外流有关；达到阈刺激后钠离子内流形成动作电位上升支。同一根神经纤维上动作电位的幅度具有全或无的特点。',
    '兴奋在离体神经纤维上可双向传导，在反射弧中因突触传递而通常单向。交感神经与副交感神经对心率的作用常常相反。',
    '（以上内容来自本文件的合成样课文本，不是任何真实课堂的转写。）',
  ].join('\n\n'),

  oldMindmap: {
    title: '神经调节基础',
    // Legacy v0.8 map: short nodes with relations, plus one deliberately long legacy label.
    // The long label is legal only because it predates the short-label rule and was never renamed.
    nodes: [
      { id: 'root', label: '神经调节基础', parent: null, relation: '' },
      { id: 'k1', label: '反射弧', parent: 'root', relation: '包括' },
      { id: 'legacy-long-1', label: '老师用缩手反射反复强调：感受器、传入神经、神经中枢、传出神经和效应器五个部分缺一不可，任何一环中断反射都不能完成', parent: 'root', relation: '包括' },
      { id: 'legacy-2', label: '兴奋的产生', parent: 'root', relation: '包括' },
      { id: 'legacy-3', label: '兴奋的传播', parent: 'root', relation: '包括' },
      { id: 'legacy-4', label: '自主神经调节', parent: 'root', relation: '包括' },
    ],
    // "unfamiliar" mark = pending review (待复习). k1 is also a formal map node;
    // k222 ("全或无") only exists in the formal map, proving marks survive there too.
    marks: {
      k1: { important: false, unfamiliar: true, at: t('2026-12-15T01:40:00.000Z') },
      'legacy-long-1': { important: true, unfamiliar: false, at: t('2026-12-15T01:41:00.000Z') },
      k222: { important: false, unfamiliar: true, at: t('2026-12-18T03:25:00.000Z') },
      k223: { important: true, unfamiliar: false, at: t('2026-12-18T03:26:00.000Z') },
    },
    updatedAt: t('2026-12-18T03:26:00.000Z'),
    status: 'done',
    error: null,
    trigger: 'synthetic-seed',
    model: 'synthetic/mock-model-v090',
    cursor: null,
    nextNodeSeq: 5,
    history: [],
  },

  // First (model-authored) formal review. Contains one deliberately wrong key point
  // (kp3) that a human corrects in manual edit #1. Structurally valid on purpose.
  modelReview: {
    conclusion: '神经调节以反射为基本方式，兴奋的产生与传导依赖膜电位变化；反射弧中兴奋经突触通常单向传递。',
    keyPoints: [
      { id: 'kp1', text: '反射的结构基础是反射弧，任一环节中断反射都不能完成', detailIds: ['d1'], evidenceIds: ['synA-s01', 'synA-s02'] },
      { id: 'kp2', text: '静息电位主要与K⁺外流有关，动作电位上升支由Na⁺内流形成', detailIds: ['d2'], evidenceIds: ['synA-s03', 'synA-s04', 'synA-s05'] },
      { id: 'kp3', text: '同一根神经纤维上动作电位的幅度随刺激增强而增大', detailIds: ['d2'], evidenceIds: ['synA-s05'] },
      { id: 'kp4', text: '反射弧中的兴奋传递通常是单向的，因为突触传递有方向性', detailIds: ['d4'], evidenceIds: ['synA-s07'] },
    ],
    comparisons: [
      { id: 'cmp1', left: '静息电位', right: '动作电位', dimension: '主要离子机制', difference: '静息时以K⁺外流为主；受阈刺激后Na⁺内流形成上升支', detailIds: ['d2'], evidenceIds: ['synA-s03', 'synA-s04'] },
      { id: 'cmp2', left: '交感神经', right: '副交感神经', dimension: '对心率的典型作用', difference: '交感神经使心率加快；副交感神经使心率减慢', detailIds: ['d3'], evidenceIds: ['synA-s09'] },
    ],
    examples: [
      { id: 'ex1', kind: 'example', text: '短时间连续给多个较弱刺激可能叠加达到阈电位，体现兴奋的总和。', detailIds: ['d2'], evidenceIds: ['synA-s08'] },
      { id: 'ex2', kind: 'pitfall', text: '易错：离体神经纤维上可双向传导，并不能推出反射弧内也能双向传递。', detailIds: ['d4'], evidenceIds: ['synA-s10'] },
    ],
    quiz: [
      { id: 'q1', question: '缩手反射中，兴奋从感受器到效应器的正确顺序是？', answer: '感受器→传入神经→神经中枢→传出神经→效应器', explanation: '反射弧包括感受器、传入神经、神经中枢、传出神经和效应器，兴奋沿此通路传递，任一环中断都不能完成反射。', detailIds: ['d1'], evidenceIds: ['synA-s02'] },
      { id: 'q2', question: '动作电位上升支形成时，主要是哪种离子跨膜流动？', answer: 'Na⁺内流', explanation: '足够强的刺激使电压门控钠通道开放，Na⁺内流，膜内电位迅速升高，形成动作电位上升支。', detailIds: ['d2'], evidenceIds: ['synA-s04'] },
      { id: 'q3', question: '在静息状态下，神经纤维膜电位的分布特点是？', answer: '外正内负', explanation: '安静时膜外为正、膜内为负，称为静息电位；主要与K⁺外流有关。', detailIds: ['d2'], evidenceIds: ['synA-s03'] },
      { id: 'q4', question: '体内反射弧中兴奋通常单向传递，主要与哪一结构有关？', answer: '突触', explanation: '突触前膜释放的递质作用于突触后膜，传递只能从突触前到突触后，因此反射弧内通常单向传递。', detailIds: ['d4'], evidenceIds: ['synA-s07'] },
    ],
    keywords: ['反射弧', '静息电位', '动作电位', '全或无', '阈电位', '局部电流', '突触', '单向传递'],
    details: [
      {
        id: 'd1', title: '反射弧：反射的结构基础',
        bodyMarkdown: '**反射弧**是完成反射的结构基础，通常由五个环节组成：\n\n1. 感受器\n2. 传入神经\n3. 神经中枢\n4. 传出神经\n5. 效应器\n\n兴奋沿“感受器 → 传入神经 → 神经中枢 → 传出神经 → 效应器”传递。五个环节中任何一个中断，反射都不能完成。\n\n> 小提示：缩手反射只是帮助理解的简化例子，正式答题时先写清结构基础，再写传导路径。',
        evidenceIds: ['synA-s01', 'synA-s02'],
      },
      {
        id: 'd2', title: '膜电位：从静息电位到动作电位',
        bodyMarkdown: '### 静息电位\n\n神经纤维在安静时膜外为正、膜内为负，称为**静息电位**。基础课通常强调它主要与 K⁺ 外流有关。\n\n### 动作电位的产生\n\n刺激达到阈值后，电压门控 Na⁺ 通道开放，Na⁺ 内流，膜电位迅速上升，形成动作电位的上升支。随后 K⁺ 外流等过程参与恢复。\n\n- **全或无**：同一根神经纤维上，动作电位的幅度不随刺激继续增强而增大。\n- **传导**：兴奋部位与未兴奋部位之间形成局部电流，使兴奋沿神经纤维传播。\n\n### 兴奋的总和\n\n单个阈下刺激通常不引起动作电位；但短时间内连续出现或来自多个部位的刺激，可以叠加到阈电位。\n\n> 注意：静息电位主要由 K⁺ 外流形成，但不能直接等同于 K⁺ 平衡电位。',
        evidenceIds: ['synA-s03', 'synA-s04', 'synA-s05', 'synA-s06', 'synA-s08', 'synA-s11', 'synA-s12'],
      },
      {
        id: 'd3', title: '自主神经对心脏的双重支配',
        bodyMarkdown: '自主神经系统包括交感神经和副交感神经。它们对同一器官的作用常常相反：\n\n- 交感神经兴奋时，心率加快；\n- 副交感神经兴奋时，心率减慢。\n\n这种“相反”是协调调节的表现，并不表示其中一个有益、另一个有害。答题时要注意题目问的是哪一种神经，不要把两种作用记反。\n\n（依据合成转写片段 s09 整理）',
        evidenceIds: ['synA-s09'],
      },
      {
        id: 'd4', title: '兴奋的传导与传递：离体和在体不一样',
        bodyMarkdown: '在**离体神经纤维**上，兴奋可以从受到刺激的部位向两侧传导，即双向传导；在**体内反射弧**中，兴奋通常单向传递。\n\n造成反射弧中单向传递的主要原因是**突触**：神经递质只能由突触前膜释放，作用于突触后膜上的受体。\n\n易错对比：\n\n- 离体神经纤维上：可双向传导；\n- 反射弧中：通常单向传递；\n- 两者并不矛盾，因为条件不同。',
        evidenceIds: ['synA-s07', 'synA-s10'],
      },
    ],
    uncertainties: [
      { id: 'u1', text: '转写里说静息电位“主要”由K⁺外流决定；课堂上没有展开钠钾泵的具体贡献。', detailIds: ['d2'], evidenceIds: ['synA-s03', 'synA-s11'] },
      { id: 'u2', text: '合成转写未给出总和的精确时间窗，复习时只掌握“短时间内多次或同时刺激可叠加”即可。', detailIds: ['d2'], evidenceIds: ['synA-s08'] },
    ],
    focusQuestions: [
      { id: 'fq1', text: '刺激达到什么条件才能触发动作电位？', detailIds: ['d2'], evidenceIds: ['synA-s05'] },
      { id: 'fq2', text: '为什么离体神经纤维能双向传导，而反射弧内通常单向？', detailIds: ['d4'], evidenceIds: ['synA-s07', 'synA-s10'] },
    ],
    emphasis: [
      { id: 'em1', text: '重点区分：全或无指同一神经纤维上动作电位的幅度，不是指动作电位的传播方向。', detailIds: ['d2'], evidenceIds: ['synA-s05', 'synA-s10'] },
      { id: 'em2', text: '静息电位主要由钾离子外流形成，但课堂提醒不要把静息电位直接等同于钾平衡电位。', detailIds: ['d2'], evidenceIds: ['synA-s03', 'synA-s11'] },
    ],
  },

  mapSkeleton: [
    { clientKey: 'root', parentKey: '', label: '神经调节基础', relation: '', detailIds: ['d1'] },
    { clientKey: 'k1', parentKey: 'root', label: '反射弧', relation: '包括', detailIds: ['d1'] },
    { clientKey: 'k11', parentKey: 'k1', label: '五个环节', relation: '分为', detailIds: ['d1'] },
    { clientKey: 'k2', parentKey: 'root', label: '膜电位', relation: '包括', detailIds: ['d2'] },
    { clientKey: 'k21', parentKey: 'k2', label: '静息电位', relation: '分为', detailIds: ['d2'] },
    { clientKey: 'k211', parentKey: 'k21', label: 'K⁺外流', relation: '导致', detailIds: ['d2'] },
    { clientKey: 'k22', parentKey: 'k2', label: '动作电位', relation: '分为', detailIds: ['d2'] },
    { clientKey: 'k221', parentKey: 'k22', label: 'Na⁺内流', relation: '导致', detailIds: ['d2'] },
    { clientKey: 'k222', parentKey: 'k22', label: '全或无', relation: '', detailIds: ['d2'] },
    { clientKey: 'k223', parentKey: 'k22', label: '阈刺激', relation: '前提', detailIds: ['d2'] },
    { clientKey: 'k3', parentKey: 'root', label: '兴奋传递', relation: '包括', detailIds: ['d4'] },
    { clientKey: 'k31', parentKey: 'k3', label: '突触', relation: '例如', detailIds: ['d4'] },
    { clientKey: 'k32', parentKey: 'k3', label: '单向传递', relation: '', detailIds: ['d4'] },
    { clientKey: 'k4', parentKey: 'root', label: '离体与在体', relation: '区别', detailIds: ['d4'] },
    { clientKey: 'k41', parentKey: 'k4', label: '离体双向传导', relation: '', detailIds: ['d4'] },
    { clientKey: 'k42', parentKey: 'k4', label: '在体单向传递', relation: '', detailIds: ['d4'] },
    { clientKey: 'k5', parentKey: 'root', label: '自主神经', relation: '包括', detailIds: ['d3'] },
    { clientKey: 'k51', parentKey: 'k5', label: '交感与副交感', relation: '分为', detailIds: ['d3'] },
  ],

  // Applied in order. Each edit appends a new immutable manual version snapshot.
  manualEdits: [
    {
      at: '2026-12-16T02:10:00.000Z', kind: 'review', targetId: 'kp3', field: 'text', label: '要点 · text',
      before: '同一根神经纤维上动作电位的幅度随刺激增强而增大',
      after: '同一根神经纤维上动作电位具有全或无的特点',
    },
    {
      at: '2026-12-17T11:45:00.000Z', kind: 'node', targetId: 'k11', field: 'label', label: '知识点标签',
      before: '五个环节',
      after: '五个环节（任缺不可）',
    },
    {
      at: '2026-12-18T03:20:00.000Z', kind: 'node', targetId: 'd2', field: 'detail', label: '知识点讲解',
      append: '\n\n**补充辨析：动作电位幅度 vs 刺激强度。** 同一根神经纤维一旦达到阈刺激，动作电位幅度即接近最大，继续增大刺激强度不会使它更高；阈上刺激可以增加动作电位的频率，而不是幅度。',
    },
  ],

  quizState: {
    q1: { attempts: 3, correctStreak: 3, mastered: true, lastResult: 'remembered', updatedAt: t('2026-12-19T02:00:00.000Z') },
    q2: { attempts: 2, correctStreak: 2, mastered: false, lastResult: 'remembered', updatedAt: t('2026-12-20T02:10:00.000Z') },
    q3: { attempts: 1, correctStreak: 0, mastered: false, lastResult: 'forgot', updatedAt: t('2026-12-20T02:12:00.000Z') },
  },

  glossary: [
    { id: 'gl-a-1', term: '静息电位', note: '膜外正、膜内负的安静膜电位；基础课强调主要由K⁺外流决定。', at: t('2026-12-15T02:05:00.000Z') },
    { id: 'gl-a-2', term: '动作电位', note: '细胞受阈刺激后产生的快速、可传播的膜电位变化；同一神经纤维上幅度具有全或无特点。', at: t('2026-12-15T02:06:00.000Z') },
    { id: 'gl-a-3', term: '局部电流', note: '兴奋部位与未兴奋部位之间因电位差形成的电流，可使兴奋沿神经纤维传导。', at: t('2026-12-15T02:07:00.000Z') },
    { id: 'gl-a-4', term: '阈电位', note: '能触发动作电位的临界膜电位水平。', at: t('2026-12-15T02:08:00.000Z') },
  ],
}

export default source
