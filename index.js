// 语言打磨 · Host 半边
//
// 三件事：
// 1. 读 text-polish skill 的规则库（references/rules.md），每次请求都现读，
//    所以改 skill 即时生效，插件不需要重装、也不另存一份提示词。
// 2. 用当前默认模型跑一轮改稿（ctx.llm.stream），只返回文字，不开 session。
// 3. 每一轮和每条反馈都落盘到 recordsDir，供 agent 在会话里复盘与吸收。
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'text-polish'
export const inject = ['webServer', 'tools']

const BASE = '/text-polish'
const DEFAULT_SKILL_DIR = join(homedir(), '.agents', 'skills', 'text-polish')
const DEFAULT_RECORDS_DIR = join(homedir(), '.dsh', 'text-polish-records')
const MAX_BODY = 400_000
const MAX_SESSIONS = 400

// ---------- 小工具 ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function str(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function sha1(text) {
  return createHash('sha1').update(text, 'utf8').digest('hex')
}

function stamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}+08:00`
  )
}

function idPart() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const tail = Math.random().toString(36).slice(2, 6)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes(),
  )}${pad(d.getSeconds())}-${tail}`
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function readJson(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new HttpError(413, '请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new HttpError(400, '请求体不是合法 JSON'))
      }
    })
    req.on('error', (err) => reject(new HttpError(400, String(err && err.message))))
  })
}

// ---------- 配置与规则库 ----------

function paths(config) {
  const skillDir = str(config && config.skillDir) || DEFAULT_SKILL_DIR
  const recordsDir = str(config && config.recordsDir) || DEFAULT_RECORDS_DIR
  return { skillDir, recordsDir }
}

/** 规则库单一事实源：优先 references/rules.md，退回 SKILL.md。每次请求现读。 */
function loadRules(config) {
  const { skillDir } = paths(config)
  const candidates = [
    { path: join(skillDir, 'references', 'rules.md'), source: 'references/rules.md' },
    { path: join(skillDir, 'SKILL.md'), source: 'SKILL.md' },
  ]
  for (const candidate of candidates) {
    if (!existsSync(candidate.path)) continue
    let text = ''
    try {
      text = readFileSync(candidate.path, 'utf8').trim()
    } catch {
      continue
    }
    if (!text) continue
    return {
      ready: true,
      path: candidate.path,
      source: candidate.source,
      text,
      version: sha1(text).slice(0, 8),
      bytes: Buffer.byteLength(text, 'utf8'),
      lines: text.split('\n').length,
    }
  }
  return {
    ready: false,
    path: candidates[0].path,
    source: 'missing',
    text: '',
    version: 'missing',
    bytes: 0,
    lines: 0,
  }
}

function buildSystem(rules) {
  return [
    '你是一个中文话术改稿助手。唯一任务：把用户给的原文按下面的规则库重排成可以直接发出去的版本。',
    '',
    '===== 规则库 =====',
    rules.text,
    '===== 规则库结束 =====',
    '',
    '输出格式：严格按下面五个标记分段，标记行原样照抄，不要在标记前后加任何解释、代码块围栏或其它文字。',
    '',
    '===判断===',
    '先判场景，只写这四个词之一，不要写别的：发给领导（请示）/ 发给领导（同步）/ 发给同事 / 群里通知。用户已指定场景时，就照抄用户指定的那个。',
    '===改后版===',
    '改后的完整文字。分点用 1. 2. 3. 这种纯文本序号，段落之间空一行。长文按语义分段，可以超过 3 段，每段只装一个意思，不要为了求短把两个论点挤进一段。结论放在第一段里，结尾或中间都行，不要为了「结论先行」把第一句写成判断句。纯文本，不要写加粗星号。',
    '===改了什么===',
    '3-5 条，每条一行，直接写「把 X 改成 Y」或「把 Z 提到开头」。不要编号，不要加 bullet 符号。',
    '===更短一版===',
    '压到原文一半以内的一版。原文不足 200 字就只写：无',
    '===提醒===',
    '一句需要注意的话。没有就只写：无',
    '',
    '硬约束：',
    '- 只重排，不新增观点、不改变立场、不替用户表态。',
    '- 信息项一项不能丢：原文里的人、时间、数字、范围、对象、专有名词、要对方做的动作，逐项对过再交。要压的是句子长度和铺垫，不是信息。不要为了短而省掉关键对象。',
    '- 长消息不要压段数。段落数由内容决定，一段只装一个意思；把三个论点挤进一段比多两段更糟。',
    '- 原文没表态的地方（接不接、去不去、要不要），写成「我建议……」，禁止改写成已经决定，也禁止开头就摆成「A 还是 B」的二选一。',
    '- 数字、时间、人名、称呼、结论一律不动。',
    '- 「用户补充」不是正文：它可能是背景（前情、人物关系、对方是谁、为什么发这条），也可能是改动要求或评语。背景只用来理解语境和拿捏语气，禁止把其中的事实写进改后版；改动要求按它改，但同样不能照抄进成稿。',
    '- 用户补充和原文冲突时，以用户补充为准；补充没提到的地方，原文信息一项不改。',
    '- 「改了什么」每条必须指出具体改了哪一处，禁止写「优化了表达」这类空话。',
    '- 原文已经很清楚时，改后版原样返回，「改了什么」写「原文结构已经清楚，只做了标点和断句」。',
    '- 全程中文全角标点，代码和英文专名保持原样。',
    '- 只输出这五个分段，不要开场白、不要总结语、不要在末尾解释你的做法。',
    '- 改稿只面向聊天框消息，不要输出文档排版（不加标题层级、不加表格、不写「小结」）。',
  ].join('\n')
}

function buildUser(body) {
  const parts = []
  const scene = str(body.scene)
  const instruction = str(body.instruction)
  const prevOutput = str(body.prevOutput)
  const brief = str(body.brief)
  if (!scene || scene === '自动判断') {
    parts.push('场景：用户没指定，由你按规则库「场景差异」那一节自行判断，判断结果写进「判断」分段。')
  } else {
    parts.push(`场景：${scene}（用户已指定，不要改判）`)
  }
  if (prevOutput) parts.push(`上一版（用户觉得还要改）：\n${prevOutput}`)
  if (instruction) parts.push(`这一版必须改的地方（用户原话）：\n${instruction}`)
  if (brief) {
    parts.push(
      `用户补充（面板里那个选填框：可能是改稿期望、评语，也可能只是背景；它本身不是正文）：\n${brief}`,
    )
  }
  parts.push(`原文：\n${str(body.text)}`)
  return parts.join('\n\n')
}

// ---------- 模型调用 ----------

function normalizeOptional(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  if (/^(无|没有|不需要|none|n\/a|nope)[。.!！]?$/i.test(text)) return ''
  return text
}

function stripBullet(line) {
  return line.replace(/^\s*(?:[-*•·]|\d+[.、)])\s*/, '').trim()
}

/**
 * 解析模型输出。主路径是标记分段（===改后版=== 等），因为模型写中文时
 * 经常把 JSON 的引号、换行写坏；JSON 只作为兜底。
 */
function parseResult(raw) {
  const text = String(raw || '')
    .trim()
    .replace(/^```[a-zA-Z]*\s*\n?/, '')
    .replace(/```\s*$/, '')
    .trim()

  // 兜底 1：模型还是吐了 JSON
  if (text.startsWith('{')) {
    try {
      const value = JSON.parse(text)
      if (value && typeof value.output === 'string' && value.output.trim()) {
        return {
          output: String(value.output).trim(),
          changes: Array.isArray(value.changes)
            ? value.changes.filter((x) => typeof x === 'string' && x.trim()).map((x) => stripBullet(x)).slice(0, 8)
            : [],
          shorter: normalizeOptional(value.shorter),
          notes: normalizeOptional(value.notes),
          detected: '',
          parsed: true,
        }
      }
    } catch {
      /* 继续走标记解析 */
    }
  }

  const known = ['判断', '改后版', '改了什么', '更短一版', '提醒']
  const markerRe = /===\s*([^=\n]{1,12}?)\s*===/g
  const hits = []
  let match
  while ((match = markerRe.exec(text)) !== null) {
    hits.push({ name: match[1].trim(), start: match.index, end: markerRe.lastIndex })
  }

  if (!hits.length) {
    // 兜底 2：什么都没识别到，整段当改后版，至少不把原始 JSON 甩给用户
    return { output: text, changes: [], shorter: '', notes: '', detected: '', parsed: false }
  }

  const sections = {}
  for (let i = 0; i < hits.length; i += 1) {
    const bodyStart = hits[i].end
    const bodyEnd = i + 1 < hits.length ? hits[i + 1].start : text.length
    sections[hits[i].name] = text.slice(bodyStart, bodyEnd).trim()
  }

  const output = String(sections[known[1]] || '').trim()
  const changes = String(sections[known[2]] || '')
    .split('\n')
    .map(stripBullet)
    .filter((line) => line.length > 0)
    .slice(0, 8)

  return {
    output: output || text,
    changes,
    shorter: normalizeOptional(sections[known[3]]),
    notes: normalizeOptional(sections[known[4]]),
    detected: normalizeOptional(sections[known[0]]),
    parsed: Boolean(output),
  }
}

async function runPolish(ctx, config, body) {
  const text = str(body.text)
  if (!text) throw new HttpError(400, '原文是空的')
  if (text.length > 20_000) throw new HttpError(400, '原文超过 2 万字，先切短一点')
  const brief = str(body.brief)
  if (brief.length > 4_000) {
    throw new HttpError(400, '补充说明超过 4000 字，先说最关键的两三句')
  }

  const rules = loadRules(config)
  if (!rules.ready) {
    throw new HttpError(
      500,
      `规则库读不到：${rules.path}。请确认 text-polish skill 已安装，或在该插件配置里改 skillDir。`,
    )
  }

  const llm = ctx.get('llm')
  if (!llm) throw new HttpError(503, 'llm 服务不可用，插件跑不起来')

  let provider = ''
  let model = ''
  try {
    const dflt = ctx.get('agentDefaultModel')
    const selection = dflt ? dflt.currentSelection() : undefined
    provider = str(selection && selection.provider)
    model = str(selection && selection.model)
  } catch {
    /* 下面统一报错 */
  }
  if (!provider || !model) {
    throw new HttpError(503, '没有默认模型。先在设置里选一个模型，面板才能改稿。')
  }

  const started = Date.now()
  const controller = new AbortController()
  const guard = setTimeout(() => controller.abort(), 180_000)
  let raw = ''
  try {
    const messages = [
      { role: 'user', content: [{ type: 'text', text: buildUser(body) }] },
    ]
    for await (const chunk of llm.stream({
      provider,
      model,
      system: buildSystem(rules),
      messages,
      signal: controller.signal,
    })) {
      if (chunk.type === 'text-delta') {
        raw += chunk.text
      } else if (chunk.type === 'finish') {
        const reason = chunk.reason || {}
        if (reason.kind === 'error') {
          throw new HttpError(
            502,
            `模型报错：${(reason.failure && reason.failure.message) || '未知原因'}`,
          )
        }
        if (reason.kind === 'aborted') throw new HttpError(504, '模型调用被中止（可能超时）')
      }
    }
  } catch (err) {
    if (err instanceof HttpError) throw err
    if (controller.signal.aborted) throw new HttpError(504, '模型调用超时（3 分钟）')
    throw new HttpError(502, `调用模型失败：${String((err && err.message) || err)}`)
  } finally {
    clearTimeout(guard)
  }

  if (!raw.trim()) throw new HttpError(502, '模型返回了空内容')

  const parsed = parseResult(raw)
  const id = `polish-${idPart()}`
  const record = {
    id,
    ts: stamp(),
    scene: str(body.scene),
    instruction: str(body.instruction),
    brief,
    input: text,
    prevOutput: str(body.prevOutput),
    output: parsed.output,
    changes: parsed.changes,
    shorter: parsed.shorter,
    notes: parsed.notes,
    detected: parsed.detected,
    parsed: parsed.parsed,
    raw: parsed.parsed ? '' : raw,
    provider,
    model,
    rulesVersion: rules.version,
    rulesSource: rules.source,
    elapsedMs: Date.now() - started,
    feedback: [],
  }
  saveSession(config, record)
  return record
}

// ---------- 落盘 ----------

function sessionsDir(recordsDir) {
  const dir = join(recordsDir, 'sessions')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function saveSession(config, record) {
  const { recordsDir } = paths(config)
  const dir = sessionsDir(recordsDir)
  const file = join(dir, `${record.id}.json`)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
  return file
}

function listSessions(config, limit = 40) {
  const { recordsDir } = paths(config)
  const dir = sessionsDir(recordsDir)
  let files = []
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }
  files.sort((a, b) => (a < b ? 1 : -1))
  const out = []
  for (const file of files.slice(0, Math.min(limit, MAX_SESSIONS))) {
    try {
      const record = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      if (record && typeof record.id === 'string') out.push(record)
    } catch {
      /* 坏文件跳过 */
    }
  }
  return out.sort((a, b) => (a.ts < b.ts ? 1 : -1))
}

function feedbackPath(recordsDir) {
  if (!existsSync(recordsDir)) mkdirSync(recordsDir, { recursive: true })
  return join(recordsDir, 'feedback.jsonl')
}

function appendFeedback(config, entry) {
  const { recordsDir } = paths(config)
  appendFileSync(feedbackPath(recordsDir), `${JSON.stringify(entry)}\n`, 'utf8')
}

function readFeedback(config) {
  const { recordsDir } = paths(config)
  const file = feedbackPath(recordsDir)
  if (!existsSync(file)) return []
  const out = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const value = JSON.parse(trimmed)
      if (value && typeof value.id === 'string') out.push(value)
    } catch {
      /* 坏行跳过 */
    }
  }
  return out
}

function writeFeedback(config, entries) {
  const { recordsDir } = paths(config)
  const file = feedbackPath(recordsDir)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), 'utf8')
  renameSync(tmp, file)
}

function patchSessionFeedback(config, sessionId, entry) {
  if (!sessionId) return
  const { recordsDir } = paths(config)
  const file = join(sessionsDir(recordsDir), `${sessionId}.json`)
  if (!existsSync(file)) return
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(record.feedback)) record.feedback = []
    record.feedback.push(entry)
    const tmp = `${file}.tmp`
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch {
    /* 会话文件坏了就不回填，反馈本身已经进 jsonl */
  }
}

// ---------- 状态 ----------

function buildState(ctx, config) {
  const { skillDir, recordsDir } = paths(config)
  const rules = loadRules(config)
  let provider = ''
  let model = ''
  try {
    const dflt = ctx.get('agentDefaultModel')
    const selection = dflt ? dflt.currentSelection() : undefined
    provider = str(selection && selection.provider)
    model = str(selection && selection.model)
  } catch {
    /* 没配置就是空 */
  }
  const feedback = readFeedback(config)
  return {
    ready: rules.ready,
    skillDir,
    recordsDir,
    rulesPath: rules.path,
    rulesSource: rules.source,
    rulesVersion: rules.version,
    rulesBytes: rules.bytes,
    rulesLines: rules.lines,
    provider,
    model,
    feedbackTotal: feedback.length,
    feedbackPending: feedback.filter((e) => !e.absorbedAt).length,
    sessionCount: (() => {
      try {
        return readdirSync(join(recordsDir, 'sessions')).filter((f) => f.endsWith('.json')).length
      } catch {
        return 0
      }
    })(),
  }
}

// ---------- 工具 ----------

const ADMIN_PARAMS = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: {
      type: 'string',
      enum: ['pending_feedback', 'absorb', 'history', 'rules', 'status'],
      description:
        'pending_feedback=列出还没吸收的反馈；absorb=把给定 id 的反馈标记为已吸收（配合改 rules.md）；history=最近几轮改稿记录；rules=当前规则库位置与摘要；status=整体状态',
    },
    ids: {
      type: 'array',
      items: { type: 'string' },
      description: 'action=absorb 时必填，要标记为已吸收的反馈 id 列表',
    },
    limit: { type: 'number', description: 'action=history 时返回条数，默认 10' },
  },
}

function adminTool(getConfig, pluginCtx) {
  return {
    name: 'text_polish_admin',
    description:
      '读侧栏「语言打磨」面板攒下来的改稿数据：未吸收的反馈、历史改稿记录、当前规则库版本。把面板里的反馈沉淀成规则时用它：先 pending_feedback 拿意见，改完 references/rules.md，再用 absorb 把这几条标掉。',
    parameters: ADMIN_PARAMS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok', 'action', 'text'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          text: { type: 'string' },
          count: { type: 'number' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: String((value && value.text) || '') }],
    },
    async execute(args) {
      const config = getConfig()
      const action = str(args && args.action)

      if (action === 'status') {
        const state = buildState(pluginCtx, config)
        return {
          ok: true,
          action,
          text: [
            `规则库：${state.rulesPath}（${state.rulesSource}，版本 ${state.rulesVersion}，${state.rulesLines} 行）`,
            `记录目录：${state.recordsDir}`,
            `模型：${state.provider || '未配置'} / ${state.model || '未配置'}`,
            `改稿记录 ${state.sessionCount} 条 · 反馈 ${state.feedbackTotal} 条（未吸收 ${state.feedbackPending} 条）`,
          ].join('\n'),
        }
      }

      if (action === 'rules') {
        const rules = loadRules(config)
        if (!rules.ready) {
          return { ok: false, action, text: `规则库读不到：${rules.path}` }
        }
        const head = rules.text.split('\n').slice(0, 12).join('\n')
        return {
          ok: true,
          action,
          text: `${rules.path}（版本 ${rules.version}，${rules.lines} 行，${rules.bytes} 字节）\n\n${head}\n…`,
        }
      }

      if (action === 'pending_feedback') {
        const pending = readFeedback(config).filter((e) => !e.absorbedAt)
        if (!pending.length) {
          return { ok: true, action, count: 0, text: '没有未吸收的反馈。' }
        }
        const lines = pending.map((e, i) => {
          const bits = [
            `${i + 1}. [${e.id}] ${e.ts || ''} 场景：${e.scene || '未标'}`,
            `   用户原话：${e.note || '（空）'}`,
          ]
          if (e.before) bits.push(`   改前：${e.before}`)
          if (e.after) bits.push(`   期望：${e.after}`)
          return bits.join('\n')
        })
        return {
          ok: true,
          action,
          count: pending.length,
          text: [
            `未吸收反馈 ${pending.length} 条（够 3 条就该沉淀进规则库了）：`,
            '',
            ...lines,
          ].join('\n'),
        }
      }

      if (action === 'absorb') {
        const ids = Array.isArray(args && args.ids) ? args.ids.filter((x) => typeof x === 'string') : []
        if (!ids.length) return { ok: false, action, text: 'absorb 需要 ids 数组。' }
        const entries = readFeedback(config)
        const mark = stamp()
        let hit = 0
        for (const entry of entries) {
          if (ids.includes(entry.id) && !entry.absorbedAt) {
            entry.absorbedAt = mark
            hit += 1
          }
        }
        writeFeedback(config, entries)
        const left = entries.filter((e) => !e.absorbedAt).length
        return {
          ok: hit > 0,
          action,
          count: hit,
          text:
            hit > 0
              ? `已标记 ${hit} 条为已吸收，还剩 ${left} 条未吸收。`
              : `没有匹配的未吸收反馈（ids: ${ids.join(', ')}）。`,
        }
      }

      if (action === 'history') {
        const limit = Number.isFinite(args && args.limit) ? Math.max(1, Math.min(50, Math.round(args.limit))) : 10
        const list = listSessions(config, limit)
        if (!list.length) return { ok: true, action, count: 0, text: '还没有改稿记录。' }
        const lines = list.map((record, i) => {
          const input = String(record.input || '').replace(/\s+/g, ' ').slice(0, 60)
          const feedback = Array.isArray(record.feedback) ? record.feedback.length : 0
          const brief = String(record.brief || '').replace(/\s+/g, ' ').slice(0, 60)
          const line = `${i + 1}. [${record.id}] ${record.ts} 场景：${record.scene || '未标'} · 反馈 ${feedback} 条\n   原文：${input}…`
          return brief ? `${line}\n   补充：${brief}…` : line
        })
        return { ok: true, action, count: list.length, text: lines.join('\n') }
      }

      return { ok: false, action, text: `未知 action：${action}` }
    },
  }
}

// ---------- 挂载 ----------

export function apply(ctx, config) {
  const current = () => config

  const guard = (handler) => async (req, res) => {
    try {
      await handler(req, res)
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500
      const message = String((err && err.message) || err)
      try {
        sendJson(res, status, { error: message })
      } catch {
        /* 响应已发出 */
      }
    }
  }

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${BASE}/state`,
      handler: guard(async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return sendJson(res, 405, { error: 'method not allowed' })
        }
        return sendJson(res, 200, buildState(ctx, current()))
      }),
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${BASE}/rules`,
      handler: guard(async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return sendJson(res, 405, { error: 'method not allowed' })
        }
        const rules = loadRules(current())
        return sendJson(res, 200, {
          ready: rules.ready,
          path: rules.path,
          source: rules.source,
          version: rules.version,
          lines: rules.lines,
          bytes: rules.bytes,
          text: rules.text,
        })
      }),
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${BASE}/history`,
      handler: guard(async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return sendJson(res, 405, { error: 'method not allowed' })
        }
        const url = new URL(req.url || '/', 'http://localhost')
        const limit = Number.parseInt(url.searchParams.get('limit') || '30', 10)
        const list = listSessions(current(), Number.isFinite(limit) ? limit : 30)
        return sendJson(res, 200, {
          records: list.map((record) => ({
            id: record.id,
            ts: record.ts,
            scene: record.scene,
            input: record.input,
            output: record.output,
            changes: record.changes,
            shorter: record.shorter,
            notes: record.notes,
            detected: record.detected || '',
            instruction: record.instruction,
            brief: record.brief || '',
            rulesVersion: record.rulesVersion,
            elapsedMs: record.elapsedMs,
            model: record.model,
            feedback: record.feedback,
          })),
        })
      }),
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${BASE}/polish`,
      handler: guard(async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
        const body = await readJson(req)
        const record = await runPolish(ctx, current(), body)
        return sendJson(res, 200, {
          ok: true,
          id: record.id,
          ts: record.ts,
          output: record.output,
          changes: record.changes,
          shorter: record.shorter,
          notes: record.notes,
          detected: record.detected || '',
          parsed: record.parsed,
          brief: record.brief || '',
          model: record.model,
          provider: record.provider,
          elapsedMs: record.elapsedMs,
          rulesVersion: record.rulesVersion,
          rulesSource: record.rulesSource,
        })
      }),
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: `${BASE}/feedback`,
      handler: guard(async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
        const body = await readJson(req)
        const note = str(body.note)
        if (!note) return sendJson(res, 400, { error: '反馈不能为空' })
        const entry = {
          id: `fb-${idPart()}`,
          ts: stamp(),
          sessionId: str(body.sessionId),
          scene: str(body.scene),
          before: str(body.before),
          after: str(body.after),
          note,
          absorbedAt: null,
        }
        appendFeedback(current(), entry)
        patchSessionFeedback(current(), entry.sessionId, entry)
        const pending = readFeedback(current()).filter((e) => !e.absorbedAt).length
        return sendJson(res, 200, { ok: true, id: entry.id, pending, at: pending >= 3 })
      }),
    }),
  )

  ctx.effect(() => ctx.tools.register(adminTool(current, ctx)))
}
