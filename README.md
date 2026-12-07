# dsh-text-polish

> 侧栏「语言打磨」面板：粘一段要发出去的中文话术，按 text-polish skill 的规则库改一版，另有一栏选填的期望／背景；改完随手提意见，意见落盘并沉淀回规则库。面板不开新会话，用当前默认模型。

A sidebar panel for DeepSeek Harness that re-lays-out the Chinese message you are about to send, following the text-polish skill rulebook. Paste the message, optionally add expectations or context, copy the result, and record feedback that an agent folds back into the rulebook.

## 安装 Install

前提：先装好 text-polish skill，规则库位于 `~/.agents/skills/text-polish/references/rules.md`（面板只读它，不另存一份提示词）。

```bash
dsh plugin add dsh-text-polish
```

也可以从 GitHub 直装：

```bash
dsh plugin --profile desktop add github:Refreshing-CZQ/dsh-text-polish
```

装完刷新页面（`Ctrl+R`），侧栏出现「语言打磨」图标。

## 用法 Usage

1. 点侧栏「语言打磨」，把要发出去的那段话粘进第一个框。空框粘贴会自动开跑，可在卡片右上角关掉。
2. 想指定怎么改，或交代前因、对方是谁、为什么发这条，填「期望／背景（选填）」。当改稿要求用时按它改；当背景用时只帮着理解语境，不会被抄进成稿。
3. 点「打磨」（或 `Ctrl+Enter`），等「当前这一版」出来，点复制拿走。
4. 哪句还不对就填进「哪句还不对？」，点记下这条反馈。攒够 3 条，面板顶部和侧栏图标会提示。
5. 回到会话里说「沉淀一下反馈」，agent 读 `feedback.jsonl`、把意见合并进 `rules.md`、回写 `absorbedAt`，下一轮面板就带上了。

## 输入卡 Inputs

| 字段 | 作用 | 是否选填 |
|:---:|:---|:---:|
| 原文 | 要改的那段聊天框消息，最长 2 万字 | 必填 |
| 场景 | 请示／同步／同事沟通／群通知，默认自动判断 | 选填 |
| 期望／背景 | 指定怎么改，或交代语境；最长 4000 字。不填不影响原有流程 | 选填 |

「重出一版」复用同一段原文、同一个场景和那一轮的期望／背景，让模型重新出一版；记录卡里也会显示当轮补充。

## 数据与配置 Config

- 规则库：`~/.agents/skills/text-polish/references/rules.md`，每次请求现读，改规则不用重装插件。
- 记录：默认 `~/.dsh/text-polish-records/`
  - `sessions/<id>.json`：一轮一个文件，含原文、本轮补充、改后版、改动说明、反馈
  - `feedback.jsonl`：一行一条反馈，`absorbedAt` 为空表示还没沉淀进规则库
- 改路径：在所在 profile 的 `cordis.patch.yml` 里按 id 覆盖，不用改插件源码：

```yaml
- id: text-polish
  name: dsh-text-polish
  config:
    skillDir: 'D:\skills\text-polish'
    recordsDir: 'D:\dsh-records\text-polish'
```

## 路由 Routes

| 方法 | 路径 | 作用 |
|:---:|:---|:---|
| GET | `/text-polish/state` | 规则版本、模型、记录目录、反馈计数 |
| GET | `/text-polish/rules` | 当前规则库全文与来源路径 |
| GET | `/text-polish/history?limit=N` | 最近 N 轮改稿记录 |
| POST | `/text-polish/polish` | `{text, scene, brief?, instruction?, prevOutput?}` → 改后版 |
| POST | `/text-polish/feedback` | `{sessionId, scene, note}` → 落一条反馈 |

## 工具 Tool

`text_polish_admin`，`action` 取 `pending_feedback`／`absorb`／`history`／`rules`／`status`。沉淀规则的标准动作：`pending_feedback` 拿意见 → 改 `rules.md` → `absorb` 标掉。

## 开发与自检 Development

- 改 `client.js` 或 `index.js` 后要重启 DSH 才加载；只改 `rules.md` 即时生效。
- 本地自检脚本（不随包发布）：

```bash
node .verify/brief-test.mjs          # 走通 /polish：补充进提示词、落盘、history 回传
node .verify/client-render-test.mjs  # 用最小 React 替身渲染面板，抓渲染期异常
npm pack --dry-run                   # 看发布包里到底装了什么
```

## License

MIT © 2026 zching_chen_
