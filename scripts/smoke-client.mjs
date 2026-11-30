/**
 * Offline smoke checks for the ticket-05 client surface — no browser, no
 * live profile, zero dependencies: `node scripts/smoke-client.mjs`.
 *
 *   1. package contract: "./client" export + dsh.client.inject fields
 *      (connection / runtime / locale) + web platform;
 *   2. bundle syntax + module load through a stub __ModuleLoader__ with a
 *      storing React stub: the wrapper shape, single external 'react',
 *      plugin metadata (name/inject), zh/en dictionaries key-aligned;
 *   3. pure derivations: selector ordering (order asc, unordered last, id
 *      tiebreak, broken rows INCLUDED), broken detection, name fallback,
 *      tolerant session-id prop shapes, expertsUrl encoding, and the
 *      fuzzy-search matcher (normalization, multi-token AND, tiers,
 *      relevance ordering, empty/no-match behavior);
 *   4. component machine (ExpertSelector over the storing React stub and
 *      a scripted fetch): current-expert face off initialData, broken
 *      cards render disabled with their reason, live-session pick →
 *      POST /api/switch {sessionId, expertId} with the control disabled
 *      showing the TARGET expert until the transaction settles (then the
 *      refetch moves the ✓), no-session pick → STAGED draft (no POST),
 *      the moment a session id appears the /api/after-create handshake
 *      fires EXACTLY ONCE and consumes the draft, and the selector search
 *      (autofocus, client-side filtering, counts, empty state, clear,
 *      Arrow/Enter/Escape, IME guard);
 *   5. apply(): ALL FIVE seat registrations (conversation.input.left
 *      selector + settings.section market page, ticket 08, + the keyed
 *      plugins.row.config cell under `<package>#<rowId>`, + the sidebar
 *      page pair: the `main` panel and its `sidebar.panellist` rail
 *      row, mounted only when both seats exist), the four scoped
 *      <style data-plugin> tags (one namespace per feature) injected after
 *      the registrations and removed by the returned disposer (re-apply is
 *      idempotent), plus the pair's own release path: the rail row goes
 *      first, and an active panel is handed back to the Conversation;
 *   5b. the row-config component machine (plugins.row.config dispatch):
 *      summary/page view split, formless degradation, the editor over a
 *      scripted form binding — save mutates {op:'set',path:['sourcePath']}
 *      with the form's revision, refused writes surface the racing-writer
 *      notice, override states offer Reset ({op:'unset'}), undiverged
 *      drafts re-adopt host value moves while diverged ones survive them,
 *      read-only forms disable the input, wire failures surface messages;
 *   6. selector routes (src/selector-routes.js) over a fake webServer:
 *      GET /api/experts shape (+?sessionId → currentExpertId via
 *      stateOf), POST /api/switch and /api/after-create bodies and
 *      switcher/composeForCreation delegation, missing-agent degradation,
 *      405/403 rejection, the 4 KiB body cap, no-store on every JSON
 *      response, and full disposal;
 *   7. the market page (ticket 08): pure derivations (locale name chains,
 *      category labels/chips with unknown-key fallback, three-way
 *      stackable status × category filters crossed with zh/en search, card
 *      actions per install state, team grouping/fold rules — kept green
 *      while the team UI is display-hidden behind TEAM_UI_ENABLED) and a
 *      component machine over a scripted /api/state fixture — cards with
 *      the installed/updatable/broken overlay, flat grid while the team
 *      UI is hidden,
 *      orphan + unmatched-broken sections, warnings fold, install confirm
 *      pair → cancel reverts / confirm POSTs {id} to /api/install and
 *      adopts the response's inline state, chip filter behavior, and zh
 *      search narrowing.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

const root = new URL('..', import.meta.url).pathname

// ── 1. package contract ──────────────────────────────────────────────────────

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
assert.equal(pkg.exports['./client'], './client/client.js', 'client bundle exported')
assert.equal(pkg.files.includes('client'), true, 'client directory shipped')
assert.deepEqual(pkg.dsh.client.inject, [
  '@deepseek-ai/dsh-client-connection',
  '@deepseek-ai/dsh-client-locale',
  '@deepseek-ai/dsh-client-ui-conversation',
  '@deepseek-ai/dsh-client-ui-settings',
], 'client inject composes connection + the locale service + the conversation slot owner + the settings slot owner')
assert.equal(pkg.dsh.client.platform, 'web', 'client platform declared')
for (const target of [pkg.exports['./client'], pkg.exports['./cordis.patch.yml']]) {
  assert.ok(readFileSync(join(root, target), 'utf8') !== undefined, `exports target exists: ${target}`)
}

// ── 2. bundle syntax + module load through stubs ─────────────────────────────

const bundleSource = readFileSync(join(root, 'client', 'client.js'), 'utf8')
assert.ok(bundleSource.includes('window.__ModuleLoader__.load({ id: "dsh-workbuddy-expert"'),
  'the hand-written module-loader wrapper declares the plugin id')
assert.ok(bundleSource.includes("require('react')"), 'single external: react through the injected require')
assert.ok(!/<[A-Z][A-Za-z]*\s*\/>/.test(bundleSource), 'no JSX in the bundle')

// A storing React stub: hooks that actually persist across re-renders of
// one component instance (the sister smoke's approach).
function makeReactStub() {
  let current = null
  const React = {
    createElement(type, props, ...children) {
      const node = { type, props: props ?? {}, children: children.flat(Infinity) }
      // Test-only ref attachment: component assertions can observe the
      // focus() side effects `closeMenu(true)` / the search autofocus make.
      const ref = props?.ref
      if (ref !== null && ref !== undefined && typeof ref === 'object') {
        if (ref.current === null || ref.current === undefined) {
          ref.focusCalls = ref.focusCalls ?? 0
          ref.current = { focus() { ref.focusCalls++ } }
        }
      }
      return node
    },
    useState(initial) {
      const inst = current
      const idx = inst.hookIndex++
      if (!(idx in inst.hooks)) inst.hooks[idx] = typeof initial === 'function' ? initial() : initial
      return [inst.hooks[idx], (value) => {
        inst.hooks[idx] = typeof value === 'function' ? value(inst.hooks[idx]) : value
        inst.schedule()
      }]
    },
    useRef(initial) {
      const inst = current
      const idx = inst.hookIndex++
      if (!(idx in inst.hooks)) inst.hooks[idx] = { current: initial }
      return inst.hooks[idx]
    },
    useEffect(fn, deps) {
      const inst = current
      const idx = inst.hookIndex++
      const prev = inst.deps[idx]
      const changed = !Array.isArray(prev) || !Array.isArray(deps)
        || deps.length !== prev.length || deps.some((d, i) => d !== prev[i])
      if (changed) {
        if (typeof inst.cleanups[idx] === 'function') inst.cleanups[idx]()
        inst.deps[idx] = Array.isArray(deps) ? deps.slice() : deps
        const off = fn()
        if (typeof off === 'function') inst.cleanups[idx] = off
      }
    },
    _bind(instance) { current = instance },
  }
  return React
}

const reactStub = makeReactStub()

let bundleDef = null
const sandbox = {
  window: { __ModuleLoader__: { load(def) { bundleDef = def } } },
}
vm.runInNewContext(bundleSource, sandbox, { filename: 'client/client.js' })
assert.ok(bundleDef !== null, 'the loader captured the module definition')
assert.equal(bundleDef.id, 'dsh-workbuddy-expert', 'module id matches the plugin name')

const mod = bundleDef.factory((name) => {
  assert.equal(name, 'react', 'the only external ever required is react')
  return reactStub
})
assert.equal(mod.name, 'dsh-workbuddy-expert')
assert.deepEqual([...mod.inject], ['slots', 'locale'])

const zhKeys = Object.keys(mod.DICTS.zh).sort()
assert.deepEqual(Object.keys(mod.DICTS.en).sort(), zhKeys, 'zh/en dictionaries stay key-aligned')
assert.equal(typeof mod.apply, 'function')

// A real interpolating translator for the component checks below: one
// factory shared by both dictionaries (zh here, en in the modal section).
const makeT = (dict) => (key, params) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) =>
  params && params[name] !== undefined ? String(params[name]) : whole)
const t = makeT(mod.DICTS.zh)

// ── 3. pure derivations ──────────────────────────────────────────────────────

assert.deepEqual(mod.sortExpertCards([
  { id: 'b-brk', order: 0, broken: 'expert.yml missing' },
  { id: 'beta', order: 20 },
  { id: 'alpha', order: 10 },
  { id: 'zzz' },
  { id: 'aaa' },
]).map((card) => card.id), ['b-brk', 'alpha', 'beta', 'aaa', 'zzz'],
'order asc with unordered cards last, id tiebreak, broken rows INCLUDED')

assert.equal(mod.isBrokenCard({ id: 'x', broken: 'reason' }), true)
assert.equal(mod.isBrokenCard({ id: 'x', broken: '' }), false)
assert.equal(mod.isBrokenCard({ id: 'x' }), false)
assert.equal(mod.isBrokenCard(null), false)

assert.equal(mod.nameOf({ id: 'e', displayName: '剪辑' }), '剪辑')
assert.equal(mod.nameOf({ id: 'e' }), 'e')
assert.equal(mod.nameOf(null), '')

assert.equal(mod.sessionIdOf({}), '', 'no props → no session')
assert.equal(mod.sessionIdOf({ sessionId: 's1' }), 's1')
assert.equal(mod.sessionIdOf({ session: { id: 's2' } }), 's2')
assert.equal(mod.sessionIdOf({ session: { sessionId: 's3' } }), 's3')
assert.equal(mod.sessionIdOf({ sessionId: '  ' }), '', 'blank sessionId is no session')

assert.equal(mod.expertsUrl(''), 'dsh-workbuddy-expert/api/experts')
assert.equal(mod.expertsUrl('s 1'), 'dsh-workbuddy-expert/api/experts?sessionId=s%201',
  'the session id is URL-encoded')
assert.ok(!mod.expertsUrl('').startsWith('/'), 'URLs stay document-relative (no leading slash)')

// ── 3b. fuzzy search derivations (ExpertSelector search) ────────────────────

const SEARCH_TABLE = [
  { id: 'ai-humanizer', displayName: 'AI 痕迹消除专家', description: '识别 24 种 AI 写作模式', order: 10,
    skills: [{ name: 'rewrite' }] },
  { id: 'ai-video-script', displayName: 'AI 视频脚本创作专家', description: '根据主题生成完整视频脚本', order: 20,
    skills: [{ name: 'storyboard' }] },
  { id: 'backend-architect', displayName: '后端架构师', description: '深耕分布式系统和高并发架构', order: 30 },
  { id: 'writer', displayName: '撰稿人', description: '负责文字', order: 40 },
]
const idsOf = (cards) => Array.from(cards, (card) => card.id)

assert.equal(mod.normalizeSearchText('ＡＩ  Video'), 'ai video', 'NFKD width fold + case + space collapse')
assert.deepEqual([...mod.queryTokensOf(' AI,视频；脚本 ')],
  ['ai', '视频', '脚本'], 'query tokens split on whitespace/CJK punctuation')

assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, '视频')), ['ai-video-script'],
  'Chinese substring hits the name')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, 'AI视频')), ['ai-video-script'],
  'the compact form matches a spaced display name')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, 'writer')), ['writer'],
  'id search is exact-friendly')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, '负责文字')), ['writer'],
  'description search works')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, 'ai 视频')), ['ai-video-script'],
  'multiple tokens are AND across fields')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, '视频专家')), ['ai-video-script'],
  'dense CJK subsequence bridges the gap between 视频 and 专家')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, 'aivs')), ['ai-video-script'],
  'dense Latin subsequence supports abbreviations')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, 'ＡＩ')), idsOf(mod.searchExpertCards(SEARCH_TABLE, 'ai')),
  'full-width and ASCII queries return the same rows')

const RANK_TABLE = [
  { id: 'desc-only', displayName: '甲', description: '视频剪辑' },
  { id: 'name-only', displayName: '视频专家', description: '' },
]
assert.deepEqual(idsOf(mod.searchExpertCards(RANK_TABLE, '视频')), ['name-only', 'desc-only'],
  'name hits rank above description-only hits')

const originalOrder = idsOf(SEARCH_TABLE)
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, '   ')), originalOrder,
  'blank query preserves the configured order')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, '不存在')), [],
  'no match returns an empty list')
assert.deepEqual(idsOf(mod.searchExpertCards(SEARCH_TABLE, 'ai')), ['ai-humanizer', 'ai-video-script'],
  'ties keep the configured (order, id) order')
assert.notEqual(mod.searchExpertCards(SEARCH_TABLE, ''), SEARCH_TABLE,
  'empty query returns a copy, never the input array')
assert.equal(mod.matchTierOf('ai-video-script', 'video'), 0.65,
  'word-prefix tier recognises a mid-id word')
assert.equal(mod.matchTierOf('ai 视频脚本创作专家', 'ai视频'), 0.76,
  'the compact prefix tier is preferred over a scattered subsequence hit')
assert.ok(mod.matchTierOf('ai-video-script', 'aivs') !== null,
  'subsequence tier is available for abbreviations')


// ── 4. the component machine ─────────────────────────────────────────────────

/**
 * A scripted fetch: exact (method, url) matches resolve with their queued
 * body; anything else throws (so an unexpected call fails the test).
 */
function makeFetchScript(scripts) {
  const calls = []
  const fetchStub = (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, body: init.body })
    const hit = scripts.find((entry) => entry.method === method && entry.url === url)
    if (hit === undefined) return Promise.reject(new Error(`unexpected fetch ${method} ${url}`))
    return Promise.resolve({ ok: true, json: () => Promise.resolve(hit.body) })
  }
  return { fetchStub, calls }
}

/**
 * Render one component instance whose hooks persist; rerun() re-renders
 * synchronously, setProps() merges and re-renders. Effects run after each
 * render body (the stub's _bind dance below mirrors React's ordering
 * closely enough for these flows).
 */
function renderComponent(Component, initialProps) {
  const instance = {
    hookIndex: 0, hooks: {}, deps: {}, cleanups: {},
    props: initialProps, tree: null, scheduled: false,
    schedule() { if (!instance.scheduled) { instance.scheduled = true; queueMicrotask(() => { instance.scheduled = false; rerender() }) } },
  }
  function rerender() {
    instance.hookIndex = 0
    reactStub._bind(instance)
    instance.tree = Component(instance.props)
    reactStub._bind(null)
  }
  rerender()
  return {
    tree: () => instance.tree,
    setProps(patch) { instance.props = { ...instance.props, ...patch }; rerender() },
    rerender,
    instance,
  }
}

/** Depth-first walk collecting nodes matching a predicate. */
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out }
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, out)
  return out
}

/** Concatenated text content of a stub element node. */
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children ?? []).map(textOf).join('')
  return ''
}

/**
 * One-shot expansion of component-typed nodes: the storing React stub keeps
 * `el(Component, props)` children as references, so the market checks render
 * them through a fresh throwaway hook context (AvatarFace's useState is the
 * only hook below MarketPage itself, and the smoke never fires its setter).
 */
function expandTree(node) {
  if (node === null || node === undefined) return []
  if (Array.isArray(node)) return node.flatMap(expandTree)
  if (typeof node !== 'object') return [node]
  if (typeof node.type === 'function') {
    const inst = { hookIndex: 0, hooks: {}, deps: {}, cleanups: {}, props: node.props, schedule() {} }
    reactStub._bind(inst)
    let out
    try { out = node.type(node.props) } finally { reactStub._bind(null) }
    return expandTree(out)
  }
  const children = (node.children ?? []).flatMap(expandTree)
  return [{ ...node, children }]
}

const TABLE = {
  experts: [
    { id: 'editor', displayName: '剪辑师', description: '负责剪辑', order: 10 },
    { id: 'writer', displayName: '撰稿人', description: '负责文字', order: 20 },
    { id: 'broken-one', displayName: '坏专家', order: 0, broken: 'expert.yml missing' },
  ],
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

// 4a. Live session: current face, broken disabled, pick → switch flow.
{
  const script = makeFetchScript([
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts?sessionId=sess-1',
      // Post-switch refetches answer with the NEW current expert (what the
      // live host's stateOf would report once the transaction committed).
      body: { ...TABLE, sessionId: 'sess-1', currentExpertId: 'writer' } },
    { method: 'POST', url: 'dsh-workbuddy-expert/api/switch',
      body: { kind: 'success', text: 'ok' } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.ExpertSelector, {
    t, sessionId: 'sess-1', initialData: { ...TABLE, currentExpertId: 'editor' },
  })

  const buttonOf = (tree) => tree.children.find((child) => child?.type === 'button' && child.props.className === 'wbe-btn')
  const labelOf = (button) => button.children.find((child) => child?.props?.className === 'wbe-btn-label').children.join('')
  let button = buttonOf(view.tree())
  assert.equal(button.props.disabled, false, 'idle control is enabled')
  assert.equal(labelOf(button), '剪辑师', 'the face shows the CURRENT expert name')

  // Open the popover: three cards in selector order, broken first.
  button.props.onClick()
  view.rerender()
  const items = findAll(view.tree(), (node) => node.props.role === 'option' && node.props.className === 'wbe-item')
  // Row shape: [AvatarFace, wbe-item-main] — the avatar leads every row,
  // the text column nests one level deeper than it used to.
  const mainOf = (item) => item.children.find((child) => child?.props?.className === 'wbe-item-main')
  assert.ok(items.every((item) => item.children[0]?.type === mod.AvatarFace), 'each row leads with the avatar face')
  assert.deepEqual(items.map((item) => mainOf(item).children[0].children[1].children[0]),
    ['broken-one', 'editor', 'writer'], 'cards render in (order, id) with broken rows listed')
  assert.equal(items[0].props['aria-disabled'], 'true', 'the broken card is not pickable')
  assert.ok(String(findAll(items[0], (n) => n?.props?.className === 'wbe-item-broken')[0]?.children ?? []).includes('不可用'),
    'the broken badge carries the localized stamp')
  assert.ok(String(findAll(items[0], (n) => n?.props?.className === 'wbe-item-reason')[0]?.children[0] ?? []).includes('expert.yml missing'),
    'the broken reason rides the row')
  const editorRow = items[1]
  assert.ok(mainOf(editorRow).children[0].children.some((c) => c?.props?.className === 'wbe-current-mark'),
    'the current expert is marked')

  // Keyboard navigation skips the broken row and lands on the first usable card.
  const searchInput = findAll(view.tree(), (node) => node?.type === 'input' && node.props.className === 'wbe-search')[0]
  searchInput.props.onKeyDown({ key: 'ArrowDown', preventDefault() {}, nativeEvent: { isComposing: false } })
  view.rerender()
  const activeRow = findAll(view.tree(), (node) => node?.props?.role === 'option' && node.props.className === 'wbe-item')
    .find((item) => item.props['data-active'] === 'true')
  assert.equal(activeRow?.props?.['data-option-id'], 'editor', 'ArrowDown skips the broken row')

  // Pick the writer: busy state (disabled + target name) until settle.
  const pickWriter = items[2]
  pickWriter.props.onClick()
  view.rerender()
  button = buttonOf(view.tree())
  assert.equal(button.props.disabled, true, 'switching disables the control')
  assert.equal(button.props['aria-busy'], 'true')
  assert.equal(labelOf(button), '切换到 撰稿人…', 'the control shows the TARGET expert while switching')

  await flush()
  view.rerender()
  button = buttonOf(view.tree())
  assert.equal(button.props.disabled, false, 'the control re-enables once the transaction settles')
  assert.equal(labelOf(button), '撰稿人', 'the refetched currentExpertId moves the face')
  assert.deepEqual(script.calls.find((call) => call.method === 'POST')?.body,
    JSON.stringify({ sessionId: 'sess-1', expertId: 'writer' }), 'the switch POST body')
  assert.ok(script.calls.filter((call) => call.method === 'GET').length >= 2,
    'the table refetches after the switch')
  delete sandbox.fetch
}

// 4b. No session: the pick is a STAGED draft; the session id appearing
// fires /api/after-create exactly once and consumes the draft.
{
  const script = makeFetchScript([
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts', body: { ...TABLE } },
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts?sessionId=fresh-1',
      body: { ...TABLE, sessionId: 'fresh-1', currentExpertId: 'editor' } },
    { method: 'POST', url: 'dsh-workbuddy-expert/api/after-create',
      body: { kind: 'success', text: 'ok' } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.ExpertSelector, { t, initialData: { ...TABLE } })

  const buttonOf = (tree) => tree.children.find((child) => child?.type === 'button' && child.props.className === 'wbe-btn')
  const labelOf = (button) => button.children.find((child) => child?.props?.className === 'wbe-btn-label').children.join('')
  let button = buttonOf(view.tree())
  assert.equal(labelOf(button), '专家', 'no session, no pick → the bare label')
  button.props.onClick()
  view.rerender()
  const items = findAll(view.tree(), (node) => node.props.role === 'option' && node.props.className === 'wbe-item')
  items.find((item) => item.children.find((c) => c?.props?.className === 'wbe-item-main')?.children[0].children[1].children[0] === 'writer').props.onClick()
  view.rerender()
  button = buttonOf(view.tree())
  assert.equal(labelOf(button), '创建后启用 撰稿人', 'the staged pick renames the control')
  assert.equal(button.props['data-staged'], 'true')
  assert.equal(script.calls.filter((call) => call.method === 'POST').length, 0,
    'staging alone fires NO request — the draft is frontend-only')

  // The session id appears: the handshake fires once and consumes the draft.
  view.setProps({ sessionId: 'fresh-1' })
  view.rerender()
  view.rerender() // a second render pass must not fire a second POST
  await flush()
  view.rerender()
  const afterCalls = script.calls.filter((call) => call.url.endsWith('/api/after-create'))
  assert.equal(afterCalls.length, 1, 'after-create fires EXACTLY once per staged draft')
  assert.deepEqual(afterCalls[0].body, JSON.stringify({ sessionId: 'fresh-1', expertId: 'writer' }))
  button = buttonOf(view.tree())
  assert.equal(button.props['data-staged'], undefined, 'the draft is consumed')
  delete sandbox.fetch
}

// 4c. Live session with a current expert: the remove lane POSTs /api/clear
// and the face falls back to the bare 专家 label.
{
  const script = makeFetchScript([
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts?sessionId=sess-2',
      body: { ...TABLE, sessionId: 'sess-2', currentExpertId: null } },
    { method: 'POST', url: 'dsh-workbuddy-expert/api/clear',
      body: { kind: 'success', text: '已移除专家 editor' } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.ExpertSelector, {
    t, sessionId: 'sess-2', initialData: { ...TABLE, sessionId: 'sess-2', currentExpertId: 'editor' },
  })

  const buttonOf = (tree) => tree.children.find((child) => child?.type === 'button' && child.props.className === 'wbe-btn')
  const labelOf = (button) => button.children.find((child) => child?.props?.className === 'wbe-btn-label').children.join('')
  const removeRowOf = (tree) => findAll(tree, (node) => node.type === 'button' && node.props.className === 'wbe-remove')[0]

  // No selection rendered yet? The menu is closed — the remove row only
  // exists inside the OPEN popover.
  assert.equal(removeRowOf(view.tree()), undefined, 'the remove lane lives inside the popover')

  buttonOf(view.tree()).props.onClick()
  view.rerender()
  const removeRow = removeRowOf(view.tree())
  assert.ok(removeRow, 'a live selection renders the remove lane')
  assert.ok(String(removeRow.children.join('')).includes('移除专家'), 'the remove label is localized')

  removeRow.props.onClick()
  view.rerender()
  const button = buttonOf(view.tree())
  assert.equal(button.props.disabled, true, 'clearing disables the control')
  assert.equal(labelOf(button), '正在移除专家…', 'the face shows the clearing label')

  await flush()
  view.rerender()
  const settled = buttonOf(view.tree())
  assert.equal(settled.props.disabled, false, 'the control re-enables once clear settles')
  assert.equal(labelOf(settled), '专家', 'the face falls back to the bare label with no current expert')
  const clearCall = script.calls.find((call) => call.url.endsWith('/api/clear'))
  assert.equal(clearCall?.method, 'POST')
  assert.deepEqual(clearCall?.body, JSON.stringify({ sessionId: 'sess-2' }), 'the clear POST body carries only sessionId')
  delete sandbox.fetch
}

// 4d. Staged draft: the remove lane CANCELS the draft locally — no request.
{
  const script = makeFetchScript([
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts', body: { ...TABLE } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.ExpertSelector, { t, initialData: { ...TABLE } })

  const buttonOf = (tree) => tree.children.find((child) => child?.type === 'button' && child.props.className === 'wbe-btn')
  const labelOf = (button) => button.children.find((child) => child?.props?.className === 'wbe-btn-label').children.join('')
  buttonOf(view.tree()).props.onClick()
  view.rerender()
  const items = findAll(view.tree(), (node) => node.props.role === 'option' && node.props.className === 'wbe-item')
  items.find((item) => item.children.find((c) => c?.props?.className === 'wbe-item-main')?.children[0].children[1].children[0] === 'writer').props.onClick()
  view.rerender()
  assert.equal(buttonOf(view.tree()).props['data-staged'], 'true', 'the draft is staged')

  buttonOf(view.tree()).props.onClick()
  view.rerender()
  const removeRow = findAll(view.tree(), (node) => node.type === 'button' && node.props.className === 'wbe-remove')[0]
  assert.ok(removeRow, 'a staged draft renders the cancel lane')
  removeRow.props.onClick()
  view.rerender()
  const button = buttonOf(view.tree())
  assert.equal(button.props['data-staged'], undefined, 'the draft is dropped')
  assert.equal(labelOf(button), '专家', 'the face returns to the bare label')
  assert.equal(script.calls.filter((call) => call.method === 'POST').length, 0,
    'cancelling a staged draft fires NO request')
  delete sandbox.fetch
}

// 4e. Search UI: the popover gains a focused search field; typing filters
// client-side (no extra fetch), counts matches, renders the empty state and
// clears the query from the clear button.
{
  const searchTable = { experts: SEARCH_TABLE, sessionId: 'sess-search', currentExpertId: 'writer' }
  const script = makeFetchScript([
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts?sessionId=sess-search', body: searchTable },
    { method: 'POST', url: 'dsh-workbuddy-expert/api/switch', body: { kind: 'success', text: 'ok' } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.ExpertSelector, {
    t, sessionId: 'sess-search', initialData: searchTable,
  })

  const buttonOf = (tree) => tree.children.find((child) => child?.type === 'button' && child.props.className === 'wbe-btn')
  const searchOf = (tree) => findAll(tree, (node) => node?.type === 'input' && node.props.className === 'wbe-search')[0]
  const optionIds = (tree) => findAll(tree, (node) => node?.props?.role === 'option' && node.props.className === 'wbe-item')
    .map((item) => item.props['data-option-id'])
  const key = (input, name, native = {}) => input.props.onKeyDown({ key: name, preventDefault() {}, nativeEvent: native })

  buttonOf(view.tree()).props.onClick()
  view.rerender()
  const input = searchOf(view.tree())
  assert.ok(input, 'the open popover renders a search input')
  assert.equal(input.props.placeholder, '搜索专家（名称 / 描述 / ID）', 'the search placeholder is localized')
  assert.equal(input.props.value, '', 'the query starts empty')
  assert.equal(input.props.autoFocus, true, 'the search input is autofocused')
  assert.equal(input.props['aria-label'], '搜索专家', 'the combobox has an accessible name')

  await flush()
  const baselineCalls = script.calls.length
  input.props.onChange({ target: { value: '视频' } })
  view.rerender()
  assert.deepEqual(optionIds(view.tree()), ['ai-video-script'], 'typing filters to the matching expert')
  assert.equal(findAll(view.tree(), (node) => node?.props?.role === 'option')[0].props['data-active'], 'true',
    'the first selectable match is active for Enter')
  assert.ok(String(findAll(view.tree(), (node) => node?.props?.className === 'wbe-match-count')[0]?.children ?? []).includes('1 / 4'),
    'the title row carries the match / total count')

  searchOf(view.tree()).props.onChange({ target: { value: '不存在' } })
  view.rerender()
  assert.equal(optionIds(view.tree()).length, 0, 'no rows survive a missing query')
  const empty = findAll(view.tree(), (node) => node?.props?.className === 'wbe-empty')[0]
  assert.ok(empty, 'a no-match state is rendered')
  assert.ok(textOf(empty).includes('没有匹配的专家'), 'the empty state is localized')

  searchOf(view.tree()).props.onChange({ target: { value: '视频' } })
  view.rerender()
  const clearButton = findAll(view.tree(), (node) => node?.type === 'button' && node.props.className === 'wbe-search-clear')[0]
  assert.ok(clearButton, 'a non-empty query renders the clear button')
  clearButton.props.onClick()
  view.rerender()
  assert.equal(searchOf(view.tree()).props.value, '', 'the clear button empties the query')
  assert.equal(optionIds(view.tree()).length, SEARCH_TABLE.length, 'clearing restores every expert')
  assert.equal(script.calls.length, baselineCalls, 'search is purely client-side: no request per keystroke')

  // Keyboard Enter on a live session uses the original switch transaction.
  searchOf(view.tree()).props.onChange({ target: { value: '视频' } })
  view.rerender()
  key(searchOf(view.tree()), 'Enter')
  await flush()
  const switchCall = script.calls.find((call) => call.url.endsWith('/api/switch'))
  assert.equal(switchCall?.method, 'POST', 'live-session Enter reaches POST /api/switch')
  assert.deepEqual(switchCall?.body, JSON.stringify({ sessionId: 'sess-search', expertId: 'ai-video-script' }),
    'the keyboard switch POST body is unchanged')
  delete sandbox.fetch
}

// 4f. Search keyboard + IME + staged branch: ArrowDown moves the active
// option, Enter stages it, Escape clears then closes, and composing Enter
// never picks.
{
  const script = makeFetchScript([
    { method: 'GET', url: 'dsh-workbuddy-expert/api/experts', body: { experts: SEARCH_TABLE } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.ExpertSelector, { t, initialData: { experts: SEARCH_TABLE } })

  const buttonOf = (tree) => tree.children.find((child) => child?.type === 'button' && child.props.className === 'wbe-btn')
  const labelOf = (button) => button.children.find((child) => child?.props?.className === 'wbe-btn-label').children.join('')
  const searchOf = (tree) => findAll(tree, (node) => node?.type === 'input' && node.props.className === 'wbe-search')[0]
  const activeOf = (tree) => findAll(tree, (node) => node?.props?.role === 'option' && node.props.className === 'wbe-item')
    .find((item) => item.props['data-active'] === 'true')
  const key = (input, name, native = {}) => input.props.onKeyDown({ key: name, preventDefault() {}, nativeEvent: native })

  await flush()
  const baselineCalls = script.calls.length
  buttonOf(view.tree()).props.onClick()
  view.rerender()
  let input = searchOf(view.tree())
  input.props.onChange({ target: { value: 'ai' } })
  view.rerender()
  assert.equal(activeOf(view.tree()).props['data-option-id'], 'ai-humanizer', 'typing activates the first match')
  key(searchOf(view.tree()), 'ArrowDown')
  view.rerender()
  assert.equal(activeOf(view.tree()).props['data-option-id'], 'ai-video-script', 'ArrowDown moves to the next match')
  key(searchOf(view.tree()), 'Enter')
  view.rerender()
  assert.equal(buttonOf(view.tree()).props['data-staged'], 'true', 'Enter picks the active expert')
  assert.equal(labelOf(buttonOf(view.tree())), '创建后启用 AI 视频脚本创作专家', 'the staged face names the picked expert')
  assert.equal(script.calls.filter((call) => call.method === 'POST').length, 0, 'staged picks never POST')
  const triggerRef = buttonOf(view.tree()).props.ref
  assert.ok(triggerRef !== null && triggerRef !== undefined, 'the trigger carries a focus ref')
  const focusBeforeEscape = triggerRef.focusCalls ?? 0

  // Escape first clears the query, second closes the popover.
  buttonOf(view.tree()).props.onClick()
  view.rerender()
  input = searchOf(view.tree())
  input.props.onChange({ target: { value: '视频' } })
  view.rerender()
  key(searchOf(view.tree()), 'Escape')
  view.rerender()
  assert.ok(searchOf(view.tree()), 'the first Escape keeps the popover open')
  assert.equal(searchOf(view.tree()).props.value, '', 'the first Escape clears the query')
  key(searchOf(view.tree()), 'Escape')
  view.rerender()
  assert.equal(searchOf(view.tree()), undefined, 'the second Escape closes the popover')
  assert.equal((triggerRef.focusCalls ?? 0), focusBeforeEscape + 1, 'closing returns focus to the trigger')

  // IME composition: Enter must not pick while composing.
  buttonOf(view.tree()).props.onClick()
  view.rerender()
  input = searchOf(view.tree())
  input.props.onCompositionStart()
  input.props.onChange({ target: { value: 'shipin' } })
  view.rerender()
  key(searchOf(view.tree()), 'Enter', { isComposing: true })
  view.rerender()
  assert.equal(buttonOf(view.tree()).props['data-staged'], 'true', 'composing Enter leaves the existing draft untouched')
  searchOf(view.tree()).props.onCompositionEnd()
  assert.equal(script.calls.length, baselineCalls, 'search navigation never fetches')
  delete sandbox.fetch
}

// ── 4c. the market page (ticket 08): pure derivations ───────────────────────

assert.equal(mod.localeNameOf({ id: 'x', name: 'Coder', zhName: '程序员' }, 'zh'), '程序员')
assert.equal(mod.localeNameOf({ id: 'x', name: 'Coder', zhName: '程序员' }, 'en'), 'Coder')
assert.equal(mod.localeNameOf({ id: 'x', name: 'Coder' }, 'zh'), 'Coder', 'zh falls back to the base name')
assert.equal(mod.localeNameOf({ id: 'x' }, 'en'), 'x', 'the id is the terminal name fallback')

assert.equal(mod.categoryLabelOf('02-Engineering', 'zh'), '工程开发')
assert.equal(mod.categoryLabelOf('02-Engineering', 'en'), 'Engineering')
assert.equal(mod.categoryLabelOf('99-Future', 'zh'), 'Future', 'unknown keys degrade to the prefix-stripped raw id')
assert.equal(mod.categoryLabelOf('', 'zh'), '')

assert.deepEqual([...mod.categoryChipsOf([
  { id: 'a', category: '04-DataAI' },
  { id: 'b', category: '02-Engineering' },
  { id: 'c', category: '04-DataAI' },
  { id: 'd' },
]).map((chip) => `${chip.id}:${chip.count}`)],
['02-Engineering:1', '04-DataAI:2', `${mod.NO_CATEGORY}:1`],
'category chips: raw ids name-sorted with live counts, uncategorized last')

// Three-way stackable filters: status chip × category chip × search.
const MARKET_TABLE = [
  { id: 'solo-a', name: 'Solo A', zhName: '独甲', description: 'does a', zhDescription: '中文完整描述，比卡片两行长得多。',
    enName: 'Solo A Expert', displayNameZh: '独甲品牌', displayNameEn: 'Solo Brand', version: '2.2.0',
    displayDescriptionEn: 'The complete English display description.',
    tagsZh: ['工程', '测试'], tagsEn: ['Engineering', 'Testing'],
    quickPromptsZh: ['帮我做 A'], quickPromptsEn: ['Help me with A'],
    pluginDir: 'plug-a', skills: ['cut', 'write'], teamSize: 1, category: '02-Engineering', installed: false },
  { id: 'team-1', name: 'Member One', zhName: '成员一', description: 'first member', pluginDir: 'plug-team', skills: ['cut'], teamSize: 3, category: '04-DataAI', installed: true, updatable: true },
  { id: 'team-2', name: 'Member Two', zhName: '成员二', description: 'second member', pluginDir: 'plug-team', skills: [], teamSize: 3, category: '04-DataAI', installed: true },
  { id: 'corrupt-one', name: 'Corrupt', zhName: '坏档', description: 'corrupt export', pluginDir: 'plug-c', skills: [], teamSize: 1, installed: true, broken: true },
]
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'all', '', 'all').map((e) => e.id)],
  ['solo-a', 'team-1', 'team-2', 'corrupt-one'], 'all keeps everything')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'installed', '', 'all').map((e) => e.id)],
  ['team-1', 'team-2', 'corrupt-one'], 'status chip: installed only')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'updatable', '', 'all').map((e) => e.id)],
  ['team-1'], 'status chip: updatable only')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'all', '', '04-DataAI').map((e) => e.id)],
  ['team-1', 'team-2'], 'category chip narrows independently')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'installed', '', '04-DataAI').map((e) => e.id)],
  ['team-1', 'team-2'], 'status × category stack')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'installed', '成员', 'all').map((e) => e.id)],
  ['team-1', 'team-2'], 'status × zh search stack (zh query hits zhName)')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'all', 'member one', 'all').map((e) => e.id)],
  ['team-1'], 'en query hits the base name field')
assert.deepEqual([...mod.filterExperts(MARKET_TABLE, 'all', '工程', 'all').map((e) => e.id)],
  ['solo-a'], 'the category\'s localized label is searchable too')

// Card actions per state: broken → uninstall only (卸载重装 fix).
assert.deepEqual([...mod.cardActionsOf({ installed: false })], ['install'])
assert.deepEqual([...mod.cardActionsOf({ installed: true })], ['uninstall'])
assert.deepEqual([...mod.cardActionsOf({ installed: true, updatable: true })], ['update', 'uninstall'])
assert.deepEqual([...mod.cardActionsOf({ installed: true, broken: true })], ['uninstall'])

assert.deepEqual([...mod.groupCardsByPlugin(MARKET_TABLE).map((group) => [group.pluginDir, group.team])],
  [['plug-a', false], ['plug-team', true], ['plug-c', false]], 'team grouping by source plugin')
assert.equal(mod.groupExpanded({}, 'plug-team', true), true, 'default: expanded under an active filter')
assert.equal(mod.groupExpanded({}, 'plug-team', false), false, 'default: collapsed on the plain browse')
assert.equal(mod.groupExpanded({ 'plug-team': false }, 'plug-team', true), false, 'an explicit fold wins over the default')
const groupStats = mod.groupStatsOf([{ installed: true }, { updatable: true }, { installed: true, updatable: true }, {}])
assert.equal(groupStats.installed, 2)
assert.equal(groupStats.updatable, 2)
assert.equal(groupStats.broken, 0)

// ── 4c-bis. the read-only detail derivations ────────────────────────────────

const DETAIL_EXPERT = {
  id: 'wechat-miniprogram-expert',
  name: 'wechat-miniprogram-expert',
  zhName: '微信小程序开发专家',
  enName: 'WeChat Mini Program Developer',
  description: 'Use when asked to build a WeChat Mini Program.',
  zhDescription: '精通微信小程序原生开发框架与微信生态。',
  displayDescriptionEn: 'Builds native WeChat Mini Programs end to end.',
  displayNameZh: '码小序',
  displayNameEn: 'Minix',
  tagsZh: ['小程序开发', '微信生态'],
  tagsEn: ['Mini Program', 'WeChat'],
  quickPromptsZh: ['帮我开发一个微信小程序'],
  quickPromptsEn: ['Build a WeChat Mini Program'],
  version: '2.2.0',
  category: '02-Engineering',
  skills: ['miniprogram'],
  installed: true,
}
assert.equal(mod.detailTitleOf(DETAIL_EXPERT, 'zh'), '微信小程序开发专家 | 码小序', 'zh detail title: functional name | brand')
assert.equal(mod.detailTitleOf(DETAIL_EXPERT, 'en'), 'WeChat Mini Program Developer | Minix', 'en detail title uses enName | displayNameEn')
assert.equal(mod.detailTitleOf({ id: 'x', zhName: '同名', displayNameZh: '同名' }, 'zh'), '同名',
  'equal functional/brand names collapse to one')
assert.equal(mod.detailTitleOf({ id: 'x', name: 'Coder', displayNameEn: 'Brand' }, 'en'), 'Coder | Brand',
  'en title falls back to the card name when enName is absent')
assert.equal(mod.detailTitleOf({ id: 'x', displayNameZh: '只有品牌' }, 'zh'), 'x | 只有品牌',
  'a brand-only title keeps the id fallback as the functional name')

assert.equal(mod.detailDescriptionOf(DETAIL_EXPERT, 'zh'), '精通微信小程序原生开发框架与微信生态。')
assert.equal(mod.detailDescriptionOf(DETAIL_EXPERT, 'en'), 'Builds native WeChat Mini Programs end to end.')
assert.equal(mod.detailDescriptionOf({ description: 'base', zhDescription: '中文' }, 'en'), 'base',
  'en description falls back to the base description before zh')
assert.equal(mod.detailDescriptionOf({ zhDescription: '中文' }, 'en'), '中文',
  'en description falls back to zh when no English/base text exists')
assert.equal(mod.detailDescriptionOf({ description: 'base' }, 'zh'), 'base',
  'zh description falls back to the base description')

assert.deepEqual([...mod.detailTagsOf(DETAIL_EXPERT, 'zh')], ['小程序开发', '微信生态'])
assert.deepEqual([...mod.detailTagsOf(DETAIL_EXPERT, 'en')], ['Mini Program', 'WeChat'])
assert.deepEqual([...mod.detailTagsOf({ tagsZh: [], tagsEn: ['only en'] }, 'zh')], ['only en'],
  'zh tags fall back to tagsEn')
assert.deepEqual([...mod.detailTagsOf({ tagsZh: ['只有中文'] }, 'en')], ['只有中文'],
  'en tags fall back to tagsZh')
assert.deepEqual([...mod.detailTagsOf({ tagsZh: [' a ', '', 3, 'b'] }, 'zh')], ['a', 'b'],
  'tag lists are trimmed, keep strings only, and preserve order')

assert.deepEqual([...mod.detailPromptsOf(DETAIL_EXPERT, 'zh')], ['帮我开发一个微信小程序'])
assert.deepEqual([...mod.detailPromptsOf(DETAIL_EXPERT, 'en')], ['Build a WeChat Mini Program'])
assert.deepEqual([...mod.detailPromptsOf({ quickPromptsZh: [], quickPromptsEn: ['only en'] }, 'zh')], ['only en'],
  'zh prompts fall back to quickPromptsEn')
assert.deepEqual([...mod.detailPromptsOf({ quickPromptsZh: ['只有中文'] }, 'en')], ['只有中文'],
  'en prompts fall back to quickPromptsZh')
assert.deepEqual([...mod.detailPromptsOf({}, 'en')], [], 'a field-less card yields no prompts, not a crash')

const brokenStatus = mod.detailStatusOf({ broken: true, installed: true }, t)
assert.equal(brokenStatus.kind, 'bad', 'broken wins the status badge')
assert.equal(brokenStatus.text, '导出损坏')
const updStatus = mod.detailStatusOf({ installed: true, updatable: true }, t)
assert.equal(updStatus.kind, 'upd')
assert.equal(updStatus.text, '可更新')
const okStatus = mod.detailStatusOf({ installed: true }, t)
assert.equal(okStatus.kind, 'ok')
assert.equal(okStatus.text, '已装')
const noneStatus = mod.detailStatusOf({}, t)
assert.equal(noneStatus.kind, 'none')
assert.equal(noneStatus.text, '未安装')


// ── 4d. the market page component machine over a scripted /api/state ────────

// The vm realm has no host timers; inert stubs satisfy the confirm/notice
// auto-revert effects without firing anything.
sandbox.setTimeout = () => 0
sandbox.clearTimeout = () => {}

const MARKET_STATE = {
  sourcePath: '~/wb/plugins',
  pathExists: true,
  revision: 7,
  experts: MARKET_TABLE.map(({ broken, ...card }) => card), // broken is client-merged
  installed: [
    { id: 'team-1', dir: '/x/team-1', sourcePath: '~/wb/plugins', pluginDir: 'plug-team', fingerprint: 'f1', importedAt: '2026-01-02T03:04:05Z', updatable: true },
    { id: 'team-2', dir: '/x/team-2', sourcePath: '~/wb/plugins', pluginDir: 'plug-team', fingerprint: 'f2', importedAt: '2026-01-02T03:04:05Z', updatable: false },
    { id: 'corrupt-one', dir: '/x/corrupt-one', sourcePath: '~/wb/plugins', pluginDir: 'plug-c', fingerprint: 'f3', importedAt: '2026-01-02T03:04:05Z', updatable: false },
  ],
  broken: [
    { id: 'corrupt-one', dir: '/x/corrupt-one', reason: '清单缺失，请卸载重装' },
    { id: 'gone-broken', dir: '/x/gone-broken', reason: '清单缺失，请卸载重装' },
  ],
  orphans: [
    { id: 'old-expert', dir: '/x/old-expert', sourcePath: '~/other-source', pluginDir: 'old-plug', importedAt: '2025-12-31T23:59:59Z' },
  ],
  warnings: ['duplicate expert id "x" skipped', 'source path does not exist: ~/nope'],
}

{
  // The POST /api/install answer carries the fresh state inline (engine
  // shape) with solo-a newly installed — no follow-up refetch needed.
  const afterInstall = {
    ...MARKET_STATE,
    revision: 8,
    experts: MARKET_STATE.experts.map((e) => (e.id === 'solo-a' ? { ...e, installed: true, updatable: false } : e)),
    installed: [...MARKET_STATE.installed, { id: 'solo-a', dir: '/x/solo-a', fingerprint: 'f9', importedAt: '2026-02-01T00:00:00Z', updatable: false }],
  }
  const script = makeFetchScript([
    { method: 'POST', url: 'dsh-workbuddy-expert/api/install', body: { id: 'solo-a', changed: true, state: afterInstall } },
  ])
  sandbox.fetch = script.fetchStub
  const view = renderComponent(mod.MarketPage, {
    t, getLocale: () => 'zh', initialState: MARKET_STATE,
  })
  // The expanded tree: component-typed children (cards, rows, group headers)
  // rendered one-shot so host-element queries can see them.
  const page = () => expandTree(view.tree())[0]

  const cardNodes = () => findAll(page(), (n) => n.type === 'li' && n.props.className === 'wbx-card')
  const chipByText = (text) => findAll(page(),
    (n) => n.type === 'button' && n.props.className === 'wbx-chip' && textOf(n).startsWith(text))[0]
  const cardButtons = (card) => findAll(card,
    (n) => n.type === 'button' && n.props.className === 'wbx-btn').filter((b) => textOf(b) !== t('cancel'))

  // Grid: with TEAM_UI_ENABLED=false every expert renders as a flat solo
  // card — no collapsible group header, no team badge.
  let cards = cardNodes()
  assert.deepEqual(cards.map((card) => card.props['data-installed'] === 'true'), [false, true, true, true],
    'cards render with the installed flag; team members shown flat while the team UI is hidden')
  assert.ok(findAll(page(), (n) => n.type === 'button' && n.props.className === 'wbx-group-head').length === 0,
    'no collapsible group header while the team UI is hidden')
  assert.ok(!chipByText(t('filterTeam')), 'the team filter chip is hidden from the toolbar')

  // corrupt-one merged the broken flag: ⚠ mark + uninstall-only actions.
  const corrupt = cards.find((card) => findAll(card, (n) => n.type === 'span' && n.props.className === 'wbx-id')[0].children[0] === 'corrupt-one')
  assert.equal(corrupt.props['data-broken'], 'true')
  assert.ok(findAll(corrupt, (n) => n?.props?.['data-kind'] === 'bad').length >= 1, 'the ⚠ broken mark rides the card')
  assert.deepEqual(cardButtons(corrupt).map((b) => textOf(b)), ['卸载'], 'broken export → uninstall only')

  // Orphans + broken sections render with their provenance.
  const orphanRows = findAll(page(), (n) => n.type === 'li' && n.props.className === 'wbx-orphan')
  assert.equal(orphanRows.length, 2, 'one orphan row + one unmatched broken row')
  assert.ok(String(findAll(orphanRows[1], (n) => n?.props?.className === 'wbx-orphan-meta')[0]?.children[0]).includes('~/other-source'),
    'the orphan row carries its source provenance')
  assert.ok(String(findAll(orphanRows[0], (n) => n?.props?.className === 'wbx-orphan-meta')[0]?.children[0]).includes('清单缺失'),
    'the unmatched broken row carries the host reason')

  // Warnings fold: collapsed by default, expands on click.
  const warnToggle = findAll(page(), (n) => n.type === 'button' && n.props.className === 'wbx-warns-toggle')[0]
  assert.equal(warnToggle.props['aria-expanded'], 'false')
  assert.equal(findAll(page(), (n) => n.type === 'ul' && n.props.className === 'wbx-warns-list').length, 0)
  warnToggle.props.onClick()
  view.rerender()
  assert.equal(findAll(page(), (n) => n.type === 'ul' && n.props.className === 'wbx-warns-list').length, 1,
    'the warnings list expands')

  // Install: confirm pair appears, cancel reverts, confirm POSTs {id}.
  const solo = cards.find((card) => findAll(card, (n) => n.type === 'span' && n.props.className === 'wbx-id')[0].children[0] === 'solo-a')
  const installBtn = cardButtons(solo).find((b) => textOf(b) === '安装')
  installBtn.props.onClick()
  view.rerender()
  let confirm = findAll(page(), (n) => n.type === 'button' && textOf(n) === t('confirmInstall'))[0]
  assert.ok(confirm !== undefined, 'the install swaps in its inline confirmation')
  findAll(page(), (n) => n.type === 'button' && textOf(n) === t('cancel'))[0].props.onClick()
  view.rerender()
  assert.equal(findAll(page(), (n) => n.type === 'button' && textOf(n) === t('confirmInstall')).length, 0,
    'cancel reverts the confirmation')
  cardButtons(solo).find((b) => textOf(b) === '安装').props.onClick()
  view.rerender()
  confirm = findAll(page(), (n) => n.type === 'button' && textOf(n) === t('confirmInstall'))[0]
  confirm.props.onClick()
  await flush()
  view.rerender()
  assert.equal(script.calls.length, 1, 'exactly one POST fired (state adopted from the response)')
  assert.deepEqual(script.calls[0], {
    method: 'POST', url: 'dsh-workbuddy-expert/api/install', body: JSON.stringify({ id: 'solo-a' }),
  }, 'the confirm POSTs the expert id to /api/install')
  cards = cardNodes()
  const soloAfter = cards.find((card) => findAll(card, (n) => n.type === 'span' && n.props.className === 'wbx-id')[0].children[0] === 'solo-a')
  assert.equal(soloAfter.props['data-installed'], 'true', 'the card flips ✓ within the adopted state')
  assert.deepEqual(cardButtons(soloAfter).map((b) => textOf(b)), ['卸载'])

  // Chip filters: 已装 narrows to the installed cards; the category chip
  // stacks on top; 清除筛选 restores.
  chipByText(t('filterInstalled')).props.onClick()
  view.rerender()
  assert.deepEqual(cardNodes().map((card) => findAll(card, (n) => n?.props?.className === 'wbx-id')[0].children[0]),
    ['solo-a', 'team-1', 'team-2', 'corrupt-one'],
    'the installed chip filters the grid (team members stay flat)')
  const dataChip = chipByText(mod.categoryLabelOf('04-DataAI', 'zh'))
  dataChip.props.onClick()
  view.rerender()
  assert.deepEqual(cardNodes().map((card) => findAll(card, (n) => n?.props?.className === 'wbx-id')[0].children[0]),
    ['team-1', 'team-2'], 'status × category stacks')
  chipByText(t('filterAll')).props.onClick()
  chipByText(t('categoryAll')).props.onClick()
  view.rerender()
  assert.equal(cardNodes().length, 4, 'resetting both chips restores the plain browse (all cards flat)')

  // Search: a zh query narrows the grid through the same lane.
  const search = findAll(page(), (n) => n.type === 'input' && n.props.className === 'wbx-search')[0]
  search.props.onChange({ target: { value: '成员一' } })
  view.rerender()
  assert.deepEqual(cardNodes().map((card) => findAll(card, (n) => n?.props?.className === 'wbx-id')[0].children[0]),
    ['team-1'], 'the zh query matches the zhName field')
  delete sandbox.fetch
}

// ── 4e. the read-only expert detail modal ───────────────────────────────────
//
// The card's description is the trigger; the modal is a role="dialog" panel
// with aria-modal/labelledby and the host shortcut context, the full detail
// payload, no action buttons at all, and a working close button. The offline
// stub has no real DOM, so focus-trap / wheel-block behavior stays a manual
// check (the component early-returns when `document` is undefined).
{
  const englishT = makeT(mod.DICTS.en)

  const pageOf = (view) => expandTree(view.tree())[0]
  const cardOf = (view, id) => findAll(pageOf(view), (n) => n.type === 'li' && n.props.className === 'wbx-card')
    .find((card) => findAll(card, (n) => n.type === 'span' && n.props.className === 'wbx-id')[0].children[0] === id)
  const descButtonOf = (view, id) => {
    const card = cardOf(view, id)
    assert.ok(card, `${id}: card rendered`)
    return findAll(card, (n) => n.type === 'button' && n.props.className === 'wbx-desc wbx-desc-btn')[0]
  }
  const openDetail = (view, id) => {
    const button = descButtonOf(view, id)
    assert.ok(button, `${id}: the description renders as a detail button`)
    assert.equal(button.props['aria-haspopup'], 'dialog', `${id}: the trigger advertises the dialog`)
    button.props.onClick()
    view.rerender()
    return findAll(pageOf(view), (n) => n.props.role === 'dialog')[0]
  }

  const zhView = renderComponent(mod.MarketPage, { t, getLocale: () => 'zh', initialState: MARKET_STATE })
  let dialog = openDetail(zhView, 'solo-a')
  assert.ok(dialog, 'clicking the description opens a dialog')
  assert.equal(dialog.props['aria-modal'], 'true')
  assert.equal(dialog.props['data-shortcut-modal'], 'expert-detail', 'the host shortcut context is declared')
  const dialogTitle = findAll(dialog, (n) => n.type === 'h2' && n.props.className === 'wbx-detail-title')[0]
  assert.equal(dialog.props['aria-labelledby'], dialogTitle.props.id, 'aria-labelledby points at the title')
  assert.equal(findAll(dialog, (n) => n.props.className === 'wbx-detail-body')[0].props.tabIndex, undefined,
    'the scroll body is not tabbable: the close button is the only focusable element')
  assert.ok(textOf(dialog).includes('独甲 | 独甲品牌'), 'zh title: functional name | brand')
  assert.ok(textOf(dialog).includes('中文完整描述，比卡片两行长得多。'), 'the full zh description is shown')
  assert.ok(textOf(dialog).includes('工程') && textOf(dialog).includes('测试'), 'tags render as chips')
  assert.ok(textOf(dialog).includes('2.2.0'), 'version renders in the meta grid')
  assert.ok(textOf(dialog).includes('工程开发'), 'the localized category renders')
  assert.ok(textOf(dialog).includes('技能'), 'the skills label renders')
  assert.ok(textOf(dialog).includes('2 个'), 'the skills count renders with the localized unit')
  assert.ok(textOf(dialog).includes('帮我做 A'), 'quick prompts render')
  assert.ok(textOf(dialog).includes('solo-a'), 'local id renders under 更多')
  assert.ok(textOf(dialog).includes('plug-a'), 'the source plugin renders when it differs from the id')
  assert.equal(findAll(dialog, (n) => typeof n.props?.className === 'string' &&
    n.props.className.split(/\s+/).includes('wbx-btn')).length, 0,
  'the modal contains no action buttons (read-only boundary)')

  findAll(dialog, (n) => n.type === 'button' && n.props.className === 'wbx-detail-close')[0].props.onClick()
  zhView.rerender()
  assert.equal(findAll(pageOf(zhView), (n) => n.props.role === 'dialog').length, 0, 'the close button closes the modal')

  // Broken card: the description slot carries the host reason; the modal
  // REPLACES the description with it, mirroring the card.
  dialog = openDetail(zhView, 'corrupt-one')
  assert.ok(textOf(dialog).includes('清单缺失，请卸载重装'), 'the broken reason rides the modal')
  assert.ok(!textOf(dialog).includes('corrupt export'),
    'a broken card does not show the source description in the modal')
  findAll(dialog, (n) => n.type === 'button' && n.props.className === 'wbx-detail-close')[0].props.onClick()
  zhView.rerender()

  // Field-less card: no tags section, no prompts heading, no empty titles.
  dialog = openDetail(zhView, 'team-2')
  assert.equal(findAll(dialog, (n) => n.props.className === 'wbx-detail-tags').length, 0,
    'a tag-less card hides the whole chip row')
  assert.ok(!textOf(dialog).includes(t('detailPrompts')), 'a prompt-less card hides the section heading')
  assert.ok(textOf(dialog).includes(t('installedStamp')), 'the status badge still renders')
  assert.ok(textOf(dialog).includes('—'), 'a missing version renders the dash, not an empty cell')
  findAll(dialog, (n) => n.type === 'button' && n.props.className === 'wbx-detail-close')[0].props.onClick()
  zhView.rerender()

  // Card trigger edge cases: no description and no broken reason → no button;
  // a broken card with no reason falls back to the export-broken stamp.
  const emptyCardTree = expandTree({
    type: mod.ExpertCard,
    props: { t, expert: { id: 'empty-card', name: 'Empty', description: '', teamSize: 1 }, localeId: 'zh' },
  })
  assert.equal(findAll(emptyCardTree, (n) => n.type === 'button' && n.props.className === 'wbx-desc wbx-desc-btn').length, 0,
    'an empty description renders no detail trigger')
  const brokenCardTree = expandTree({
    type: mod.ExpertCard,
    props: {
      t, localeId: 'zh',
      expert: { id: 'broken-card', name: 'Broken', description: 'stale text', broken: true, teamSize: 1 },
    },
  })
  const brokenBtn = findAll(brokenCardTree, (n) => n.type === 'button' && n.props.className === 'wbx-desc wbx-desc-btn')[0]
  assert.ok(brokenBtn, 'a broken card keeps its clickable description slot')
  assert.equal(textOf(brokenBtn), t('exportBrokenStamp'), 'an empty brokenReason falls back to the export-broken stamp')

  // English locale: enName | displayNameEn and displayDescriptionEn.
  const enView = renderComponent(mod.MarketPage, { t: englishT, getLocale: () => 'en', initialState: MARKET_STATE })
  dialog = openDetail(enView, 'solo-a')
  assert.ok(textOf(dialog).includes('Solo A Expert | Solo Brand'), 'en title uses enName | displayNameEn')
  assert.ok(textOf(dialog).includes('The complete English display description.'),
    'en description prefers displayDescriptionEn')
  assert.ok(textOf(dialog).includes('Engineering') && textOf(dialog).includes('Testing'), 'en tags render')
  assert.ok(textOf(dialog).includes('Help me with A'), 'en quick prompts render')
}

delete sandbox.setTimeout
delete sandbox.clearTimeout


function makeDocumentStub() {
  const tags = []
  return {
    tags,
    head: { appendChild(tag) { tags.push(tag) } },
    createElement() {
      const tag = {
        dataset: {},
        textContent: '',
        remove() { const i = tags.indexOf(tag); if (i >= 0) tags.splice(i, 1) },
      }
      return tag
    },
    querySelector(selector) {
      const match = /^style\[data-plugin-css="(.*)"\]$/.exec(selector)
      return match === null ? null : tags.find((tag) => tag.dataset.pluginCss === match[1]) ?? null
    },
    addEventListener() {},
    removeEventListener() {},
  }
}

{
  const document = makeDocumentStub()
  // The bundle runs in the vm realm: its `document` resolves against the
  // sandbox, so the stub is installed there.
  sandbox.document = document
  const seatSetups = new Map()
  const renderedBySeat = new Map()
  const disposedOrder = []
  const selectedPanels = []
  const layout = {
    panelInfo: { getSnapshot: () => ({ activePanelId: mod.PAGE_ID }) },
    selectPanel: (id) => selectedPanels.push(id),
  }
  const knownSeats = [
    'conversation.input.left', 'settings.section', 'plugins.row.config',
    'main', 'sidebar.panellist',
  ]
  const slots = {
    inject(seat, setup) {
      assert.ok(knownSeats.includes(seat), `known seat: ${seat}`)
      seatSetups.set(seat, setup)
      const off = setup() // the runtime runs the setup at inject time
      return () => { seatSetups.delete(seat); if (typeof off === 'function') off() }
    },
    register(definition, render) {
      assert.ok(knownSeats.includes(definition.name), `known slot name: ${definition.name}`)
      if (definition.name === 'plugins.row.config') {
        assert.equal(definition.key, mod.ROW_CONFIG_KEY,
          'the row-config cell is keyed by package#rowId as the patch declares')
      }
      if (definition.name === 'main') {
        assert.equal(definition.key, mod.PAGE_ID,
          'the page panel is keyed by the rail row id it serves')
      }
      if (definition.name === 'sidebar.panellist') {
        assert.equal(definition.id, mod.PAGE_ID,
          'the rail row id equals the main panel key')
        assert.equal(definition.order, 1, 'the rail row sits directly below the Plugins row (order 0)')
        assert.equal(typeof definition.label, 'function', 'the rail label is a thunk the shell re-reads')
        assert.equal(definition.label(), mod.DICTS.zh.nav, 'the label is the section label')
      }
      renderedBySeat.set(definition.name, render)
      return () => {
        disposedOrder.push(definition.name)
        renderedBySeat.delete(definition.name)
      }
    },
  }
  const ctx = {
    slots,
    logger: { warn: (message) => { throw new Error(message) } },
    get: (key) => key === 'layout' ? layout : undefined,
  }
  const dispose = mod.apply(ctx)
  assert.equal(typeof seatSetups.get('conversation.input.left') === 'function' &&
    typeof renderedBySeat.get('conversation.input.left') === 'function', true,
    'inject ran the setup and the composer seat registered')
  assert.equal(typeof seatSetups.get('settings.section') === 'function' &&
    typeof renderedBySeat.get('settings.section') === 'function', true,
    'the settings.section seat registered (ticket 08)')
  assert.equal(typeof seatSetups.get('plugins.row.config') === 'function' &&
    typeof renderedBySeat.get('plugins.row.config') === 'function', true,
    'the plugins.row.config keyed seat registered')
  assert.equal(typeof seatSetups.get('main') === 'function' &&
    typeof renderedBySeat.get('main') === 'function', true,
    'the main panel registered once both seats were declared')
  assert.equal(typeof seatSetups.get('sidebar.panellist') === 'function' &&
    typeof renderedBySeat.get('sidebar.panellist') === 'function', true,
    'the rail row registered beside its panel')

  // One style tag per feature namespace: .wbe- selector + .wbx- market + .wbr-
  // row config + .wbp- page host.
  assert.equal(document.tags.length, 4, 'all four scoped style tags are injected')
  assert.ok(document.tags.every((tag) => tag.dataset.plugin === 'dsh-workbuddy-expert'))
  assert.ok(document.tags.some((tag) => tag.textContent.includes('.wbe-btn')), 'the selector CSS rides one tag')
  assert.ok(document.tags.some((tag) => tag.textContent.includes('.wbx-chip')), 'the market CSS rides another tag')
  assert.ok(document.tags.some((tag) => tag.textContent.includes('.wbr-input')), 'the row-config CSS rides the third tag')
  assert.ok(document.tags.some((tag) => tag.textContent.includes('.wbp-host')), 'the page-host CSS rides the fourth tag')

  const tree = renderedBySeat.get('conversation.input.left')({ session: { id: 's' } })
  assert.equal(tree.type, mod.ExpertSelector, 'the composer seat renders the selector component')
  assert.equal(tree.props.session.id, 's')

  const page = renderedBySeat.get('settings.section')()
  assert.equal(page.type, mod.MarketPage, 'the settings seat renders the market page')

  const rowSummary = renderedBySeat.get('plugins.row.config')({ view: 'summary' })
  assert.equal(rowSummary.type, mod.RowConfigPage, 'the keyed seat renders the row-config component')
  assert.equal(rowSummary.props.view, 'summary', 'the dispatch view rides the props')

  // The page door renders the SAME market page inside the page-host wrapper.
  const pageDoor = renderedBySeat.get('main')()
  assert.equal(pageDoor.type, 'div')
  assert.equal(pageDoor.props.className, 'wbp-host', 'the panel owns the scroll container')
  assert.equal(pageDoor.children[0].type, mod.MarketPage, 'the page door renders the market page')

  // The rail glyph is a decorative currentColor svg sized by the shell.
  const iconDoor = renderedBySeat.get('sidebar.panellist')({ size: 20, active: true })
  assert.equal(iconDoor.type, mod.PageIcon, 'the rail row renders the page glyph')
  const icon = mod.PageIcon({ size: 20, active: true })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 20, 'the glyph takes the rail size')
  assert.equal(icon.props['aria-hidden'], 'true', 'the label on the slot entry is the accessible name')
  assert.equal(icon.props.style.opacity, 1, 'the selected state is reflected')

  // activeMainPanelId(): the one probe of layout.panelInfo, every gap → null.
  assert.equal(mod.activeMainPanelId({ panelInfo: { getSnapshot: () => ({ activePanelId: 'conversation' }) } }),
    'conversation', 'the helper returns another panel id unchanged')
  assert.equal(mod.activeMainPanelId({}), null, 'a layout without panelInfo answers null')
  assert.equal(mod.activeMainPanelId({ panelInfo: null }), null, 'a null panelInfo answers null')
  assert.equal(mod.activeMainPanelId(null), null, 'a missing layout answers null')
  assert.equal(mod.activeMainPanelId({ panelInfo: { getSnapshot() { throw new Error('gone') } } }),
    null, 'a throwing snapshot answers null')

  dispose()
  assert.equal(document.tags.length, 0, 'the disposer removes every style tag')
  assert.equal(renderedBySeat.size, 0, 'the disposer drops every slot registration')
  assert.deepEqual(disposedOrder.slice(-2), ['sidebar.panellist', 'main'],
    'release order: the rail row goes before its panel')
  assert.deepEqual(selectedPanels, [null],
    'an active page door hands the frame back to the Conversation on release')

  // Re-apply after dispose is idempotent (fresh tags, fresh registrations).
  const beforeSecondDispose = selectedPanels.length
  const dispose2 = mod.apply(ctx)
  assert.equal(document.tags.length, 4)
  assert.equal(renderedBySeat.size, 5, 'the pair re-registers together')
  // A door released while ANOTHER main panel is active must not steal the
  // frame back to the Conversation.
  layout.panelInfo = { getSnapshot: () => ({ activePanelId: 'conversation' }) }
  dispose2()
  assert.equal(document.tags.length, 0)
  assert.equal(selectedPanels.length, beforeSecondDispose,
    'a door released while another panel is active is left untouched')

  // The same holds when the host exposes no panelInfo at all.
  layout.panelInfo = undefined
  const dispose3 = mod.apply(ctx)
  dispose3()
  assert.equal(selectedPanels.length, beforeSecondDispose,
    'a host without panelInfo lets the frame own the fallback')
}

// A host that declares only ONE of the two seats (or neither) must keep the
// three original seats and register no page door: the pair is atomic.
function assertPageDoorNeedsBothSeats (declared) {
  const document = makeDocumentStub()
  sandbox.document = document
  const registered = []
  const slots = {
    inject(seat, setup) {
      if ((seat === 'main' || seat === 'sidebar.panellist') && !declared.includes(seat)) return () => {}
      const off = setup()
      return () => { if (typeof off === 'function') off() }
    },
    register(definition) {
      registered.push(definition.name)
      return () => {}
    },
  }
  const dispose = mod.apply({ slots, logger: { warn: () => {} }, get: () => undefined })
  assert.deepEqual(registered, ['conversation.input.left', 'settings.section', 'plugins.row.config'],
    `the page door stays unregistered with [${declared.join(', ') || 'no seats'}] declared`)
  assert.equal(document.tags.length, 4, 'the page stylesheet still ships (unconditional tag, like its siblings)')
  dispose()
  assert.equal(document.tags.length, 0)
  delete sandbox.document
}
assertPageDoorNeedsBothSeats([])
assertPageDoorNeedsBothSeats(['main'])
assertPageDoorNeedsBothSeats(['sidebar.panellist'])

// ── 5b. the row configuration component machine ─────────────────────────────

// The notice-fade effect needs timers in the vm realm (inert stubs — the
// fade itself is not under test here).
sandbox.setTimeout = () => 0
sandbox.clearTimeout = () => {}

{
  const inputOf = (tree) => findAll(tree, (node) => node.type === 'input' && node.props.className === 'wbr-input')[0]
  const buttonByLabel = (tree, label) =>
    findAll(tree, (node) => node.type === 'button' && textOf(node) === label)[0]
  const noticeOf = (tree) => findAll(tree, (node) => node?.props?.className === 'wbr-notice')[0]

  // The dispatch views.
  assert.equal(textOf(mod.RowConfigPage({ t, view: 'summary' })), 'WorkBuddy 专家源目录与导入设置',
    'the summary view renders the fallback description line')
  assert.ok(String(textOf(expandTree(mod.RowConfigPage({ t, view: 'page' }))[0])).includes('配置表单不可用'),
    'the page view without a form degrades to the unavailable note')
  assert.ok(String(textOf(expandTree(mod.RowConfigPage({ t, view: 'page', formOverride: { state: { status: 'idle' }, mutate() {} } }))[0]))
    .includes('正在读取配置'), 'an idle form state renders the loading note')

  // The editor machine over a scripted form binding. RowConfigForm renders
  // DIRECTLY (persistent hook instance — expandTree's throwaway context
  // would reset useState every expansion).
  const mutateCalls = []
  const makeForm = (state, answer = true) => ({
    state,
    mutate(ops, revision) {
      mutateCalls.push({ ops, revision })
      return answer === 'reject' ? Promise.reject(new Error('wire down')) : Promise.resolve(answer)
    },
  })
  const DEFAULT = '~/.workbuddy/plugins/marketplaces/experts/plugins'
  const readyState = (over = {}) => ({
    status: 'ready', revision: 3, writable: true,
    value: { sourcePath: DEFAULT }, base: { sourcePath: DEFAULT }, user: {},
    ...over,
  })

  const view = renderComponent(mod.RowConfigForm, { t, form: makeForm(readyState()) })
  let tree = view.tree()
  assert.equal(inputOf(tree).props.value, DEFAULT, 'the draft seeds from the live value')
  assert.equal(buttonByLabel(tree, '保存').props.disabled, true, 'save is disabled while the draft matches the value')
  assert.equal(buttonByLabel(tree, '恢复默认'), undefined, 'no reset button without a user override')
  assert.ok(textOf(tree).includes(DEFAULT), 'the hint names the default path')

  // Typing diverges: save enables, click → set op with the form's revision.
  inputOf(tree).props.onChange({ target: { value: '~/summoned' } })
  view.rerender()
  tree = view.tree()
  assert.equal(buttonByLabel(tree, '保存').props.disabled, false, 'save enables on divergence')
  buttonByLabel(tree, '保存').props.onClick()
  view.rerender()
  await flush()
  view.rerender()
  tree = view.tree()
  assert.equal(JSON.stringify(mutateCalls[0].ops), JSON.stringify([{ op: 'set', path: ['sourcePath'], value: '~/summoned' }]),
    'save mutates the sourcePath field')
  assert.equal(mutateCalls[0].revision, 3, 'the mutation carries the form revision for conflict protection')
  assert.equal(noticeOf(tree)?.props['data-kind'], 'ok', 'an accepted write shows the ok notice')

  // A refused write (conflict/recovery) shows the error notice.
  mutateCalls.length = 0
  const conflictView = renderComponent(mod.RowConfigForm, { t, form: makeForm(readyState(), false) })
  let ctree = conflictView.tree()
  inputOf(ctree).props.onChange({ target: { value: '~/other' } })
  conflictView.rerender()
  buttonByLabel(conflictView.tree(), '保存').props.onClick()
  await flush()
  conflictView.rerender()
  ctree = conflictView.tree()
  assert.equal(noticeOf(ctree)?.props['data-kind'], 'error', 'a refused write shows the error notice')
  assert.ok(String(textOf(noticeOf(ctree))).includes('其他页面修改'), 'the refusal names the racing-writer cause')

  // An override state offers Reset; clicking unsets the user override.
  mutateCalls.length = 0
  const overrideState = readyState({ value: { sourcePath: '~/custom' }, user: { sourcePath: '~/custom' } })
  const resetView = renderComponent(mod.RowConfigForm, { t, form: makeForm(overrideState) })
  let rtree = resetView.tree()
  const resetButton = buttonByLabel(rtree, '恢复默认')
  assert.ok(resetButton !== undefined, 'a user override offers the reset button')
  resetButton.props.onClick()
  await flush()
  resetView.rerender()
  assert.equal(JSON.stringify(mutateCalls[0].ops), JSON.stringify([{ op: 'unset', path: ['sourcePath'] }]),
    'reset unsets the override')
  assert.equal(noticeOf(resetView.tree())?.props['data-kind'], 'ok')

  // A non-diverged draft re-adopts host-side value moves (market-page parity).
  const adoptView = renderComponent(mod.RowConfigForm, { t, form: makeForm(readyState()) })
  adoptView.setProps({ form: makeForm(readyState({ value: { sourcePath: '~/moved-elsewhere' }, revision: 4 })) })
  adoptView.rerender()
  assert.equal(inputOf(adoptView.tree()).props.value, '~/moved-elsewhere',
    'an undiverged draft follows the host value')

  // A diverged draft survives the same move (no clobber).
  const keepView = renderComponent(mod.RowConfigForm, { t, form: makeForm(readyState()) })
  inputOf(keepView.tree()).props.onChange({ target: { value: '~/mine' } })
  keepView.rerender()
  keepView.setProps({ form: makeForm(readyState({ value: { sourcePath: '~/moved-elsewhere' }, revision: 4 })) })
  keepView.rerender()
  assert.equal(inputOf(keepView.tree()).props.value, '~/mine',
    'a diverged draft is never clobbered by a host value move')

  // Read-only form: disabled input + the override note.
  const roView = renderComponent(mod.RowConfigForm, { t, form: makeForm(readyState({ writable: false })) })
  const roTree = roView.tree()
  assert.equal(inputOf(roTree).props.disabled, true, 'a read-only form disables the input')
  assert.ok(String(textOf(roTree)).includes('不允许在此编辑'), 'the read-only note renders')

  // A rejected mutation surfaces its message.
  mutateCalls.length = 0
  const failView = renderComponent(mod.RowConfigForm, { t, form: makeForm(readyState(), 'reject') })
  inputOf(failView.tree()).props.onChange({ target: { value: '~/x' } })
  failView.rerender()
  buttonByLabel(failView.tree(), '保存').props.onClick()
  await flush()
  failView.rerender()
  assert.ok(String(textOf(noticeOf(failView.tree()))).includes('wire down'),
    'a wire failure surfaces the error message')
}

// ── 6. selector routes over a fake webServer ─────────────────────────────────

const { mountSelectorRoutes } = await import(join(root, 'src', 'selector-routes.js'))

function makeFakeServer() {
  const routes = new Map()
  return {
    routes,
    register(route) {
      const key = `${route.kind} ${route.path}`
      if (routes.has(key)) throw new Error(`duplicate route ${key}`)
      routes.set(key, route)
      return () => routes.delete(key)
    },
  }
}

function makeResponse() {
  const res = { status: null, headers: null, chunks: [], ended: false }
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers }
  res.end = (chunk) => { if (chunk !== undefined && chunk !== null) res.chunks.push(chunk); res.ended = true }
  Object.defineProperty(res, 'body', {
    get: () => res.chunks.map((chunk) => (typeof chunk === 'string' ? chunk : '')).join(''),
  })
  return res
}

function makeRequest({ method = 'GET', url = '/', headers = {}, chunks } = {}) {
  const request = { method, url, headers }
  if (chunks !== undefined) {
    // Symbol.asyncIterator must be a METHOD (for-await calls it to obtain
    // the iterator), so hand it a function returning the async generator.
    request[Symbol.asyncIterator] = () => (async function* () { for (const chunk of chunks) yield chunk })()
  }
  return request
}

const SAME_ORIGIN = { origin: 'http://127.0.0.1:3080', host: '127.0.0.1:3080' }

{
  const experts = [{ id: 'editor', displayName: '剪辑师', order: 10 }, { id: 'bad', broken: 'role.md missing' }]
  const registry = { list: async () => ({ experts, warnings: ['w1'] }) }
  const switchCalls = []
  const composeCalls = []
  const clearCalls = []
  const agent = { id: 'sess-1' }
  const switcher = {
    switch: async (a, expertId) => { switchCalls.push([a.id, expertId]); return { kind: 'success', text: 'ok' } },
    clear: async (a) => { clearCalls.push([a.id]); return { kind: 'success', text: 'cleared' } },
    stateOf: (sessionId) => (sessionId === 'sess-1' ? { id: 'editor' } : undefined),
    composeForCreation: async (a, expertId) => { composeCalls.push([a.id, expertId]); return { kind: 'success', text: 'ok' } },
  }
  let resolveAgentCalls = 0
  const resolveAgent = (sessionId) => { resolveAgentCalls += 1; return sessionId === 'gone' ? undefined : { id: sessionId } }

  const server = makeFakeServer()
  const dispose = mountSelectorRoutes({ webServer: server }, { registry, switcher, resolveAgent })
  assert.deepEqual([...server.routes.keys()].sort(), [
    'exact /dsh-workbuddy-expert/api/after-create',
    'exact /dsh-workbuddy-expert/api/clear',
    'exact /dsh-workbuddy-expert/api/expert-avatar',
    'exact /dsh-workbuddy-expert/api/experts',
    'exact /dsh-workbuddy-expert/api/switch',
  ], 'exactly the five selector routes registered')

  const route = (path) => server.routes.get(`exact ${path}`).handler

  // GET without sessionId: full table incl. broken rows, no current.
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/experts')(makeRequest({ url: '/dsh-workbuddy-expert/api/experts' }), res)
    assert.equal(res.status, 200)
    assert.equal(res.headers['cache-control'], 'no-store', 'no-store on the JSON GET')
    const body = JSON.parse(res.body)
    assert.deepEqual(body.experts, experts, 'broken rows ride the table')
    assert.deepEqual(body.warnings, ['w1'])
    assert.equal(body.currentExpertId, undefined, 'no sessionId → no current field')
  }

  // GET with sessionId: stateOf-backed currentExpertId (null when unknown).
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/experts')(
      makeRequest({ url: '/dsh-workbuddy-expert/api/experts?sessionId=sess-1' }), res)
    assert.equal(JSON.parse(res.body).currentExpertId, 'editor')
    const res2 = makeResponse()
    await route('/dsh-workbuddy-expert/api/experts')(
      makeRequest({ url: '/dsh-workbuddy-expert/api/experts?sessionId=other' }), res2)
    assert.equal(JSON.parse(res2.body).currentExpertId, null, 'unknown session → null, not undefined')
  }

  // POST /api/switch: delegation + same-origin guard + body validation.
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: [JSON.stringify({ sessionId: 'sess-1', expertId: 'editor' })] }), res)
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), { kind: 'success', text: 'ok' })
    assert.deepEqual(switchCalls, [['sess-1', 'editor']], 'the switcher received the resolved agent')
    assert.equal(resolveAgentCalls, 1)
  }
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(makeRequest({ method: 'GET' }), res)
    assert.equal(res.status, 405, 'non-POST rejected')
    const res2 = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: { origin: 'http://evil.invalid', host: 'x.invalid' }, chunks: ['{}'] }), res2)
    assert.equal(res2.status, 403, 'cross-origin POST rejected')
    // The Desktop build's proxy strips origin/host before the in-process
    // host sees the request (#648) — absence passes the fence.
    const resProxy = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: {}, chunks: [JSON.stringify({ sessionId: 'sess-1', expertId: 'editor' })] }), resProxy)
    assert.equal(resProxy.status, 200, 'a POST without Origin/Host (the Desktop proxy shape) is allowed')
    assert.deepEqual(switchCalls.at(-1), ['sess-1', 'editor'], 'the proxy-shaped POST still delegates')
    const resRebind = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: { origin: 'http://evil.invalid', host: 'evil.invalid' }, chunks: ['{}'] }), resRebind)
    assert.equal(resRebind.status, 403, 'a matching Origin/Host pair on a non-loopback authority is refused (rebinding)')
    const res3 = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: [JSON.stringify({ sessionId: 'sess-1' })] }), res3)
    assert.equal(res3.status, 400, 'missing expertId rejected')
    const res4 = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: ['x'.repeat(5000)] }), res4)
    assert.equal(res4.status, 400, 'bodies over 4 KiB rejected')
  }

  // POST /api/after-create: composeForCreation on the just-created agent.
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/after-create')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: [JSON.stringify({ sessionId: 'fresh', expertId: 'editor' })] }), res)
    assert.equal(res.status, 200)
    assert.deepEqual(composeCalls, [['fresh', 'editor']], 'after-create delegates to composeForCreation')
  }

  // POST /api/clear: delegation + guards + sessionId-only body validation.
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/clear')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: [JSON.stringify({ sessionId: 'sess-1' })] }), res)
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), { kind: 'success', text: 'cleared' })
    assert.deepEqual(clearCalls, [['sess-1']], 'clear received the resolved agent')
    const res2 = makeResponse()
    await route('/dsh-workbuddy-expert/api/clear')(makeRequest({ method: 'GET' }), res2)
    assert.equal(res2.status, 405, 'non-POST rejected on clear')
    const res3 = makeResponse()
    await route('/dsh-workbuddy-expert/api/clear')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: ['{}'] }), res3)
    assert.equal(res3.status, 400, 'missing sessionId rejected on clear')
  }

  // Unresolvable agent: a clean domain error, never a crash.
  {
    const res = makeResponse()
    await route('/dsh-workbuddy-expert/api/switch')(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: [JSON.stringify({ sessionId: 'gone', expertId: 'editor' })] }), res)
    assert.equal(res.status, 200)
    const body = JSON.parse(res.body)
    assert.equal(body.kind, 'error')
    assert.ok(body.text.includes('no live agent'))
  }

  // Domain error from the switcher stays HTTP 200 (transport succeeded).
  {
    const failing = { ...switcher, switch: async () => ({ kind: 'error', text: '无此可用专家' }) }
    const server2 = makeFakeServer()
    mountSelectorRoutes({ webServer: server2 }, { registry, switcher: failing, resolveAgent })
    const res = makeResponse()
    await server2.routes.get('exact /dsh-workbuddy-expert/api/switch').handler(
      makeRequest({ method: 'POST', headers: SAME_ORIGIN, chunks: [JSON.stringify({ sessionId: 'sess-1', expertId: 'nope' })] }), res)
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), { kind: 'error', text: '无此可用专家' })
  }

  // Disposal drops every route.
  dispose()
  assert.equal(server.routes.size, 0)
}

console.log('smoke-client: all checks passed')
