// 语言打磨面板 · 浏览器半边
// 视觉走《设计规范/审美偏好.md》的奶白香槟金：浅色为底，金色只做强调，
// 所有样式集中在注入的 <style> 里（class + hover + transition），不用满屏 inline style。
// 数据与交互逻辑与上一版一致。
window.__ModuleLoader__.load({
  id: '@local/dsh-text-polish',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const PANEL = 'text-polish'
    const BASE = '/text-polish'
    const STYLE_ID = 'text-polish-style'

    const SCENES = ['自动判断', '发给领导（请示）', '发给领导（同步）', '发给同事', '群里通知']

    const COPY = {
      zh: {
        title: '语言打磨',
        subtitle: '粘一段要发出去的话',
        placeholder: '把要发出去的那段话粘进来。粘贴后会自动开始打磨（可在上面关掉）。',
        polish: '打磨',
        polishing: '打磨中…',
        auto: '粘贴即打磨',
        scene: '场景',
        copy: '复制',
        copied: '已复制',
        rerun: '重出一版',
        current: '当前这一版',
        shorter: '更短一版',
        changes: '改了什么',
        notes: '提醒',
        feedback: '哪句还不对？',
        feedbackPlaceholder: '比如说：别写「请示」，直接说我要什么',
        submitFeedback: '记下这条反馈',
        submitted: '已记下',
        brief: '期望 / 背景（选填）',
        briefPlaceholder: '想怎么改，或者交代前因、对方是谁、为什么发。只用来理解语境，不会写进成稿。',
        briefOnRecord: '本轮补充',
        continuePolish: '按这条意见再改一版',
        history: '每一轮记录',
        empty: '还没有记录',
        emptyHint: '粘一段话进来，第一版就会出现在这里。',
        rules: '规则库',
        rulesClose: '收起规则',
        refresh: '刷新',
        failed: '出错了',
        noModel: '没有默认模型，先去设置里选一个',
        noRules: '规则库读不到，先去装 text-polish skill',
        pending: '条反馈未吸收',
        pendingHint: '去会话里说「沉淀一下反馈」，规则库就会更新，面板下一次就生效',
        origin: '原文',
        elapsed: '耗时',
        feedbackCount: '这条收到',
        feedbackList: '收到的反馈',
        rulesVersion: '规则',
        records: '轮',
        judge: '判断',
        absorbed: '已吸收',
      },
      en: {
        title: 'Text Polish',
        subtitle: 'Paste a message you are about to send',
        placeholder: 'Paste the message here. It starts polishing automatically (toggle above).',
        polish: 'Polish',
        polishing: 'Polishing…',
        auto: 'Auto on paste',
        scene: 'Scene',
        copy: 'Copy',
        copied: 'Copied',
        rerun: 'Regenerate',
        current: 'Current version',
        shorter: 'Shorter version',
        changes: 'What changed',
        notes: 'Heads-up',
        feedback: 'Which line is still off?',
        feedbackPlaceholder: 'e.g. drop the word "request", just say what I need',
        submitFeedback: 'Save feedback',
        submitted: 'Saved',
        brief: 'Expectation / context (optional)',
        briefPlaceholder:
          'How you want it changed, or the backstory — who it is for, why now. Context only, never pasted into the result.',
        briefOnRecord: 'Brief for this round',
        continuePolish: 'Revise with this note',
        history: 'Rounds',
        empty: 'Nothing yet',
        emptyHint: 'Paste a message and the first version shows up here.',
        rules: 'Rulebook',
        rulesClose: 'Hide rulebook',
        refresh: 'Refresh',
        failed: 'Failed',
        noModel: 'No default model — pick one in Settings',
        noRules: 'Rulebook not found — install the text-polish skill',
        pending: 'feedback waiting',
        pendingHint: 'Ask in a session to fold them into the rulebook; this panel picks it up next round',
        origin: 'Original',
        elapsed: 'took',
        feedbackCount: 'received',
        feedbackList: 'Feedback',
        rulesVersion: 'rules',
        records: 'rounds',
        judge: 'Scene',
        absorbed: 'absorbed',
      },
    }

    let lang = /^en\b/i.test(navigator.language) ? 'en' : 'zh'
    const tr = () => COPY[lang] || COPY.zh

    // ---------- 模块级 store ----------
    const store = { status: null, rules: null, records: [], error: null, loading: true }
    const subs = new Set()

    function emit() {
      for (const fn of Array.from(subs)) {
        try {
          fn()
        } catch (err) {
          console.error('[text-polish] subscriber failed', err)
        }
      }
    }

    function useStore() {
      const [, force] = React.useReducer((n) => n + 1, 0)
      React.useEffect(() => {
        subs.add(force)
        return () => subs.delete(force)
      }, [])
      return store
    }

    // ---------- 取数 ----------
    async function getJson(path) {
      const res = await fetch(`${BASE}${path}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`)
      return data
    }

    async function postJson(path, body) {
      const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`)
      return data
    }

    async function loadStatus() {
      try {
        store.status = await getJson('/state')
        store.error = null
      } catch (err) {
        store.error = String((err && err.message) || err)
      } finally {
        store.loading = false
        emit()
      }
    }

    async function loadHistory() {
      try {
        const data = await getJson('/history?limit=30')
        store.records = Array.isArray(data.records) ? data.records : []
      } catch (err) {
        store.error = String((err && err.message) || err)
      }
      emit()
    }

    async function loadRules() {
      try {
        store.rules = await getJson('/rules')
      } catch (err) {
        store.rules = { ready: false, text: String((err && err.message) || err) }
      }
      emit()
    }

    function refreshAll() {
      loadStatus()
      loadHistory()
    }

    // ---------- 样式：奶白香槟金 ----------
    const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace'

    const CSS = `
.tp-root{--tp-bg:#fbfaf7;--tp-surface:#fff;--tp-surface-alt:#f5f3ee;--tp-line:#e7e2d6;--tp-line-strong:#d6cdb9;--tp-ink:#241f19;--tp-ink-muted:#5f584c;--tp-accent:#b08d57;--tp-accent-text:#7d5f24;--tp-accent-soft:#f7f2e6;--tp-warn:#7a4f18;--tp-warn-bg:#fbf1de;--tp-danger:#a23b2e;--tp-danger-bg:#fbede9;--tp-mono:${MONO};color-scheme:light;height:100%;display:flex;flex-direction:column;background:var(--tp-bg);color:var(--tp-ink);font-family:-apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;font-size:14px;-webkit-font-smoothing:antialiased}
.tp-head{display:flex;align-items:center;gap:10px;padding:18px 32px 16px;border-bottom:1px solid var(--tp-line);background:var(--tp-bg);flex-wrap:wrap}
.tp-title{font-size:16.5px;font-weight:650;letter-spacing:.3px;color:var(--tp-ink)}
.tp-grow{flex:1}
.tp-scroll{flex:1;overflow-y:auto;padding:26px 32px 48px;background:var(--tp-bg)}
.tp-scroll::-webkit-scrollbar{width:10px}
.tp-scroll::-webkit-scrollbar-thumb{background:var(--tp-line-strong);border-radius:5px;border:3px solid var(--tp-bg)}
.tp-wrap{max-width:840px;margin:0 auto}
.tp-card{background:var(--tp-surface);border:1px solid var(--tp-line);border-radius:16px;box-shadow:0 1px 2px rgba(90,74,48,.05);padding:22px 24px;transition:border-color .18s ease,box-shadow .18s ease}
.tp-card:hover{border-color:var(--tp-line-strong);box-shadow:0 4px 14px rgba(90,74,48,.09)}
.tp-card--pick{border-color:var(--tp-accent);box-shadow:0 6px 22px rgba(176,141,87,.18);position:relative}
.tp-card--pick:hover{border-color:var(--tp-accent);box-shadow:0 6px 22px rgba(176,141,87,.18)}
.tp-card--pick:before{content:"";position:absolute;left:0;top:18px;bottom:18px;width:3px;border-radius:0 3px 3px 0;background:linear-gradient(180deg,var(--tp-accent),var(--tp-accent-text))}
.tp-label{font-size:11px;font-weight:500;letter-spacing:.8px;color:var(--tp-ink-muted);line-height:20px}
.tp-slabel{display:flex;align-items:center;gap:8px;margin-top:16px}
.tp-slabel-t{font-size:11px;font-weight:650;letter-spacing:1px;color:var(--tp-accent-text);text-transform:uppercase}
.tp-chip{display:inline-flex;align-items:center;font-size:11px;line-height:20px;padding:0 9px;border-radius:6px;border:1px solid var(--tp-line);background:var(--tp-surface-alt);color:var(--tp-ink-muted);white-space:nowrap}
.tp-chip--brand{background:var(--tp-accent-soft);border-color:var(--tp-line-strong);color:var(--tp-accent-text)}
.tp-btn{font-size:13px;font-weight:650;letter-spacing:.3px;padding:9px 20px;border-radius:10px;border:1px solid transparent;background:linear-gradient(135deg,#b8914c,#96702f);color:#fff;cursor:pointer;box-shadow:0 2px 8px rgba(150,112,47,.26);transition:filter .15s ease,box-shadow .15s ease}
.tp-btn:hover:enabled{filter:brightness(1.06);box-shadow:0 4px 14px rgba(165,129,63,.34)}
.tp-btn:disabled{background:var(--tp-surface-alt);border-color:var(--tp-line);color:var(--tp-ink-muted);box-shadow:none;cursor:not-allowed;filter:none}
.tp-ghost{font-size:12px;padding:5px 13px;border-radius:9px;border:1px solid var(--tp-line);background:var(--tp-surface);color:var(--tp-ink-muted);cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.tp-ghost:hover:enabled{background:var(--tp-accent-soft);border-color:var(--tp-accent);color:var(--tp-accent-text)}
.tp-ghost:disabled{opacity:.45;cursor:not-allowed}
.tp-mini{font-size:12px;padding:3px 10px;border-radius:6px;border:1px solid var(--tp-line);background:var(--tp-surface-alt);color:var(--tp-ink-muted);cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.tp-mini:hover:enabled{background:var(--tp-accent-soft);border-color:var(--tp-accent);color:var(--tp-accent-text)}
.tp-mini:disabled{opacity:.5;cursor:not-allowed}
.tp-input{width:100%;box-sizing:border-box;resize:vertical;padding:10px 13px;border-radius:10px;border:1px solid var(--tp-line);background:var(--tp-surface-alt);color:var(--tp-ink);font-family:inherit;font-size:13.5px;line-height:1.8;outline:none;transition:border-color .15s,box-shadow .15s}
.tp-input:focus{border-color:var(--tp-accent);box-shadow:0 0 0 3px rgba(176,141,87,.12)}
.tp-input::placeholder{color:var(--tp-ink-muted);opacity:.8}
.tp-check{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--tp-ink-muted);cursor:pointer;user-select:none}
.tp-check input{appearance:none;-webkit-appearance:none;position:relative;width:17px;height:17px;margin:0;border-radius:5px;border:1.5px solid var(--tp-line-strong);background:#fff;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s}
.tp-check input:hover{border-color:var(--tp-accent);box-shadow:0 0 0 3px rgba(176,141,87,.12)}
.tp-check input:checked{background:linear-gradient(135deg,#b8914c,#96702f);border-color:transparent}
.tp-check input:checked:after{content:"";position:absolute;left:5px;top:2px;width:4px;height:8px;border:solid #fff;border-width:0 1.8px 1.8px 0;transform:rotate(45deg)}
.tp-check input:focus-visible{outline:2px solid var(--tp-accent);outline-offset:2px}
.tp-scenerow{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:13px}
.tp-scene{font-size:11.5px;line-height:22px;padding:0 10px;border-radius:6px;border:1px solid var(--tp-line);background:var(--tp-surface);color:var(--tp-ink-muted);cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.tp-scene:hover{border-color:var(--tp-accent);color:var(--tp-accent-text)}
.tp-scene.on{background:var(--tp-accent-soft);border-color:var(--tp-accent);color:var(--tp-accent-text);font-weight:650}
.tp-count{font-size:11.5px;color:var(--tp-ink-muted);font-variant-numeric:tabular-nums}
.tp-prose{margin-top:8px;font-size:13.5px;line-height:1.74;white-space:pre-wrap;word-break:break-word;color:var(--tp-ink)}
.tp-list{list-style:none;margin:8px 0 0;padding:0}
.tp-list li{position:relative;padding-left:16px;margin-top:4px;font-size:13px;line-height:1.8;color:var(--tp-ink-muted)}
.tp-list li:before{content:"";position:absolute;left:3px;top:11px;width:4px;height:4px;border-radius:50%;background:var(--tp-line-strong)}
.tp-note{margin-top:13px;padding:11px 15px;border-radius:10px;border-left:3px solid var(--tp-warn);background:var(--tp-warn-bg);color:var(--tp-warn)}
.tp-note-h{font-size:11px;font-weight:650;letter-spacing:1px;margin-bottom:3px;opacity:.9}
.tp-note-b{font-size:12px;line-height:1.72}
.tp-fold{margin-top:13px}
.tp-fold>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;font-size:12px;color:var(--tp-accent-text);transition:color .15s}
.tp-fold>summary::-webkit-details-marker{display:none}
.tp-fold>summary:hover{color:var(--tp-accent)}
.tp-old{margin-top:13px;border:1px solid var(--tp-line);border-radius:16px;background:var(--tp-surface);padding:2px 22px;transition:border-color .18s,box-shadow .18s}
.tp-old:hover{border-color:var(--tp-line-strong);box-shadow:0 4px 14px rgba(90,74,48,.09)}
.tp-old>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:9px;padding:13px 0}
.tp-old>summary::-webkit-details-marker{display:none}
.tp-ts{font-family:var(--tp-mono);font-size:11.5px;color:var(--tp-accent-text);opacity:.8;font-variant-numeric:tabular-nums}
.tp-snip{font-size:12px;color:var(--tp-ink-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.tp-err{margin-top:13px;padding:11px 15px;border-radius:10px;border-left:3px solid var(--tp-danger);background:var(--tp-danger-bg);color:var(--tp-danger);font-size:12px;line-height:1.72}
.tp-code{margin:8px 0 0;max-height:320px;overflow:auto;padding:11px 14px;border-radius:10px;border:1px solid var(--tp-line);background:var(--tp-surface-alt);color:var(--tp-ink);font-family:var(--tp-mono);font-size:11.5px;line-height:1.75;white-space:pre-wrap}
.tp-path{font-family:var(--tp-mono);font-size:11px;color:var(--tp-ink-muted);word-break:break-all}
.tp-foot{display:flex;align-items:center;gap:10px;padding:13px 32px;border-top:1px solid var(--tp-line);background:var(--tp-bg);font-size:11px;color:var(--tp-ink-muted);flex-wrap:wrap}
.tp-stat{display:flex;flex-wrap:wrap;align-items:baseline;font-size:11.5px;color:var(--tp-ink-muted)}
.tp-stat>span+span:before{content:"·";margin:0 9px;color:var(--tp-line-strong)}
.tp-stat b{color:var(--tp-ink);font-weight:650;font-variant-numeric:tabular-nums;margin-left:5px}
.tp-empty{padding:48px 0;text-align:center}
.tp-empty-t{font-size:15px;font-weight:650;margin-bottom:8px;color:var(--tp-ink)}
.tp-empty-s{font-size:12.5px;line-height:1.9;color:var(--tp-ink-muted);max-width:420px;margin:0 auto}
.tp-busy{margin-top:13px;font-size:12px;color:var(--tp-ink-muted)}
.tp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.tp-mt13{margin-top:13px}
.tp-mt16{margin-top:16px}
.tp-stack{display:flex;flex-direction:column;gap:16px}
.tp-tight{margin-top:10px}
.tp-root button:focus-visible,.tp-root summary:focus-visible,.tp-root input:focus-visible,.tp-root textarea:focus-visible{outline:2px solid var(--tp-accent);outline-offset:2px}
`

    let styleInjected = false
    function injectStyle() {
      if (styleInjected && typeof document !== 'undefined' && document.getElementById(STYLE_ID)) return
      if (typeof document === 'undefined') return
      let el = document.getElementById(STYLE_ID)
      if (!el) {
        el = document.createElement('style')
        el.id = STYLE_ID
        document.head.appendChild(el)
      }
      el.textContent = CSS
      styleInjected = true
    }

    // ---------- 小组件 ----------
    function chip(text, tone) {
      const cls = tone === 'brand' ? 'tp-chip tp-chip--brand' : 'tp-chip'
      return h('span', { className: cls }, text)
    }

    function CopyButton(props) {
      const [done, setDone] = React.useState(false)
      return h(
        'button',
        {
          type: 'button',
          className: 'tp-mini',
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(props.text)
              setDone(true)
              setTimeout(() => setDone(false), 1400)
            } catch {
              /* 剪贴板不可用就不提示 */
            }
          },
        },
        done ? tr().copied : tr().copy,
      )
    }

    function RerunButton(props) {
      return h(
        'button',
        {
          type: 'button',
          className: 'tp-mini',
          disabled: Boolean(props.disabled),
          title: '同一段原文、同一个场景，让模型重新出一版',
          onClick: () => {
            if (!props.disabled) props.onClick()
          },
        },
        props.label,
      )
    }

    function prose(text) {
      return h('div', { className: 'tp-prose' }, String(text || ''))
    }

    function sectionLabel(text, right) {
      return h(
        'div',
        { className: 'tp-slabel' },
        h('span', { className: 'tp-slabel-t' }, text),
        h('span', { className: 'tp-grow' }),
        right || null,
      )
    }

    function FeedbackRow(props) {
      const record = props.record
      const onSaved = props.onSaved
      const [note, setNote] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [done, setDone] = React.useState(false)
      const [err, setErr] = React.useState(null)

      async function submit() {
        if (!note.trim() || busy) return
        setBusy(true)
        setErr(null)
        try {
          await postJson('/feedback', {
            sessionId: record.id,
            scene: record.scene,
            note: note.trim(),
          })
          setNote('')
          setDone(true)
          if (onSaved) onSaved()
        } catch (e) {
          setErr(String((e && e.message) || e))
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'tp-mt13' },
        sectionLabel(tr().feedback, done ? chip(tr().submitted, 'brand') : null),
        h('textarea', {
          className: 'tp-input tp-tight',
          value: note,
          onChange: (e) => {
            setNote(e.target.value)
            setDone(false)
          },
          placeholder: tr().feedbackPlaceholder,
          rows: 2,
          style: { fontSize: '12.5px' },
        }),
        err ? h('div', { className: 'tp-err' }, err) : null,
        h(
          'div',
          { className: 'tp-row tp-tight' },
          h(
            'button',
            {
              type: 'button',
              className: 'tp-ghost',
              disabled: !note.trim() || busy,
              onClick: submit,
            },
            busy ? tr().polishing : tr().submitFeedback,
          ),
        ),
      )
    }

    function RecordCard(props) {
      const record = props.record
      const expanded = props.expanded
      const c = tr()
      const feedbackList = Array.isArray(record.feedback) ? record.feedback : []

      const headRight = h(
        'div',
        { className: 'tp-row' },
        record.detected ? chip(`${c.judge}：${record.detected}`, 'brand') : null,
        expanded && props.onRerun
          ? h(RerunButton, {
              label: c.rerun,
              disabled: Boolean(props.busy),
              onClick: () => props.onRerun(record),
            })
          : null,
        expanded ? h(CopyButton, { text: record.output }) : null,
      )

      const body = h(
        React.Fragment,
        null,
        sectionLabel(expanded ? c.current : c.origin, headRight),
        expanded ? prose(record.output) : null,

        Array.isArray(record.changes) && record.changes.length
          ? h(
              React.Fragment,
              null,
              sectionLabel(c.changes),
              h(
                'ul',
                { className: 'tp-list' },
                record.changes.map((item, i) => h('li', { key: `ch-${i}` }, item)),
              ),
            )
          : null,

        record.shorter
          ? h(
              'details',
              { className: 'tp-fold' },
              h('summary', null, `${c.shorter} · ${record.shorter.length} 字`),
              prose(record.shorter),
              h('div', { className: 'tp-tight' }, h(CopyButton, { text: record.shorter })),
            )
          : null,

        record.notes
          ? h(
              'div',
              { className: 'tp-note' },
              h('div', { className: 'tp-note-h' }, c.notes),
              h('div', { className: 'tp-note-b' }, record.notes),
            )
          : null,

        h('div', { className: 'tp-mt16' }, sectionLabel(c.origin), prose(record.input)),

        record.brief
          ? h(
              'div',
              { className: 'tp-mt13' },
              sectionLabel(c.briefOnRecord),
              h('div', { className: 'tp-prose', style: { fontSize: '12.5px', color: 'var(--tp-ink-muted)' } }, record.brief),
            )
          : null,

        feedbackList.length
          ? h(
              'div',
              { className: 'tp-mt13' },
              h('div', { className: 'tp-label' }, `${c.feedbackList} · ${feedbackList.length}`),
              h(
                'ul',
                { className: 'tp-list' },
                feedbackList.map((fb, i) =>
                  h('li', { key: `fb-${i}` }, `${fb.note}${fb.absorbedAt ? `（${c.absorbed}）` : ''}`),
                ),
              ),
            )
          : null,

        expanded ? h(FeedbackRow, { record, onSaved: () => loadHistory() }) : null,
      )

      if (!expanded) {
        return h(
          'details',
          { className: 'tp-old' },
          h(
            'summary',
            null,
            h('span', { className: 'tp-ts' }, record.ts || ''),
            chip(record.scene || '—'),
            h(
              'span',
              { className: 'tp-snip' },
              String(record.output || '').replace(/\s+/g, ' ').slice(0, 40),
            ),
          ),
          body,
        )
      }

      return h('section', { className: 'tp-card tp-card--pick' }, body)
    }

    // ---------- 面板 ----------
    function Panel() {
      const snap = useStore()
      const c = tr()
      const [draft, setDraft] = React.useState('')
      const [brief, setBrief] = React.useState('')
      const [scene, setScene] = React.useState(SCENES[0])
      const [auto, setAuto] = React.useState(true)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [showRules, setShowRules] = React.useState(false)
      const scroller = React.useRef(null)

      const status = snap.status
      const records = snap.records || []
      const pending = status ? status.feedbackPending : 0

      React.useEffect(() => {
        injectStyle()
        refreshAll()
      }, [])

      React.useEffect(() => {
        if (!busy && scroller.current && records.length) {
          try {
            scroller.current.scrollTop = 0
          } catch {
            /* ignore */
          }
        }
      }, [busy, records.length])

      async function run(text, extra) {
        const value = String(text || '').trim()
        if (!value || busy) return
        setBusy(true)
        setError(null)
        try {
          await postJson('/polish', {
            text: value,
            scene: (extra && extra.scene) || scene,
            instruction: (extra && extra.instruction) || '',
            prevOutput: (extra && extra.prevOutput) || '',
            brief: extra && typeof extra.brief === 'string' ? extra.brief.trim() : brief.trim(),
          })
          await loadHistory()
          loadStatus()
        } catch (err) {
          setError(String((err && err.message) || err))
        } finally {
          setBusy(false)
        }
      }

      function rerun(record) {
        if (!record || !record.input) return
        run(record.input, {
          scene: record.scene || scene,
          brief: String(record.brief || ''),
        })
      }

      function onPaste(event) {
        if (!auto) return
        const pasted = String((event.clipboardData && event.clipboardData.getData('text')) || '')
        if (pasted.trim().length < 20) return
        if (draft.trim().length > 0) return
        setTimeout(() => run(pasted), 30)
      }

      const ready = status && status.ready && status.provider && status.model
      const hint = !status
        ? null
        : !status.ready
          ? c.noRules
          : !status.provider || !status.model
            ? c.noModel
            : null

      const latest = records.length ? records[0] : null

      return h(
        'div',
        { className: 'tp-root' },

        // 顶栏
        h(
          'div',
          { className: 'tp-head' },
          h('span', { className: 'tp-title' }, c.title),
          status && status.rulesVersion && status.rulesVersion !== 'missing'
            ? chip(`${c.rulesVersion} ${status.rulesVersion}`, 'brand')
            : null,
          h('span', { className: 'tp-grow' }),
          h(
            'button',
            {
              type: 'button',
              className: 'tp-ghost',
              onClick: () => {
                const next = !showRules
                setShowRules(next)
                if (next && !snap.rules) loadRules()
              },
            },
            showRules ? c.rulesClose : c.rules,
          ),
          h('button', { type: 'button', className: 'tp-ghost', onClick: () => refreshAll() }, c.refresh),
        ),

        // 滚动区
        h(
          'div',
          { ref: scroller, className: 'tp-scroll' },
          h(
            'div',
            { className: 'tp-wrap' },

            hint ? h('div', { className: 'tp-err', style: { marginTop: 0, marginBottom: '13px' } }, hint) : null,

            pending >= 3
              ? h(
                  'div',
                  { className: 'tp-note', style: { marginTop: 0, marginBottom: '13px' } },
                  h('div', { className: 'tp-note-h' }, `${pending} ${c.pending}`),
                  h('div', { className: 'tp-note-b' }, c.pendingHint),
                )
              : null,

            showRules
              ? h(
                  'div',
                  { className: 'tp-card', style: { marginBottom: '16px' } },
                  h('div', { className: 'tp-path' }, snap.rules ? snap.rules.path : '…'),
                  h('pre', { className: 'tp-code' }, snap.rules ? snap.rules.text : '…'),
                )
              : null,

            // 输入卡
            h(
              'div',
              { className: 'tp-card' },
              h(
                'div',
                { className: 'tp-row', style: { justifyContent: 'space-between' } },
                h('span', { className: 'tp-label' }, c.subtitle),
                h(
                  'label',
                  { className: 'tp-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: auto,
                    onChange: (e) => setAuto(e.target.checked),
                  }),
                  c.auto,
                ),
              ),
              h('textarea', {
                className: 'tp-input tp-tight',
                value: draft,
                onChange: (e) => setDraft(e.target.value),
                onPaste,
                onKeyDown: (e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    run(draft)
                  }
                },
                placeholder: c.placeholder,
                rows: 5,
              }),
              h(
                'div',
                { className: 'tp-row', style: { marginTop: '13px' } },
                h('span', { className: 'tp-label' }, c.brief),
              ),
              h('textarea', {
                className: 'tp-input tp-tight',
                value: brief,
                onChange: (e) => setBrief(e.target.value),
                onKeyDown: (e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    run(draft)
                  }
                },
                placeholder: c.briefPlaceholder,
                rows: 2,
                style: { fontSize: '12.5px' },
              }),
              h(
                'div',
                { className: 'tp-scenerow' },
                h('span', { className: 'tp-label' }, c.scene),
                ...SCENES.map((item) =>
                  h(
                    'button',
                    {
                      key: item,
                      type: 'button',
                      className: scene === item ? 'tp-scene on' : 'tp-scene',
                      onClick: () => setScene(item),
                    },
                    item,
                  ),
                ),
              ),
              h(
                'div',
                { className: 'tp-row', style: { marginTop: '16px', justifyContent: 'flex-end' } },
                h('span', { className: 'tp-count' }, `${draft.length} 字`),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tp-btn',
                    disabled: !draft.trim() || busy || !ready,
                    onClick: () => run(draft),
                  },
                  busy ? c.polishing : c.polish,
                ),
              ),
            ),

            error ? h('div', { className: 'tp-err' }, `${c.failed}：${error}`) : null,
            snap.error ? h('div', { className: 'tp-err' }, `${c.failed}：${snap.error}`) : null,

            busy
              ? h(
                  'div',
                  { className: 'tp-busy' },
                  `${c.polishing} · ${status && status.model ? status.model : ''}`,
                )
              : null,

            // 当前这一版 + 历史
            latest
              ? h(
                  'div',
                  { className: 'tp-stack', style: { marginTop: '26px' } },
                  h('div', { className: 'tp-label' }, `${c.history} · ${records.length} ${c.records}`),
                  h(RecordCard, { record: latest, expanded: true, onRerun: rerun, busy: busy }),
                  records
                    .slice(1)
                    .map((record) => h(RecordCard, { key: record.id, record, expanded: false })),
                )
              : !busy
                ? h(
                    'div',
                    { className: 'tp-empty' },
                    h('div', { className: 'tp-empty-t' }, c.empty),
                    h('div', { className: 'tp-empty-s' }, c.emptyHint),
                  )
                : null,
          ),
        ),

        // 底栏
        h(
          'div',
          { className: 'tp-foot' },
          h('span', { className: 'tp-path', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, status ? status.recordsDir : ''),
          status
            ? h(
                'span',
                { className: 'tp-stat' },
                h('span', null, '反馈', h('b', null, status.feedbackTotal || 0)),
                h('span', null, '待吸收', h('b', null, pending)),
              )
            : null,
        ),
      )
    }

    // ---------- 侧栏图标 ----------
    function PanelIcon(props) {
      const snap = useStore()
      const size = (props && props.size) || 18
      const pending = snap.status ? snap.status.feedbackPending : 0
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', { d: 'M4 6.5h11M4 12h9M4 17.5h6' }),
        h('path', { d: 'M15.5 15.2l4.6-4.6 2.2 2.2-4.6 4.6-2.9.7z' }),
        pending >= 3 ? h('circle', { cx: 19.5, cy: 5, r: 3.1, fill: '#b08d57', stroke: 'none' }) : null,
      )
    }

    function apply(ctx) {
      injectStyle()
      loadStatus()
      loadHistory()

      ctx.effect(() => {
        const onLocale = (snapshot) => {
          lang = /^en/i.test((snapshot && snapshot.active) || '') ? 'en' : 'zh'
        }
        try {
          onLocale(ctx.locale && ctx.locale.getSnapshot ? ctx.locale.getSnapshot() : null)
        } catch {
          /* 拿不到就用 navigator 的 */
        }
        return ctx.on('locale/change', onLocale)
      })

      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL, order: 7, label: () => tr().title },
          PanelIcon,
        ),
      )

      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL }, Panel))
    }

    exports.isPlugin = true
    exports.inject = ['slots', 'locale']
    exports.apply = apply
    return module.exports
  },
})
