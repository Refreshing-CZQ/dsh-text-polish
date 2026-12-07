// 验证选填「期望 / 背景」框：要真的进提示词、真的落进记录，且模型输出照旧能解析。
// 跑法：node .verify/brief-test.mjs
import { readFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const recordsDir = join(here, 'tmp-brief-records')
rmSync(recordsDir, { recursive: true, force: true })
mkdirSync(recordsDir, { recursive: true })

const handlers = new Map()
const seen = []
const llm = {
  stream: async function* (args) {
    seen.push(args)
    yield {
      type: 'text-delta',
      text: [
        '===判断===',
        '发给领导（请示）',
        '===改后版===',
        '改后的正文',
        '===改了什么===',
        '把「请示」改成「三件事」',
        '===更短一版===',
        '无',
        '===提醒===',
        '无',
      ].join('\n'),
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}
const dflt = { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }

const ctx = {
  effect(fn) {
    return fn()
  },
  get(name) {
    if (name === 'llm') return llm
    if (name === 'agentDefaultModel') return dflt
    return undefined
  },
  webServer: {
    register(route) {
      handlers.set(route.path, route.handler)
      return () => {}
    },
  },
  tools: { register() {} },
}

const { apply } = await import('../index.js')
apply(ctx, {
  skillDir: 'C:\\Users\\MI\\.agents\\skills\\text-polish',
  recordsDir,
})

function fakeReq({ method = 'POST', url = '/text-polish/polish', body } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  setImmediate(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'))
    req.emit('end')
  })
  return req
}

function fakeRes() {
  const out = { status: 0, body: '' }
  return {
    out,
    writeHead(status) {
      out.status = status
    },
    end(chunk) {
      out.body = chunk ? String(chunk) : ''
    },
  }
}

async function call(path, opts) {
  const handler = handlers.get(path)
  if (!handler) throw new Error(`路由没挂上：${path}`)
  const res = fakeRes()
  await handler(fakeReq(opts), res)
  let json = null
  try {
    json = JSON.parse(res.out.body)
  } catch {
    /* 非 JSON 就留 null */
  }
  return { status: res.out.status, json, raw: res.out.body }
}

const results = []
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const original = '想请你帮忙看一下这周的接口联调时间，能不能调到周三下午。'
const brief = '背景：对方是合作方的张工，上周刚改过排期，别显得催他；语气放软一点，别写「请示」。'

// 1. 带补充：进提示词，且排在原文前面
const withBrief = await call('/text-polish/polish', { body: { text: original, scene: '自动判断', brief } })
const prompt = seen[0] ? seen[0].messages[0].content[0].text : ''
check('带补充时接口返回 200', withBrief.status === 200, `status=${withBrief.status} ${withBrief.raw.slice(0, 80)}`)
check('补充进了 user 提示词', prompt.includes('用户补充') && prompt.includes('张工'))
check('补充排在原文之前', prompt.indexOf('张工') > 0 && prompt.indexOf('用户补充') < prompt.indexOf('原文：'))
check('系统提示词写了「背景不进成稿」', String(seen[0] && seen[0].system).includes('背景只用来理解语境'))
check('系统提示词写了冲突时以补充为准', String(seen[0] && seen[0].system).includes('以用户补充为准'))
check('模型输出照旧解析出改后版', withBrief.json && withBrief.json.output === '改后的正文')
check('改了什么解析正常', withBrief.json && withBrief.json.changes[0] === '把「请示」改成「三件事」')

// 2. 不带补充：提示词里不该出现这一节
seen.length = 0
const noBrief = await call('/text-polish/polish', { body: { text: original, scene: '自动判断' } })
const prompt2 = seen[0] ? seen[0].messages[0].content[0].text : ''
check('不带补充时接口返回 200', noBrief.status === 200)
check('不带补充时提示词没有「用户补充」', !prompt2.includes('用户补充'))
check('不带补充时仍带原文', prompt2.includes('原文：') && prompt2.includes('周三下午'))

// 3. 落盘与 history
const dir = join(recordsDir, 'sessions')
const files = readdirSync(dir).filter((f) => f.endsWith('.json'))
const saved = files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
check('两轮都落盘', saved.length === 2, `sessions=${files.length}`)
check('记录里存了 brief', saved.some((r) => r.brief === brief))
const hist = await call('/text-polish/history', { method: 'GET', url: '/text-polish/history?limit=10' })
check('history 回传 brief', Array.isArray(hist.json && hist.json.records) && hist.json.records.some((r) => r.brief === brief))

// 4. 超长补充要拒
const tooLong = await call('/text-polish/polish', { body: { text: original, scene: '自动判断', brief: 'x'.repeat(4001) } })
check('补充超 4000 字被拒 400', tooLong.status === 400, `status=${tooLong.status}`)

// 5. 空补充等价于没填
seen.length = 0
const blank = await call('/text-polish/polish', { body: { text: original, scene: '自动判断', brief: '   ' } })
check('空补充不产生提示词段落', !(seen[0] ? seen[0].messages[0].content[0].text : '').includes('用户补充'))
check('空补充仍能出稿', blank.status === 200)

rmSync(recordsDir, { recursive: true, force: true })

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) {
  console.error('失败项：', failed.map((r) => r.name).join(' / '))
  process.exitCode = 1
}
