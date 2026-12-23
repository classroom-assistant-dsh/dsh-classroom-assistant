window.__ModuleLoader__.load({
  id: 'dsh-classroom-assistant',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const C = {
      ink: '#162033',
      muted: '#5d6b80',
      faint: '#8793a6',
      line: '#d8e0ea',
      paper: '#f7f9fc',
      white: '#ffffff',
      teal: '#0f766e',
      tealDark: '#0b4f4a',
      tealSoft: '#e6f5f2',
      amber: '#b45309',
      amberSoft: '#fff7e6',
      red: '#b42318',
      redSoft: '#fff0ee',
      blue: '#2563eb',
    }

    const S = {
      launcher: {
        position: 'fixed', zIndex: 2147483000, top: 96, right: 18,
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '10px 15px', borderRadius: 999,
        border: '1px solid rgba(255,255,255,.22)',
        background: 'linear-gradient(135deg, #0f766e, #115e59)',
        color: '#fff', fontWeight: 650, fontSize: 14, lineHeight: '20px',
        fontFamily: 'system-ui, "Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
        boxShadow: '0 8px 26px rgba(15,118,110,.32)', cursor: 'pointer',
      },
      panel: {
        position: 'fixed', zIndex: 2147483000, top: 16, right: 16, bottom: 16,
        width: 'min(472px, calc(100vw - 24px))',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
        borderRadius: 18, border: '1px solid ' + C.line,
        background: C.paper, color: C.ink,
        boxShadow: '0 24px 70px rgba(15,23,42,.26), 0 4px 14px rgba(15,23,42,.12)',
        fontFamily: 'system-ui, "Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
        fontSize: 14, lineHeight: 1.65,
      },
      header: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        padding: '15px 16px 14px', color: '#fff',
        background: 'linear-gradient(135deg, #134e4a 0%, #0f766e 68%, #0d9488 100%)',
      },
      headerTitleRow: { display: 'flex', alignItems: 'center', gap: 8 },
      title: { fontSize: 17, fontWeight: 750, letterSpacing: '.3px' },
      headerActions: { display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 },
      mapButton: {
        border: '1px solid rgba(255,255,255,.35)', background: 'rgba(255,255,255,.14)',
        color: '#fff', borderRadius: 10, padding: '5px 9px', fontSize: 12, fontWeight: 650,
        cursor: 'pointer', lineHeight: '20px', whiteSpace: 'nowrap',
      },
      cloudPill: {
        fontSize: 11, padding: '1px 8px', borderRadius: 999,
        background: 'rgba(255,255,255,.16)', color: '#d9fffa', fontWeight: 600,
      },
      close: {
        width: 32, height: 32, borderRadius: 10, border: 'none', cursor: 'pointer',
        background: 'rgba(255,255,255,.12)', color: '#fff', fontSize: 17, lineHeight: '30px',
      },
      body: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 14px 8px' },
      card: {
        background: C.white, border: '1px solid ' + C.line, borderRadius: 14,
        padding: '13px 14px', marginBottom: 12, boxShadow: '0 1px 2px rgba(15,23,42,.03)',
      },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
      sectionTitle: { fontSize: 15, fontWeight: 730, color: C.ink, display: 'flex', alignItems: 'center', gap: 7 },
      sub: { fontSize: 12, color: C.muted },
      muted: { fontSize: 12, color: C.faint },
      button: {
        border: '1px solid ' + C.teal, background: C.teal, color: '#fff',
        borderRadius: 9, padding: '6px 12px', fontSize: 13, fontWeight: 650,
        cursor: 'pointer', lineHeight: '20px',
      },
      buttonGhost: {
        border: '1px solid ' + C.line, background: C.white, color: C.tealDark,
        borderRadius: 9, padding: '5px 10px', fontSize: 12, fontWeight: 600,
        cursor: 'pointer', lineHeight: '19px',
      },
      buttonDisabled: { opacity: 0.5, cursor: 'not-allowed' },
      buttonStop: {
        border: '1px solid ' + C.red, background: C.red, color: '#fff',
        borderRadius: 9, padding: '7px 14px', fontSize: 13.5, fontWeight: 700,
        cursor: 'pointer', lineHeight: '20px',
      },
      recordCard: {
        background: C.white, border: '1px solid ' + C.line, borderRadius: 14,
        padding: '12px 14px', marginBottom: 12, boxShadow: '0 1px 2px rgba(15,23,42,.04)',
      },
      meter: { display: 'flex', gap: 3, alignItems: 'center', height: 16 },
      meterBar: { width: 3, borderRadius: 2, background: C.teal, opacity: 0.65 },
      statusLine: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 5, fontSize: 12, color: C.muted },
      dot: { width: 8, height: 8, borderRadius: 99, flexShrink: 0, display: 'inline-block' },
      errorBox: {
        color: C.red, background: C.redSoft, border: '1px solid #ffd0ca',
        borderRadius: 9, padding: '8px 10px', marginTop: 9, fontSize: 12, whiteSpace: 'pre-wrap',
      },
      notice: {
        color: C.amber, background: C.amberSoft, border: '1px solid #fde3ad',
        borderRadius: 9, padding: '8px 10px', marginBottom: 10, fontSize: 12,
      },
      empty: {
        color: C.muted, background: '#f8fafc', border: '1px dashed ' + C.line,
        borderRadius: 10, padding: '13px 12px', marginTop: 10, fontSize: 13,
      },
      latest: {
        color: C.muted, background: '#f8fafc', borderRadius: 8, padding: '7px 9px',
        marginTop: 9, fontSize: 12, lineHeight: 1.55, wordBreak: 'break-word',
      },
      aiLabel: {
        color: C.teal, background: C.tealSoft, borderRadius: 6, padding: '1px 7px',
        fontWeight: 700, fontSize: 11, marginRight: 6,
      },
      markHeading: { fontSize: 15, fontWeight: 740, color: C.tealDark, marginTop: 13, marginBottom: 4 },
      markP: { margin: '3px 0', color: C.ink },
      markLi: { display: 'flex', gap: 7, margin: '4px 0', color: C.ink },
      markBullet: { color: C.teal, fontWeight: 800, minWidth: 8 },
      markCode: {
        fontFamily: 'ui-monospace, Consolas, monospace', background: '#edf3f8',
        padding: '1px 4px', borderRadius: 4, fontSize: 13,
      },
      qaCard: {
        background: C.white, border: '1px solid ' + C.line, borderRadius: 14,
        padding: '12px 13px 8px', marginBottom: 10,
      },
      qaHeading: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
      qaTurn: { marginTop: 9, display: 'flex', flexDirection: 'column' },
      userBubble: {
        alignSelf: 'flex-end', maxWidth: '88%', background: C.teal, color: '#fff',
        borderRadius: '13px 13px 4px 13px', padding: '8px 11px', fontSize: 13.5,
        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      },
      aiBubble: {
        alignSelf: 'flex-start', maxWidth: '96%', marginTop: 7,
        background: '#f3f8f7', border: '1px solid #d4ebe6', color: C.ink,
        borderRadius: '4px 13px 13px 13px', padding: '9px 12px', fontSize: 13.5,
        wordBreak: 'break-word',
      },
      thinking: { color: C.muted, fontStyle: 'italic' },
      form: {
        display: 'flex', alignItems: 'flex-end', gap: 9, padding: '10px 12px 12px',
        background: C.white, borderTop: '1px solid ' + C.line,
      },
      textarea: {
        flex: 1, resize: 'none', minHeight: 42, maxHeight: 114, overflowY: 'auto',
        border: '1px solid ' + C.line, borderRadius: 11, padding: '9px 11px',
        fontFamily: 'inherit', fontSize: 14, lineHeight: 1.55, color: C.ink,
        background: '#fbfdff', outlineColor: C.teal, boxSizing: 'border-box',
      },
      askButton: {
        border: '1px solid ' + C.teal, background: C.teal, color: '#fff',
        borderRadius: 11, padding: '10px 16px', fontSize: 14, fontWeight: 700,
        cursor: 'pointer', whiteSpace: 'nowrap', lineHeight: '20px',
      },
      footer: {
        padding: '0 13px 9px', color: C.faint, fontSize: 10.5, lineHeight: 1.45,
        background: C.white,
      },
    }

    function pad(n) { return String(n).padStart(2, '0') }
    function clock(ms) {
      if (!ms) return ''
      const d = new Date(ms)
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    }
    function shortClock(ms) {
      if (!ms) return ''
      const d = new Date(ms)
      return `${pad(d.getHours())}:${pad(d.getMinutes())}`
    }
    function durationLabel(seconds) {
      const s = Math.max(0, Math.round(Number(seconds) || 0))
      return `${Math.floor(s / 60)}:${pad(s % 60)}`
    }
    // Streaming linear interpolation to 16 kHz. AudioContext may run at 44.1/48 kHz on Windows.
    function createResampler(sourceRate, targetRate) {
      let buffer = new Float32Array(0)
      let position = 0
      const ratio = sourceRate / targetRate
      return {
        push(input) {
          if (!input || !input.length) return new Int16Array(0)
          const joined = new Float32Array(buffer.length + input.length)
          joined.set(buffer)
          joined.set(input, buffer.length)
          const out = []
          while (position + 1 < joined.length) {
            const i = Math.floor(position)
            const frac = position - i
            const sample = joined[i] + (joined[i + 1] - joined[i]) * frac
            const clamped = Math.max(-1, Math.min(1, sample))
            out.push(Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767))
            position += ratio
          }
          const keepFrom = Math.min(joined.length, Math.floor(position))
          buffer = joined.slice(keepFrom)
          position -= keepFrom
          return Int16Array.from(out)
        },
      }
    }
    function micErrorMessage(error) {
      const name = error && error.name
      if (name === 'NotAllowedError' || name === 'SecurityError') return '麦克风权限被拒绝或页面未允许录音。请在浏览器/DSH 地址栏的权限中允许麦克风后重试。'
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到可用麦克风，请检查默认录音设备。'
      if (name === 'NotReadableError' || name === 'TrackStartError') return '麦克风被其他程序占用或无法启动，请关闭占用麦克风的程序后重试。'
      if (name === 'OverconstrainedError') return '麦克风不支持当前录音参数，请更换默认输入设备。'
      return errorMessage(error)
    }
    function pcmToBase64(pcm) {
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      const step = 0x8000
      let binary = ''
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + step)))
      }
      return window.btoa(binary)
    }
    function errorMessage(error) {
      return error && error.message ? error.message : String(error || '未知错误')
    }
    function inline(text) {
      const input = String(text || '')
      const out = []
      const re = /\*\*([^*]+)\*\*|`([^`]+)`/g
      let last = 0
      let m
      while ((m = re.exec(input)) !== null) {
        if (m.index > last) out.push(input.slice(last, m.index))
        if (m[1] !== undefined) out.push(h('strong', { key: 'b' + m.index, style: { fontWeight: 750, color: C.ink } }, m[1]))
        else out.push(h('code', { key: 'c' + m.index, style: S.markCode }, m[2]))
        last = m.index + m[0].length
      }
      if (last < input.length) out.push(input.slice(last))
      return out
    }

    function Markdown({ text }) {
      if (!text) return null
      const lines = String(text).replace(/\r\n/g, '\n').split('\n')
      const out = []
      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]
        const line = raw.trim()
        if (!line) continue
        if (/^[-*_]{3,}$/.test(line)) {
          out.push(h('div', { key: i, style: { height: 1, background: C.line, margin: '8px 0' } }))
          continue
        }
        const heading = line.match(/^#{1,6}\s+(.+)$/)
        if (heading) {
          out.push(h('div', { key: i, style: S.markHeading }, inline(heading[1])))
          continue
        }
        const bullet = raw.match(/^\s*[-*•]\s+(.+)$/)
        if (bullet) {
          out.push(h('div', { key: i, style: S.markLi },
            h('span', { style: S.markBullet }, '•'),
            h('span', { style: { flex: 1 } }, inline(bullet[1])),
          ))
          continue
        }
        const numbered = raw.match(/^\s*\d+[.)、]\s+(.+)$/)
        if (numbered) {
          const no = raw.trim().match(/^\d+/)[0]
          out.push(h('div', { key: i, style: S.markLi },
            h('span', { style: { ...S.markBullet, minWidth: 18 } }, no + '.'),
            h('span', { style: { flex: 1 } }, inline(numbered[1])),
          ))
          continue
        }
        out.push(h('div', { key: i, style: S.markP }, inline(line)))
      }
      return h('div', { style: { marginTop: 8 } }, out)
    }

    function ClassroomAssistant() {
      const [open, setOpen] = useState(false)
      const [state, setState] = useState(null)
      const [connectionError, setConnectionError] = useState(null)
      const [notice, setNotice] = useState(null)
      const [question, setQuestion] = useState('')
      const [sending, setSending] = useState(false)
      const [updating, setUpdating] = useState(false)
      const [starting, setStarting] = useState(false)
      const [stopping, setStopping] = useState(false)
      const [now, setNow] = useState(Date.now())
      const scroller = useRef(null)
      const lastQaSignature = useRef('')
      const captureRef = useRef({})
      const pcmRef = useRef({ blocks: [], total: 0, resampler: null })
      const uploadQueueRef = useRef(Promise.resolve())
      const chunkSeqRef = useRef(0)
      const isRecording = Boolean(state && state.cloud && state.cloud.recording)

      useEffect(() => {
        if (!open && !isRecording) return undefined
        let alive = true
        let timer = null
        const load = async () => {
          try {
            const res = await fetch('/api/classroom/state', { credentials: 'same-origin', cache: 'no-store' })
            const data = await res.json().catch(() => null)
            if (!alive) return
            if (!res.ok || !data || !data.ok) {
              setConnectionError((data && data.error) ? data.error : `本机助教服务返回 HTTP ${res.status}`)
              return
            }
            setConnectionError(null)
            setState(prev => (prev && prev.rev === data.rev) ? prev : data)
          } catch (error) {
            if (alive) setConnectionError(errorMessage(error))
          }
        }
        void load()
        timer = setInterval(() => { void load() }, 1200)
        return () => { alive = false; clearInterval(timer) }
      }, [open, isRecording])

      useEffect(() => {
        if (!open && !isRecording) return undefined
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [open, isRecording])

      useEffect(() => () => { teardownAudio() }, [])

      const qa = (state && state.qa) || []
      const lastQa = qa.length ? qa[qa.length - 1] : null
      const qaSignature = lastQa ? `${lastQa.id}:${lastQa.status}` : ''
      useEffect(() => {
        if (!open) return
        if (lastQaSignature.current && qaSignature && lastQaSignature.current !== qaSignature) {
          const el = scroller.current
          if (el) window.requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }))
        }
        lastQaSignature.current = qaSignature
      }, [open, qaSignature])

      function teardownAudio() {
        const cap = captureRef.current || {}
        cap.armed = false
        if (cap.processor) {
          cap.processor.onaudioprocess = null
          try { cap.processor.disconnect() } catch (_) {}
        }
        try { if (cap.source) cap.source.disconnect() } catch (_) {}
        try { if (cap.sink) cap.sink.disconnect() } catch (_) {}
        if (cap.stream && cap.stream.getTracks) {
          for (const track of cap.stream.getTracks()) {
            try { track.stop() } catch (_) {}
          }
        }
        if (cap.ctx && cap.ctx.state !== 'closed') {
          try { void cap.ctx.close().catch(() => {}) } catch (_) {}
        }
        captureRef.current = {}
        pcmRef.current = { blocks: [], total: 0, resampler: null }
      }

      function enqueueChunk(pcm) {
        if (!pcm.length) return uploadQueueRef.current
        const chunkId = `mic-${Date.now()}-${++chunkSeqRef.current}`
        const pcmBase64 = pcmToBase64(pcm)
        uploadQueueRef.current = uploadQueueRef.current.then(async () => {
          let lastError = null
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const res = await fetch('/api/classroom/audio', {
                method: 'POST', credentials: 'same-origin', cache: 'no-store',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chunkId, pcmBase64 }),
              })
              const data = await res.json().catch(() => null)
              if (data && data.state) setState(data.state)
              if (res.ok && data && data.ok) { setNotice(null); return }
              lastError = new Error((data && data.error) || `语音识别服务返回 HTTP ${res.status}`)
              if (res.status >= 400 && res.status < 500) break
            } catch (error) { lastError = error }
            if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 700))
          }
          setNotice('有一段录音识别失败：' + errorMessage(lastError) + '。可以继续听课，但这一段不会进入笔记；若反复出现，请结束本堂并重新开始。')
        }).catch(error => { setNotice('音频上传队列异常：' + errorMessage(error)) })
        return uploadQueueRef.current
      }

      function flushCapture(final) {
        const acc = pcmRef.current
        const target = 16000 * 10
        if (!acc.total || !acc.resampler) return
        const take = final ? acc.total : Math.floor(acc.total / target) * target
        if (!take) return
        const all = new Int16Array(acc.total)
        let offset = 0
        for (const block of acc.blocks) { all.set(block, offset); offset += block.length }
        const chunk = all.slice(0, take)
        const rest = all.slice(take)
        acc.blocks = rest.length ? [rest] : []
        acc.total = rest.length
        if (chunk.length >= 160) void enqueueChunk(chunk)
      }

      async function startLecture() {
        if (starting || isRecording) return
        setNotice(null)
        setStarting(true)
        try {
          if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
            throw new Error('当前页面无法访问麦克风。请确认在电脑本机的 DSH 页面中打开，并通过 localhost 或 127.0.0.1 访问。')
          }
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          })
          const AC = window.AudioContext || window.webkitAudioContext
          if (!AC) { stream.getTracks().forEach(t => t.stop()); throw new Error('当前浏览器不支持 Web Audio 录音。') }
          const ctx = new AC({ sampleRate: 16000 })
          const resampler = createResampler(ctx.sampleRate, 16000)
          const source = ctx.createMediaStreamSource(stream)
          const processor = ctx.createScriptProcessor(4096, 1, 1)
          const sink = ctx.createGain()
          sink.gain.value = 0
          captureRef.current = { stream, ctx, source, processor, sink, resampler, armed: false }
          pcmRef.current = { blocks: [], total: 0, resampler }
          processor.onaudioprocess = event => {
            const cap = captureRef.current
            if (!cap.armed || !cap.processor) return
            const samples = event.inputBuffer.getChannelData(0)
            const pcm = cap.resampler.push(samples)
            if (pcm.length) { pcmRef.current.blocks.push(pcm); pcmRef.current.total += pcm.length }
            if (pcmRef.current.total >= 16000 * 10) flushCapture(false)
          }
          source.connect(processor)
          processor.connect(sink)
          sink.connect(ctx.destination)
          await ctx.resume()
          await post('/api/classroom/record/start')
          captureRef.current.armed = true
          setNow(Date.now())
        } catch (error) {
          teardownAudio()
          setNotice(micErrorMessage(error))
        } finally { setStarting(false) }
      }

      async function stopLecture() {
        if (stopping) return
        setStopping(true)
        setNotice(null)
        try {
          if (captureRef.current.armed) {
            captureRef.current.armed = false
            flushCapture(true)
          }
          teardownAudio()
          await uploadQueueRef.current
          await post('/api/classroom/record/stop')
        } catch (error) {
          teardownAudio()
          setNotice('结束录音时出错：' + errorMessage(error))
        } finally { setStopping(false) }
      }

      async function post(path, body) {
        setNotice(null)
        const res = await fetch(path, {
          method: 'POST', credentials: 'same-origin', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {}),
        })
        const data = await res.json().catch(() => null)
        if (data && data.state) setState(data.state)
        if (!res.ok || !data || data.ok === false) {
          throw new Error((data && data.error) || `本机助教服务返回 HTTP ${res.status}`)
        }
        return data
      }

      async function updateSummary() {
        if (updating) return
        setUpdating(true)
        try { await post('/api/classroom/summary') }
        catch (error) { setNotice(errorMessage(error)) }
        finally { setUpdating(false) }
      }

      async function submitQuestion(event) {
        if (event) event.preventDefault()
        const q = question.trim()
        if (!q || sending || (state && state.qaBusy) || !(state && state.meetily && state.meetily.chars > 0)) return
        setSending(true)
        try {
          await post('/api/classroom/ask', { question: q })
          setQuestion('')
        } catch (error) {
          setNotice(errorMessage(error))
        } finally {
          setSending(false)
        }
      }

      async function clearQA() {
        try { await post('/api/classroom/clear-qa') }
        catch (error) { setNotice(errorMessage(error)) }
      }

      async function openWorkspace() {
        setNotice(null)
        try { await post('/api/classroom/workspace/open', {}) }
        catch (error) { setNotice(errorMessage(error)) }
      }

      if (!open) {
        const elapsed = isRecording && state.cloud.startedAt
          ? durationLabel((Math.min(now, state.cloud.stoppedAt || now) - state.cloud.startedAt) / 1000)
          : ''
        return h('button', {
          type: 'button',
          style: { ...S.launcher, ...(isRecording ? { background: 'linear-gradient(135deg, #b91c1c, #dc2626)', boxShadow: '0 8px 26px rgba(220,38,38,.32)' } : {}) },
          title: '打开课堂工作区：按日期回看总结与导图，或开始新课堂',
          'aria-label': '打开课堂工作区，开始听课、看总结和思维导图',
          onClick: openWorkspace,
        },
          h('span', { style: { fontSize: 17, lineHeight: '18px' }, 'aria-hidden': true }, '✦'),
          h('span', null, isRecording ? `正在听课 ${elapsed} · 打开工作区` : '课堂助教'),
        )
      }

      const m = state ? state.meetily : null
      const summary = state ? state.summary : null
      const cloud = (state && state.cloud) || {}
      const cloudRecording = Boolean(cloud.recording)
      const cloudFinalizing = Boolean(cloud.finalizing || (m && m.finalizing))
      const summaryBusy = updating || Boolean(summary && summary.status === 'thinking')
      const transcripts = (m && m.transcript) || []
      const latestTranscript = transcripts.length ? transcripts[transcripts.length - 1] : null
      const hasTranscript = Boolean(m && m.chars > 0)
      const thinkingQA = Boolean((state && state.qaBusy) || sending)
      const elapsedSeconds = cloud.startedAt
        ? Math.max(0, (Math.min(now, cloud.stoppedAt || now) - cloud.startedAt) / 1000) : 0
      let statusLabel = '正在连接课堂助教…'
      let dotColor = C.amber
      if (connectionError) {
        statusLabel = '连接失败：' + connectionError
        dotColor = C.red
      } else if (state && m) {
        if (m.error) { statusLabel = m.error; dotColor = C.red }
        else if (cloudRecording) { statusLabel = '正在听课 · 麦克风录音由 DeepSeek 云端实时识别'; dotColor = '#dc2626' }
        else if (cloudFinalizing) { statusLabel = '录音已结束 · 正在等最后一段转写和笔记完成…'; dotColor = C.amber }
        else if (hasTranscript) { statusLabel = '本堂已结束 · 笔记和问答已保存在本机，可随时回看'; dotColor = '#64748b' }
        else { statusLabel = '点“开始听课”即可边录边转写，无需打开 Meetily'; dotColor = C.amber }
      }

      const children = []
      children.push(h('div', { key: 'header', style: S.header },
        h('div', null,
          h('div', { style: S.headerTitleRow },
            h('span', { style: { fontSize: 17 }, 'aria-hidden': true }, '✦'),
            h('span', { style: S.title }, '课堂助教'),
            h('span', { style: S.cloudPill }, 'DSH 云端'),
          ),
          h('div', { style: { fontSize: 11.5, marginTop: 2, color: 'rgba(236,254,255,.8)' } }, '边听 · 边看滚动笔记 · 随时问'),
        ),
        h('div', { style: S.headerActions },
          h('button', { type: 'button', style: S.mapButton, onClick: openWorkspace, title: '在独立窗口查看完整总结、互动思维导图和按日期保存的课堂', 'aria-label': '打开课堂工作区' }, '✦ 课堂工作区 ↗'),
          h('button', { type: 'button', style: S.close, onClick: () => setOpen(false), title: '收起课堂助教', 'aria-label': '收起课堂助教' }, '✕'),
        ),
      ))

      const bodyChildren = []
      if (connectionError) {
        bodyChildren.push(h('div', { key: 'conn', style: S.errorBox },
          '无法从 DSH 页面读取助教状态：' + connectionError + '\n如果持续失败，请尝试刷新页面或重启 DSH。'))
      }
      if (notice) bodyChildren.push(h('div', { key: 'notice', style: S.notice }, notice))

      const captureLive = Boolean(captureRef.current && captureRef.current.armed)
      const controlBusy = starting || stopping || cloudFinalizing
      const canStart = Boolean(state) && !starting && !cloudFinalizing && !connectionError
      bodyChildren.push(h('section', { key: 'recording', style: S.recordCard },
        h('div', { key: 'rec-top', style: S.row },
          h('div', { style: S.sectionTitle },
            h('span', { 'aria-hidden': true }, cloudRecording ? '🔴' : '🎙'),
            cloudRecording ? '正在听课' : '课堂录音',
          ),
          cloudRecording
            ? h('button', { type: 'button', style: { ...S.buttonStop, ...(stopping ? S.buttonDisabled : {}) }, disabled: stopping, onClick: stopLecture, title: '结束本堂录音并保存最后一段转写' }, stopping ? '正在保存…' : '结束并保存')
            : h('button', { type: 'button', style: { ...S.button, ...(canStart ? {} : S.buttonDisabled) }, disabled: !canStart, onClick: startLecture, title: '用当前麦克风开始实时转写' }, starting ? '正在连接…' : (cloudFinalizing ? '正在保存…' : '开始听课')),
        ),
        h('div', { key: 'rec-meta', style: { display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center', marginTop: 7, fontSize: 12.5, color: C.muted } },
          h('span', null, '已录 ' + durationLabel(elapsedSeconds)),
          h('span', null, '已识别 ' + durationLabel(cloud.audioSeconds || 0) + ' 音频'),
          h('span', null, 'ASR：DeepSeek 云端'),
        ),
        h('div', { key: 'rec-help', style: { fontSize: 12, color: C.muted, marginTop: 7, lineHeight: 1.6 } },
          cloudRecording
            ? '每约 10 秒识别一段、每约 2 分钟更新笔记，可随时提问。听课时请保持 DSH 窗口打开、网络和电源连接，勿锁屏或休眠。'
            : '无需打开 Meetily。点“开始听课”并允许麦克风后，音频会直接送到 DeepSeek 云端语音识别，再生成滚动笔记与答疑。',
        ),
        cloud && cloud.lastError ? h('div', { key: 'rec-err', style: S.errorBox }, '最近一段识别失败：' + cloud.lastError + '\n可继续听课；如持续失败请结束保存后重试。') : null,
        cloudRecording && !captureLive && !starting ? h('div', { key: 'rec-orphan', style: S.notice }, '当前页面没有在采集麦克风（可能在录音中刷新过页面）。请点“结束并保存”结束上一堂，再重新开始。') : null,
      ))

      const summaryParts = [
        h('div', { key: 'sumhead', style: S.row },
          h('div', { style: S.sectionTitle }, h('span', { 'aria-hidden': true }, '📝'), '滚动笔记'),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            summary && summary.updatedAt
              ? h('span', { style: S.muted }, '更新 ' + clock(summary.updatedAt))
              : h('span', { style: S.muted }, state && state.summaryIntervalSec ? `约每 ${Math.round(state.summaryIntervalSec / 60)} 分钟更新` : ''),
            h('button', {
              type: 'button', style: { ...S.button, ...(summaryBusy || !hasTranscript ? S.buttonDisabled : {}) },
              disabled: summaryBusy || !hasTranscript, onClick: updateSummary, title: '立即把目前转写整理成笔记',
            }, summaryBusy ? '整理中…' : (summary && summary.text ? '立即更新' : '立即总结')),
          ),
        ),
        h('div', { key: 'status', style: S.statusLine },
          h('span', { style: { ...S.dot, background: dotColor } }), h('span', { style: { color: m && m.error ? C.red : C.muted } }, statusLabel)),
      ]
      if (m && m.meetingId) {
        summaryParts.push(h('div', { key: 'meeting', style: { marginTop: 8, fontSize: 12.5, color: C.ink, fontWeight: 620, wordBreak: 'break-word' } },
          (m.title || '课堂记录') + (hasTranscript ? ` · ${m.chars} 字 · ${transcripts.length} 段` : '')))
      }
      if (latestTranscript && latestTranscript.text) {
        const snippet = latestTranscript.text.trim()
        summaryParts.push(h('div', { key: 'latest', style: S.latest },
          h('span', { style: { color: C.tealDark, fontWeight: 650 } }, m && m.recordingActive ? '最新听到：' : '最近一段：'),
          snippet.length > 130 ? snippet.slice(0, 130) + '…' : snippet,
        ))
      }
      if (summary && summary.error) {
        summaryParts.push(h('div', { key: 'sumerr', style: S.errorBox }, '笔记生成失败：' + summary.error + '\n可以点“' + (summary.text ? '立即更新' : '立即总结') + '”重试。'))
      }
      if (summary && summary.status === 'thinking') {
        summaryParts.push(h('div', { key: 'thinking', style: { ...S.empty, color: C.tealDark, background: C.tealSoft, borderStyle: 'solid', borderColor: '#bfe5de' } },
          summary.text ? '正在结合最新转写更新笔记，先看上一版…' : '正在整理课堂笔记，请稍等…'))
      }
      if (summary && summary.text) {
        summaryParts.push(h('div', { key: 'summary-body' }, h(Markdown, { text: summary.text })))
      } else if (!summaryBusy) {
        summaryParts.push(h('div', { key: 'empty', style: S.empty },
          connectionError ? '恢复连接后，这里会显示课堂笔记。'
            : hasTranscript ? '已有最近一次课堂的转写。点“立即更新”可以先看最新笔记；开始新听课后会自动滚动更新。'
              : '点上面的“开始听课”；收到第一段云端中文转写后，这里会生成滚动笔记，也可随时点“立即总结”。'))
      }
      bodyChildren.push(h('section', { key: 'summary', style: S.card }, summaryParts))

      const qaChildren = [
        h('div', { key: 'qa-head', style: S.qaHeading },
          h('div', { style: S.sectionTitle }, h('span', { 'aria-hidden': true }, '💬'), '随时提问'),
          qa.length ? h('button', {
            type: 'button', style: { ...S.buttonGhost, ...(thinkingQA ? S.buttonDisabled : {}) },
            disabled: thinkingQA, onClick: clearQA, title: '清空当前课程的问答记录',
          }, '清空问答') : null,
        ),
      ]
      if (!qa.length) {
        qaChildren.push(h('div', { key: 'qa-empty', style: { color: C.muted, fontSize: 13, marginTop: 6, lineHeight: 1.6 } },
          '哪里没听懂就问我。回答会优先对照当前课堂转写；老师还没讲到的，会明确告诉您。'))
      }
      for (const turn of qa) {
        const ai = []
        if (turn.status === 'thinking') {
          ai.push(h('span', { key: 'think', style: S.thinking }, '正在对照当前课堂转写，组织回答…'))
        } else if (turn.status === 'done' && turn.answer) {
          ai.push(h('span', { key: 'label', style: S.aiLabel }, '助教'))
          ai.push(h('div', { key: 'answer' }, h(Markdown, { text: turn.answer })))
        } else {
          ai.push(h('span', { key: 'label', style: { ...S.aiLabel, color: C.red, background: C.redSoft } }, '未完成'))
          ai.push(h('div', { key: 'err', style: { color: C.red } }, turn.error || '回答失败，请重新提问。'))
        }
        qaChildren.push(h('div', { key: turn.id, style: S.qaTurn },
          h('div', { style: S.userBubble }, turn.question),
          h('div', { style: S.aiBubble }, ai),
        ))
      }
      bodyChildren.push(h('section', { key: 'qa', style: S.qaCard }, qaChildren))
      children.push(h('div', { key: 'body', ref: scroller, style: S.body }, bodyChildren))

      children.push(h('form', { key: 'form', style: S.form, onSubmit: submitQuestion },
        h('textarea', {
          style: S.textarea, rows: 1, value: question, maxLength: 4000,
          placeholder: hasTranscript ? '例如：刚才说的××是什么意思？' : (cloudRecording ? '正在听，等第一段云端转写（约 10 秒）…' : '开始听课后，收到第一段转写即可提问…'),
          'aria-label': '向课堂助教提问',
          onChange: e => setQuestion(e.target.value),
          onKeyDown: e => {
            if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent && e.nativeEvent.isComposing)) {
              e.preventDefault()
              void submitQuestion()
            }
          },
        }),
        h('button', {
          type: 'submit', style: { ...S.askButton, ...((thinkingQA || !hasTranscript || !question.trim()) ? S.buttonDisabled : {}) },
          disabled: thinkingQA || !hasTranscript || !question.trim(),
        }, thinkingQA ? '思考中…' : '提问'),
      ))
      const modelLabel = state && state.model ? `${state.model.provider} / ${state.model.model}` : 'DSH 云端模型'
      children.push(h('div', { key: 'footer', style: S.footer },
        `麦克风音频会发送给 DeepSeek 云端语音识别；转写会发送给 ${modelLabel} 用于总结与答疑。思维导图只把新增转写交给本机 Ollama 小模型增量整理，不送云端模型重画；原始音频不落盘。笔记仅供辅助理解，请以老师原话和教材为准。`))

      return h('aside', { role: 'dialog', 'aria-label': '课堂助教', style: S.panel }, children)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'classroom-assistant-overlay',
          order: 650,
        }, ClassroomAssistant)), 'classroom-assistant.overlay')
      },
    }
  },
})
