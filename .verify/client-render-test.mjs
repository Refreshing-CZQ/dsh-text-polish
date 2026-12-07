// 面板渲染冒烟：用最小 React 替身把 client.js 的 Panel 真跑一遍，
// 确认新加的「期望 / 背景」框真的在树里、占位符和 rows 对得上、按钮状态没坏。
// 跑法：node .verify/client-render-test.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

// ---------- 最小 React 替身 ----------
let hookIndex = 0
const Fragment = Symbol('Fragment')
function createElement(type, props, ...children) {
  if (Array.isArray(props)) {
    children = [props, ...children]
    props = null
  }
  return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c != null) }
}
const ReactShim = {
  Fragment,
  createElement,
  useState(init) {
    hookIndex += 1
    return [typeof init === 'function' ? init() : init, () => {}]
  },
  useReducer(reducer, init) {
    hookIndex += 1
    return [init, () => {}]
  },
  useEffect() {
    hookIndex += 1
  },
  useRef(init) {
    hookIndex += 1
    return { current: init }
  },
}

// ---------- 模块环境 ----------
const loaded = {}
globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      loaded.id = entry.id
      loaded.factory = entry.factory
    },
  },
}
try {
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN' },
    configurable: true,
    writable: true,
  })
} catch {
  /* Node 自带的 navigator 改不动就按它来，下面用实际语言取 COPY */
}

const src = readFileSync(join(here, '..', 'client.js'), 'utf8')
const factory = new Function(
  'window',
  'navigator',
  'document',
  'require',
  `return (function(){${src}\n}).call(this)`,
)
factory(globalThis.window, globalThis.navigator, undefined, (id) =>
  id === 'react' ? ReactShim : require(id),
)

const mod = loaded.factory((id) => (id === 'react' ? ReactShim : require(id)))

// ---------- 用假 ctx 把 Panel 抓出来 ----------
const registered = []
const ctx = {
  effect(fn) {
    return fn()
  },
  effect_() {},
  on() {
    return () => {}
  },
  locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
  slots: {
    inject(_name, fn) {
      fn()
    },
    register(opt, comp) {
      registered.push({ opt, comp })
      return () => {}
    },
  },
}
mod.apply(ctx)

const panel = registered.find((r) => r.opt.name === 'main')
if (!panel) {
  console.error('FAIL  Panel 没注册到 main 槽')
  process.exit(1)
}

// ---------- 渲染 ----------
function render(el) {
  if (el == null || el === false || el === true) return null
  if (typeof el === 'string' || typeof el === 'number') return { text: String(el) }
  if (Array.isArray(el)) return el.map(render).filter(Boolean)
  if (typeof el.type === 'function') {
    hookIndex = 0
    if (el.type === Fragment) return render(el.children)
    return render(el.type({ ...el.props, children: el.children }))
  }
  return {
    type: el.type,
    props: el.props,
    children: el.children.map(render).filter(Boolean),
  }
}

let tree
try {
  tree = render({ type: panel.comp, props: {}, children: [] })
} catch (err) {
  console.error('FAIL  Panel 渲染抛错：', err)
  process.exit(1)
}

function walk(node, out = []) {
  if (!node) return out
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n, out))
    return out
  }
  if (node.text !== undefined) {
    out.push(node)
    return out
  }
  out.push(node)
  node.children.forEach((n) => walk(n, out))
  return out
}

const nodes = walk(tree)
const textareas = nodes.filter((n) => n.type === 'textarea')
const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

check('面板渲染出两个 textarea（原文 + 期望/背景）', textareas.length === 2, `实际 ${textareas.length}`)
const briefBox = textareas.find((n) => n.props.rows === 2)
check('期望/背景框存在且 rows=2', Boolean(briefBox))
check(
  '有中文占位符',
  Boolean(briefBox && /不会写进成稿/.test(String(briefBox.props.placeholder || ''))),
  briefBox ? String(briefBox.props.placeholder).slice(0, 24) : '',
)
check('期望/背景框是受控输入', Boolean(briefBox && briefBox.props.value === ''))
check('原文框仍在且 rows=5', textareas.some((n) => n.props.rows === 5))
check('字数统计只数原文', nodes.some((n) => n.text === '0 字'))

const btn = nodes.find((n) => n.type === 'button' && n.props.className === 'tp-btn')
check('打磨按钮存在且无原文时禁用', Boolean(btn && btn.props.disabled === true))

if (mod.exports && mod.exports.inject) {
  check('插件导出仍完整', mod.exports.isPlugin === true && mod.exports.inject.includes('slots'))
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exitCode = 1
