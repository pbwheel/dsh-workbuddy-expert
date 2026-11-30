/**
 * Offline smoke checks for the WorkBuddy importer segment (ticket 06) —
 * no browser, no live profile, zero dependencies:
 * `node scripts/smoke-importer.mjs`.
 *
 *   1. scanner over the pathology fixture: a CRLF solo expert, a
 *      three-agent team with per-member avatars + team.png, a `git:`
 *      duplicate directory, a cross-plugin same-id pair (first-wins),
 *      and a skills subdirectory without SKILL.md — plus the shared
 *      sanitize pipeline (registered-variable whitelist, `\r`-free
 *      personas) and tilde expansion rules;
 *   2. catalog fingerprint + cache: auto-rescan on an edit of an
 *      EXISTING agent file, on a NEW agent file inside an existing
 *      plugin, and on a plugin.json edit; cache hits re-read zero
 *      content; invalidate() forces a rescan; concurrent misses
 *      coalesce into one scan;
 *   3. settings mount against a fake settings service + fake
 *      schemastery: base default, raw `~` storage, nonexistent path
 *      allowed, watcher dropping the cache on a sourcePath change;
 *   4. routes over a fake webServer with duck-typed request/response:
 *      /api/state shape (cards with id/name/zhName/description/
 *      zhDescription/skills/avatarUrl/pluginDir/teamSize/category,
 *      sourcePath raw, pathExists, warnings, no-store), nonexistent
 *      sourcePath → pathExists=false + warning, /api/refresh,
 *      same-origin rejection + 405 + the 4 KiB body cap, and full
 *      disposal;
 *   5. avatar route: byte-exact PNG stream (image/png + max-age=60 +
 *      content-length), the uniform 404 (unknown id, ID_RE reject,
 *      missing id, PNG-less expert), and a declared plugin.json avatar
 *      escaping the source root via `..` → 404 while an innocent avatar
 *      in the same tree still serves identical bytes;
 *   6. mountImporter end-to-end against a fake ctx when — and only
 *      when — a real dsh harness is resolvable on this machine (the
 *      schemastery resolver's tier list); skipped silently otherwise
 *      (this section reports, it never gates).
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

const root = new URL('..', import.meta.url).pathname

// ── 1. scanner over the pathology fixture ───────────────────────────────────

const { DEFAULT_SOURCE_PATH, ID_RE, expandTildePath, scanWorkbuddyRoot } =
  await import(join(root, 'src', 'importer', 'scanner.js'))
const { REGISTERED_PROMPT_VARIABLES } = await import(join(root, 'src', 'sanitize.js'))

assert.equal(DEFAULT_SOURCE_PATH, '~/.workbuddy/plugins/marketplaces/experts/plugins',
  'default source path is the raw tilde string, echoed verbatim')
assert.equal(expandTildePath('~'), homedir(), 'bare tilde expands')
assert.equal(expandTildePath('~/plugins'), join(homedir(), 'plugins'), 'tilde prefix expands')
assert.equal(expandTildePath('/absolute/path'), '/absolute/path', 'absolute path untouched')
assert.equal(expandTildePath('~foo/bar'), '~foo/bar', 'other-user tilde untouched')

assert.deepEqual(await scanWorkbuddyRoot('/definitely/not/scanned/yet'),
  { experts: [], warnings: [] },
  'missing root → empty table with NO scanner warning (the state layer owns the pathExists warning)')

/** Complete {{…}} group names in a persona. */
const templateGroupsOf = (text) => [...text.matchAll(/\{\{([^{}]*)\}\}/g)].map((match) => match[1])

const fixtureRoot = mkdtempSync(join(tmpdir(), 'dsh-wbe-importer-scan-'))
const FIXTURE_PNG = Buffer.from('89504e470d0a1a0a-fixture-png')

/** Write one fixture file, creating parent directories as needed. */
function fixtureWrite(relative, content) {
  const path = join(fixtureRoot, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

// Solo expert #1: skills (one subdir WITHOUT SKILL.md + an empty one) +
// rules + PNG + template variables + full plugin.json metadata.
fixtureWrite('solo-one/agents/solo-one.md', [
  '---',
  'name: solo-one',
  'description: Use when asked to review code paths end to end.',
  'displayName:',
  '  en: "Solo One"',
  '  zh: "独奏一号"',
  '---',
  '',
  '# 评审专家',
  '',
  '模板变量 {{model}} 与 {{provider}} 已注册，保留原样。',
  '未注册组必须拆括号：{{ y: -2 }}、{{ github.sha }}、{{ cwd }}（带空格同样未注册）。',
  '嵌套大括号 {{ {a:1} }}、三连 {{{ ninja }}} 都不允许让插值器抛错。',
  '',
].join('\n'))
fixtureWrite('solo-one/rules/quality.md', '---\ndescription: quality gate\n---\n\n规则正文：所有输出必须自证。规则里的 {{ item.name }} 同样要被转义。\n')
fixtureWrite('solo-one/skills/main-skill/SKILL.md', 'SKILL: main\n')
fixtureWrite('solo-one/skills/references/data.md', 'reference data with no SKILL.md\n')
mkdirSync(join(fixtureRoot, 'solo-one', 'skills', 'empty-skill'), { recursive: true })
fixtureWrite('solo-one/avatars/solo-one.png', FIXTURE_PNG)
fixtureWrite('solo-one/.codebuddy-plugin/plugin.json', JSON.stringify({
  name: 'solo-one',
  version: '2.2.0',
  profession: { en: 'Solo Review Expert', zh: '评审专家' },
  displayName: { en: 'Solo Brand', zh: '独奏品牌' },
  displayDescription: { en: 'English display', zh: '来自 plugin.json 的中文描述。' },
  tags: [
    { zh: '代码评审', en: 'Code Review' },
    { zh: '  质量  ', en: ' Quality ' },
    { zh: '', en: '' },
  ],
  quickPrompts: [
    { zh: '帮我评审这段代码', en: 'Review this code' },
    { zh: '找出潜在问题', en: 'Find potential bugs' },
  ],
  avatar: 'avatars/solo-one.png',
  categoryId: '02-Engineering',
}))

// Solo expert #2: every file CRLF, no frontmatter displayName/profession
// (zhName from plugin.json profession.zh), dangling avatar reference.
const crlf = (text) => text.split('\n').join('\r\n')
fixtureWrite('solo-two/agents/solo-two.md', crlf([
  '---',
  'name: solo-two',
  'description: Use when asked to containerize workloads.',
  '---',
  '',
  '# 容器器（Dockerfile 生成专家）',
  '',
  'CRLF 正文第一行。多阶段构建与镜像瘦身是本职。\r',
  '第二行同样以 CRLF 结尾，抽取后不得残留 \\r。',
  '',
].join('\n')))
fixtureWrite('solo-two/avatars/actual.png', FIXTURE_PNG)
fixtureWrite('solo-two/.codebuddy-plugin/plugin.json', crlf(JSON.stringify({
  name: 'solo-two',
  profession: { en: 'Container Expert', zh: '容器专家' },
  displayDescription: { en: 'English display', zh: 'CRLF plugin.json 的中文描述。' },
  avatar: 'avatars/ghost-does-not-exist.png',
  categoryId: '77-Future-Tech',
})))

// Three-agent team: every member owns <agentName>.png, team.png exists,
// one member is CRLF without frontmatter displayName (zhName from
// profession.zh), plugin.json has no displayDescription (README fallback).
fixtureWrite('team-x/agents/team-x-lead.md', [
  '---',
  'name: team-x-lead',
  'description: Lead of the fixture team.',
  'profession:',
  '  en: "Team Lead"',
  '  zh: "队长"',
  'displayName:',
  '  en: "Lead Person"',
  '  zh: "队长甲"',
  '---',
  '',
  '# 队长',
  '',
  '统筹全局。',
].join('\n'))
fixtureWrite('team-x/agents/team-x-maker.md', crlf([
  '---',
  'name: team-x-maker',
  'description: Maker of the fixture team.',
  'profession:',
  '  en: "Maker"',
  '  zh: "制造工程师"',
  '---',
  '',
  '# 制造',
  '',
  'CRLF 成员正文，没有 frontmatter displayName。',
].join('\n')))
fixtureWrite('team-x/agents/team-x-checker.md', [
  '---',
  'name: team-x-checker',
  'description: Checker of the fixture team.',
  'displayName:',
  '  en: "Checker Person"',
  '  zh: "质检乙"',
  '---',
  '',
  '# 质检',
  '',
  '把关交付。',
].join('\n'))
for (const member of ['team-x-lead', 'team-x-maker', 'team-x-checker', 'team']) {
  fixtureWrite(`team-x/avatars/${member}.png`, FIXTURE_PNG)
}
fixtureWrite('team-x/README.md', '# 团队插件\n\nREADME 首段中文兜底描述。\n\n## 后文\n\n不取。\n')
fixtureWrite('team-x/.codebuddy-plugin/plugin.json', JSON.stringify({
  name: 'team-x',
  expertType: 'team',
  profession: { en: 'Fixture Team', zh: '夹具团队' },
  categoryId: '01-ProductDesign',
}))

// A `git:`-prefixed duplicate-install copy of the team — skipped whole.
for (const file of ['agents/team-x-lead.md', 'agents/team-x-maker.md', 'agents/team-x-checker.md']) {
  fixtureWrite(`git:team-x:copy/${file}`, readFileSync(join(fixtureRoot, 'team-x', file)))
}
fixtureWrite('git:team-x:copy/.codebuddy-plugin/plugin.json',
  readFileSync(join(fixtureRoot, 'team-x', '.codebuddy-plugin', 'plugin.json')))

// Cross-plugin duplicate-id pair: alpha wins (name-sorted first), zeta
// is skipped with a warning.
fixtureWrite('alpha-dup/agents/one.md', '---\nname: dup-expert\ndescription: First definition.\n---\n\n# 阿尔法（重复名专家）\n\n胜者正文。\n')
fixtureWrite('alpha-dup/.codebuddy-plugin/plugin.json', JSON.stringify({ name: 'alpha-dup' }))
fixtureWrite('zeta-dup/agents/one.md', '---\nname: dup-expert\ndescription: Second definition.\n---\n\n# 失败者\n\n败者正文。\n')
fixtureWrite('zeta-dup/.codebuddy-plugin/plugin.json', JSON.stringify({ name: 'zeta-dup' }))

// PNG-less solo (avatar route's 404 matrix) — English-only metadata.
fixtureWrite('solo-three/agents/solo-three.md', '---\nname: solo-three\ndescription: Use when asked to check the terminal fallback.\ndisplayName:\n  en: "Solo Three"\n---\n\n# Plain English Title\n\nNo Chinese metadata anywhere.\n')
fixtureWrite('solo-three/.codebuddy-plugin/plugin.json', JSON.stringify({ name: 'solo-three' }))

// The declared-avatar escape: plugin.json points at
// `../../<outside>/escape.png`, which EXISTS but strictly OUTSIDE the
// source root — the scan keeps the path, the avatar route must 404 it.
const OUTSIDE_DIR = join(dirname(fixtureRoot), `dsh-wbe-importer-outside-${Date.now()}`)
mkdirSync(OUTSIDE_DIR, { recursive: true })
writeFileSync(join(OUTSIDE_DIR, 'escape.png'), FIXTURE_PNG)
fixtureWrite('escape-solo/agents/escape-solo.md', '---\nname: escape-solo\ndescription: Declared avatar escapes the root.\n---\n\n正文。\n')
fixtureWrite('escape-solo/.codebuddy-plugin/plugin.json', JSON.stringify({
  name: 'escape-solo',
  avatar: `../../${basename(OUTSIDE_DIR)}/escape.png`,
}))

const scan = await scanWorkbuddyRoot(fixtureRoot)
const byId = new Map(scan.experts.map((expert) => [expert.id, expert]))

// Card inventory: git: copy and zeta-dup contribute nothing.
assert.deepEqual(scan.experts.map((expert) => expert.id), [
  'dup-expert', 'escape-solo', 'solo-one', 'solo-three', 'solo-two',
  'team-x-checker', 'team-x-lead', 'team-x-maker',
].sort(), 'exactly the eight surviving cards, in deterministic order')
assert.equal(scan.experts.filter((expert) => expert.pluginDir.startsWith('git:')).length, 0,
  'git: copy contributes no card at all')
assert.equal(scan.experts.filter((expert) => expert.pluginDir === 'zeta-dup').length, 0,
  'duplicate loser is invisible')
assert.equal(scan.warnings.filter((warning) => warning.includes('duplicate expert id "dup-expert"')).length, 1,
  'duplicate id reported once, first-wins')

// Solo #1: metadata chain, verbatim skills, rules appended, escaping.
{
  const soloOne = byId.get('solo-one')
  assert.equal(soloOne.name, 'Solo One', 'name ← frontmatter displayName.en')
  assert.equal(soloOne.zhName, '评审专家', 'single card zhName ← plugin.json profession.zh (plugin.json first)')
  assert.equal(soloOne.zhDescription, '来自 plugin.json 的中文描述。')
  assert.ok(soloOne.avatarPath.endsWith(join('solo-one', 'avatars', 'solo-one.png')))
  assert.deepEqual(soloOne.skills, ['empty-skill', 'main-skill', 'references'],
    'skills copies every subdirectory verbatim, including the one without SKILL.md')
  assert.equal(soloOne.teamSize, 1)
  assert.equal(soloOne.category, '02-Engineering')

  // Detail-modal fields (§3.1/§3.2): manifest metadata, locale lists and
  // the solo enName chain (plugin.json profession.en wins).
  assert.equal(soloOne.version, '2.2.0', 'version ← plugin.json version')
  assert.equal(soloOne.displayNameZh, '独奏品牌', 'displayNameZh ← plugin.json displayName.zh')
  assert.equal(soloOne.displayNameEn, 'Solo Brand', 'displayNameEn ← plugin.json displayName.en')
  assert.equal(soloOne.displayDescriptionEn, 'English display',
    'displayDescriptionEn ← plugin.json displayDescription.en')
  assert.deepEqual(soloOne.tagsZh, ['代码评审', '质量'], 'tagsZh trims, drops empties and preserves order')
  assert.deepEqual(soloOne.tagsEn, ['Code Review', 'Quality'], 'tagsEn trims, drops empties and preserves order')
  assert.deepEqual(soloOne.quickPromptsZh, ['帮我评审这段代码', '找出潜在问题'],
    'quickPromptsZh preserves order')
  assert.deepEqual(soloOne.quickPromptsEn, ['Review this code', 'Find potential bugs'],
    'quickPromptsEn preserves order')
  assert.equal(soloOne.enName, 'Solo Review Expert',
    'solo enName ← plugin.json profession.en before frontmatter displayName.en')
  assert.ok(soloOne.persona.includes('# 附加规则：rules/quality.md'), 'rules are appended under a title')
  assert.ok(!soloOne.persona.includes('\r'), 'persona never carries \\r')
  const groups = templateGroupsOf(soloOne.persona)
  assert.ok(groups.includes('model') && groups.includes('provider'), 'registered groups survive verbatim')
  assert.ok(soloOne.persona.includes('{ { y: -2 }}'), 'code-example groups are split at the opening braces')
}

// Solo #2: CRLF everywhere, dangling avatar fallback.
{
  const soloTwo = byId.get('solo-two')
  assert.ok(!soloTwo.persona.includes('\r'), 'CRLF persona is \\r-free')
  assert.ok(soloTwo.persona.includes('CRLF 正文第一行'), 'CRLF body extracted past the frontmatter')
  assert.equal(soloTwo.zhName, '容器专家', 'zhName ← plugin.json profession.zh over CRLF boundaries')
  assert.equal(soloTwo.zhDescription, 'CRLF plugin.json 的中文描述。')
  assert.ok(soloTwo.avatarPath.endsWith(join('solo-two', 'avatars', 'actual.png')),
    'dangling avatar reference falls back to the first PNG')
  assert.equal(soloTwo.category, '77-Future-Tech', 'category parses from a CRLF plugin.json')

  // Detail fields absent from plugin.json (except displayDescription.en,
  // which this fixture does carry): strings '' and arrays [] — no crash.
  assert.equal(soloTwo.version, '', 'missing version degrades to ""')
  assert.equal(soloTwo.displayNameZh, '', 'missing displayName.zh degrades to ""')
  assert.equal(soloTwo.displayNameEn, '', 'missing displayName.en degrades to ""')
  assert.deepEqual(soloTwo.tagsZh, [], 'missing tags degrade to []')
  assert.deepEqual(soloTwo.tagsEn, [], 'missing tags degrade to []')
  assert.deepEqual(soloTwo.quickPromptsZh, [], 'missing quickPrompts degrade to []')
  assert.deepEqual(soloTwo.quickPromptsEn, [], 'missing quickPrompts degrade to []')
  assert.equal(soloTwo.displayDescriptionEn, 'English display',
    'a present displayDescription.en still lands while the other new fields default')
}

// Team: split into per-agent cards, each member's own PNG, README fallback.
{
  const lead = byId.get('team-x-lead')
  const maker = byId.get('team-x-maker')
  const checker = byId.get('team-x-checker')
  assert.ok(lead !== undefined && maker !== undefined && checker !== undefined, 'team splits one card per agent md')
  for (const [id, expert] of [['team-x-lead', lead], ['team-x-maker', maker], ['team-x-checker', checker]]) {
    assert.equal(expert.teamSize, 3, `${id}: teamSize counts the directory's agent files`)
    assert.equal(expert.pluginDir, 'team-x')
    assert.equal(expert.category, '01-ProductDesign', `${id}: the plugin-level category reaches every team member`)
    assert.ok(expert.avatarPath.endsWith(join('team-x', 'avatars', `${id}.png`)),
      `${id}: avatar hits its own <agentName>.png (never team.png / first PNG)`)
  }
  assert.equal(lead.zhName, '队长', 'team zhName ← frontmatter profession.zh first (functional name priority)')
  assert.equal(checker.zhName, '质检乙', 'member with displayName.zh only → displayName.zh serves as the fallback')
  assert.equal(maker.zhName, '制造工程师', 'CRLF member without displayName takes zhName from frontmatter profession.zh')
  assert.equal(lead.enName, 'Team Lead',
    'team enName ← frontmatter profession.en first (member-first, NOT plugin.json team profession)')
  assert.equal(maker.enName, 'Maker', 'team member without displayName.en falls back to frontmatter profession.en')
  assert.equal(checker.enName, 'Checker Person', 'team member without profession.en falls back to frontmatter displayName.en')
  assert.ok(!maker.persona.includes('\r'), 'CRLF member persona is \\r-free')
  assert.equal(lead.zhDescription, 'README 首段中文兜底描述。', 'zhDescription falls back to the README first non-title paragraph')
}

// Duplicate winner: body-H1 zhName extension + undefined avatarPath.
{
  const winner = byId.get('dup-expert')
  assert.equal(winner.pluginDir, 'alpha-dup', 'first (name-sorted) definition wins the shared id')
  assert.equal(winner.zhName, '重复名专家', 'body-H1 extension: the parenthesized functional name serves when no Chinese metadata exists')
  assert.equal(winner.avatarPath, undefined, 'PNG-less expert has no avatarPath')
}

// Terminal fallback + escape card.
assert.equal(byId.get('solo-three').zhName, 'Solo Three', 'zhName terminal fallback is the name field, not the raw id')
assert.equal(byId.get('solo-three').category, undefined, 'a plugin.json without categoryId leaves the card uncategorized')
assert.equal(byId.get('solo-three').displayDescriptionEn, '', 'missing displayDescription.en degrades to ""')
assert.equal(byId.get('escape-solo').avatarPath, join(OUTSIDE_DIR, 'escape.png'),
  'the scanner keeps a declared avatar that exists (the ROUTE must reject it, not the scan)')

// Every card: id shape, no \r anywhere, personas escape-checked.
for (const expert of scan.experts) {
  assert.match(expert.id, ID_RE, `expert id ${expert.id} conforms`)
  assert.ok(!expert.persona.includes('\r'), `persona of ${expert.id} carries no \\r`)
  for (const group of templateGroupsOf(expert.persona)) {
    assert.ok(REGISTERED_PROMPT_VARIABLES.includes(group),
      `persona of ${expert.id} keeps only registered template variables (got "{{${group}}}")`)
  }
}

// ── 2. catalog fingerprint + auto-rescan ────────────────────────────────────

const { createCatalog, computeSourceFingerprint } = await import(join(root, 'src', 'importer', 'catalog.js'))

const cacheRoot = mkdtempSync(join(tmpdir(), 'dsh-wbe-importer-cache-'))
function cacheWrite(relative, content) {
  const path = join(cacheRoot, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** Push one file's mtime deterministically ahead (same-ms writes must not mask a change). */
function bumpMtime(path) {
  const at = new Date(Date.now() + 5000)
  utimesSync(path, at, at)
}

cacheWrite('plug-one/agents/cache-one.md', '---\nname: cache-one\ndescription: v1 trigger text\n---\n\nv1 正文。\n')
cacheWrite('plug-one/skills/skill-a/SKILL.md', 'SKILL: a\n')
cacheWrite('plug-one/avatars/a.png', FIXTURE_PNG)
cacheWrite('plug-one/.codebuddy-plugin/plugin.json', JSON.stringify({
  name: 'plug-one',
  displayDescription: { zh: '插件描述 v1' },
}))

assert.equal(await computeSourceFingerprint(cacheRoot), await computeSourceFingerprint(cacheRoot),
  'the fingerprint is stable across repeated computations')
assert.equal(await computeSourceFingerprint('/definitely/not/fingerprinted'),
  await computeSourceFingerprint('/also/not/fingerprinted'),
  'an unreachable root hashes to the stable marker (the empty scan stays cacheable)')

// git: copies cannot move the key — the scanner skips them, so the key
// must skip them too.
{
  const withoutGit = await computeSourceFingerprint(cacheRoot)
  for (const rel of ['agents/cache-one.md', 'skills/skill-a/SKILL.md', 'avatars/a.png', '.codebuddy-plugin/plugin.json']) {
    cacheWrite(`git:plug-one:copy/${rel}`, readFileSync(join(cacheRoot, 'plug-one', rel)))
  }
  assert.equal(await computeSourceFingerprint(cacheRoot), withoutGit,
    'git: copies cannot move the fingerprint')
}

let cacheScans = 0
const cacheCatalog = createCatalog(
  async (rawPath) => { cacheScans += 1; return scanWorkbuddyRoot(rawPath) },
)
const cardOf = (state, id) => state.experts.find((expert) => expert.id === id)

const firstState = await cacheCatalog.stateOf(cacheRoot)
assert.equal(cacheScans, 1, 'the first request scans')
assert.equal((await cacheCatalog.stateOf(cacheRoot)), firstState,
  'unchanged fingerprint → the cached result object serves the request (zero content re-reads)')

// Fingerprint change #1: edit of an EXISTING agent file.
cacheWrite('plug-one/agents/cache-one.md', '---\nname: cache-one\ndescription: v2 trigger text, longer\n---\n\nv2 正文更长。\n')
bumpMtime(join(cacheRoot, 'plug-one', 'agents', 'cache-one.md'))
assert.equal(cardOf(await cacheCatalog.stateOf(cacheRoot), 'cache-one').description, 'v2 trigger text, longer',
  'an edit of an existing agent file auto-rescans (the fingerprint moved)')

// Fingerprint change #2: a NEW agent file inside an existing plugin
// directory — the regression anchor that kills top-level-mtime schemes.
{
  const plugDirMtime = statSync(join(cacheRoot, 'plug-one')).mtimeMs
  const rootMtime = statSync(cacheRoot).mtimeMs
  cacheWrite('plug-one/agents/cache-two.md', '---\nname: cache-two\ndescription: second card\n---\n\n正文。\n')
  assert.equal(statSync(join(cacheRoot, 'plug-one')).mtimeMs, plugDirMtime,
    'scenario anchor: the plugin directory mtime did NOT move')
  assert.equal(statSync(cacheRoot).mtimeMs, rootMtime,
    'scenario anchor: the root mtime did NOT move either')
  const grown = await cacheCatalog.stateOf(cacheRoot)
  assert.ok(cardOf(grown, 'cache-two') !== undefined, 'the new card is visible with no manual refresh')
}

// Fingerprint change #3: a plugin.json edit.
cacheWrite('plug-one/.codebuddy-plugin/plugin.json',
  JSON.stringify({ name: 'plug-one', displayDescription: { zh: '插件描述 v2' } }))
const manifestState = await cacheCatalog.stateOf(cacheRoot)
assert.equal(cardOf(manifestState, 'cache-one').zhDescription, '插件描述 v2',
  'a plugin.json edit invalidates the cache and the metadata change is visible')

assert.equal(cacheScans, 4, 'one scan per fingerprint move: initial + edit + new file + manifest')

// invalidate() forces a rescan of an unchanged tree (the refresh seam).
cacheCatalog.invalidate()
await cacheCatalog.stateOf(cacheRoot)
assert.equal(cacheScans, 5, 'invalidate() forces a rescan of an unchanged tree')

// Concurrent misses over one (path, fingerprint) share a single in-flight scan.
{
  cacheWrite('plug-one/agents/cache-three.md', '---\nname: cache-three\ndescription: third card\n---\n\n正文。\n')
  let releaseScan
  const scanGate = new Promise((resolve) => { releaseScan = resolve })
  const gatedCatalog = createCatalog(async (rawPath) => {
    cacheScans += 1
    await scanGate
    return scanWorkbuddyRoot(rawPath)
  })
  const shared = Promise.all([gatedCatalog.stateOf(cacheRoot), gatedCatalog.stateOf(cacheRoot)])
  releaseScan()
  const [sharedOne, sharedTwo] = await shared
  assert.equal(sharedOne, sharedTwo, 'both callers receive the same result object (one coalesced scan)')
  assert.ok(cardOf(sharedOne, 'cache-three') !== undefined, 'the coalesced scan is the post-change one')
}

rmSync(cacheRoot, { recursive: true, force: true })

// ── 3. settings access over the DSH 0.2 Config model ───────────────────────

const { SETTINGS_NS, readSourcePath, entryIdOf, settingsRowOf, namespaceDescriptor, mountVolatileWatch } =
  await import(join(root, 'src', 'importer', 'settings.js'))

assert.equal(SETTINGS_NS, 'dsh-workbuddy-expert', 'the settings address is the plugin ENTRY id (patch insert id)')

// readSourcePath: plain string, volatile ref, and the default fallback.
assert.equal(readSourcePath({ sourcePath: '~/kept-raw' }), '~/kept-raw', 'a plain config string reads verbatim')
assert.equal(readSourcePath({ sourcePath: { get: () => '/from/the/ref' } }), '/from/the/ref', 'a volatile ref reads through get()')
assert.equal(readSourcePath({}), DEFAULT_SOURCE_PATH, 'an absent value falls back to the WorkBuddy default')
assert.equal(readSourcePath(undefined), DEFAULT_SOURCE_PATH, 'a missing config object falls back too')

// entryIdOf: the live fiber's entry id, with the patch-id fallback.
assert.equal(entryIdOf({ fiber: { entry: { options: { id: 'custom-entry' } } } }), 'custom-entry',
  'the live fiber entry id wins when present')
assert.equal(entryIdOf({}), SETTINGS_NS, 'a plain double falls back to the patch insert id')
assert.equal(entryIdOf(undefined), SETTINGS_NS, 'a missing context falls back to the patch insert id')

/** Fake settings service mirroring the 0.2 contract the routes rely on. */
function makeFakeSettings(initial = {}) {
  const rows = new Map(Object.entries(initial).map(([ns, value]) => [ns, { ns, value: { ...value }, revision: 0 }]))
  return {
    describe: () => [...rows.values()].map((row) => ({ ns: row.ns, value: { ...row.value }, revision: row.revision })),
    async update(ns, patch, expectedRevision) {
      const row = rows.get(ns)
      if (row === undefined) throw new Error(`No configurable plugin entry "${ns}"`)
      if (expectedRevision !== undefined && expectedRevision !== row.revision) {
        const error = new Error(
          `settings namespace "${ns}" changed since it was read (expected revision ${String(expectedRevision)}, now ${String(row.revision)})`)
        error.code = 'SETTINGS_CONFLICT'
        error.expected = expectedRevision
        error.actual = row.revision
        throw error
      }
      const before = { ...row.value }
      Object.assign(row.value, patch)
      if (JSON.stringify(before) !== JSON.stringify(row.value)) row.revision += 1
    },
  }
}

// settingsRowOf / namespaceDescriptor over the fake settings service.
{
  const settings = makeFakeSettings({ [SETTINGS_NS]: { sourcePath: DEFAULT_SOURCE_PATH } })
  const row = settingsRowOf(settings, SETTINGS_NS)
  assert.equal(row?.value?.sourcePath, DEFAULT_SOURCE_PATH, 'the entry row carries the form value')
  assert.equal(row?.revision, 0, 'a fresh entry carries revision 0')
  assert.equal(settingsRowOf(settings, 'other-entry'), undefined, 'an unknown entry id has no row')
  assert.equal(settingsRowOf({ describe: () => { throw new Error('boom') } }, SETTINGS_NS), undefined,
    'a throwing describe() degrades to no row, never propagates')
  let threw = false
  try { namespaceDescriptor(settings, 'other-entry') } catch { threw = true }
  assert.ok(threw, 'namespaceDescriptor stays strict: a missing form throws')
}

// Raw `~` storage + nonexistent path allowed (existence is reported per
// state request, never validated at write time).
{
  const settings = makeFakeSettings({ [SETTINGS_NS]: { sourcePath: DEFAULT_SOURCE_PATH } })
  await settings.update(SETTINGS_NS, { sourcePath: '~/kept-raw' })
  assert.equal(settingsRowOf(settings, SETTINGS_NS).value.sourcePath, '~/kept-raw', '~ survives the write round-trip verbatim')
  await settings.update(SETTINGS_NS, { sourcePath: '/definitely/not/here' })
  assert.equal(settingsRowOf(settings, SETTINGS_NS).value.sourcePath, '/definitely/not/here', 'a nonexistent path saves fine')
}

// mountVolatileWatch: only sourcePath commits invalidate; the disposer detaches.
{
  let invalidated = 0
  const catalog = { invalidate: () => { invalidated += 1 } }
  const listeners = new Map()
  const fakeCtx = { on: (event, listener) => { listeners.set(event, listener); return () => listeners.delete(event) } }
  const off = mountVolatileWatch(fakeCtx, catalog)
  assert.equal(typeof listeners.get('loader/volatile-update'), 'function', 'the watcher subscribes to loader/volatile-update')
  listeners.get('loader/volatile-update')([['sourcePath']])
  assert.equal(invalidated, 1, 'a sourcePath commit invalidates the scan cache')
  listeners.get('loader/volatile-update')([['dshHome']])
  assert.equal(invalidated, 1, 'a non-sourcePath commit does not invalidate')
  listeners.get('loader/volatile-update')([['sourcePath'], ['dshHome']])
  assert.equal(invalidated, 2, 'a mixed commit that touches sourcePath invalidates once')
  off()
  assert.equal(listeners.has('loader/volatile-update'), false, 'the disposer detaches the listener')
  assert.equal(typeof mountVolatileWatch({}, catalog), 'function', 'a context without ctx.on degrades to a no-op disposer')
}

// Watcher integration: a sourcePath commit drops the cache. The Loader's
// _commitVolatile pre-filters unchanged values (deepEqual guard), so a
// same-value commit never emits loader/volatile-update — the watch itself
// trusts that contract and invalidates on every sourcePath event.
{
  let watcherScans = 0
  const watcherCatalog = createCatalog(async (rawPath) => { watcherScans += 1; return scanWorkbuddyRoot(rawPath) })
  const volatile = { current: fixtureRoot }
  const config = { sourcePath: { get: () => volatile.current } }
  const listeners = new Map()
  const fakeCtx = {
    on: (event, listener) => { listeners.set(event, listener); return () => listeners.delete(event) },
    get: () => undefined,
  }
  const off = mountVolatileWatch(fakeCtx, watcherCatalog)
  await watcherCatalog.stateOf(readSourcePath(config))
  assert.equal(watcherScans, 1, 'first request over the fixture scans')
  await watcherCatalog.stateOf(readSourcePath(config))
  assert.equal(watcherScans, 1, 'unchanged tree serves from cache (no commit, no invalidation)')
  volatile.current = '/definitely/not/here'
  listeners.get('loader/volatile-update')([['sourcePath']]) // the loader emits only CHANGED paths
  await watcherCatalog.stateOf(readSourcePath(config))
  assert.equal(watcherScans, 2, 'a sourcePath change drops the cache — the new path forces its own scan')
  off()
}

// ── 4 + 5. routes over a fake webServer ─────────────────────────────────────

const { mountImporterRoutes } = await import(join(root, 'src', 'importer', 'routes.js'))

/** Capturing stand-in for the injected webServer service. */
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

/**
 * Duck-typed ServerResponse capturing status/headers/body. Chunks keep
 * their kind: string chunks feed the `body` text view (JSON payloads),
 * while `buffer` concatenates every chunk's bytes in order — the avatar
 * route's binary bodies are asserted byte-exactly through it.
 */
function makeResponse() {
  const res = { status: null, headers: null, chunks: [], ended: false }
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers }
  res.end = (chunk) => { if (chunk !== undefined && chunk !== null) res.chunks.push(chunk); res.ended = true }
  Object.defineProperty(res, 'body', {
    get: () => res.chunks.map((chunk) => (typeof chunk === 'string' ? chunk : '')).join(''),
  })
  Object.defineProperty(res, 'buffer', {
    get: () => Buffer.concat(res.chunks.map((chunk) => (Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')))),
  })
  return res
}

/** Duck-typed IncomingMessage; `chunks` is an array of body chunks. */
function makeRequest({ method = 'GET', url = '/', headers = {}, chunks }) {
  const request = { method, url, headers }
  if (chunks !== undefined) {
    request[Symbol.asyncIterator] = async function* () {
      for (const chunk of chunks) yield chunk
    }
  }
  return request
}

const server = makeFakeServer()
const routeSettings = makeFakeSettings({ [SETTINGS_NS]: { sourcePath: fixtureRoot } })
const routeCatalog = createCatalog()
const offRoutes = mountImporterRoutes({ webServer: server, settings: routeSettings }, { catalog: routeCatalog })

assert.deepEqual([...server.routes.keys()].sort(), [
  'exact /dsh-workbuddy-expert/api/avatar',
  'exact /dsh-workbuddy-expert/api/config',
  'exact /dsh-workbuddy-expert/api/refresh',
  'exact /dsh-workbuddy-expert/api/state',
].sort(), 'exactly the four read-only importer routes under the plugin prefix')

const stateRoute = server.routes.get('exact /dsh-workbuddy-expert/api/state')
const avatarRoute = server.routes.get('exact /dsh-workbuddy-expert/api/avatar')
const configRoute = server.routes.get('exact /dsh-workbuddy-expert/api/config')
const refreshRoute = server.routes.get('exact /dsh-workbuddy-expert/api/refresh')

const sameOriginHeaders = { origin: 'http://127.0.0.1:3080', host: '127.0.0.1:3080' }

// /api/state over the pathology fixture.
{
  const res = makeResponse()
  await stateRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/state' }), res)
  assert.equal(res.status, 200)
  assert.equal(res.headers['cache-control'], 'no-store', 'JSON responses carry no-store')
  const state = JSON.parse(res.body)
  assert.equal(state.sourcePath, fixtureRoot, 'the RAW stored path is echoed')
  assert.equal(state.pathExists, true)
  assert.equal(typeof state.revision, 'number')
  assert.ok(state.warnings.some((warning) => warning.includes('duplicate expert id "dup-expert"')))
  const soloOne = state.experts.find((expert) => expert.id === 'solo-one')
  const stateFields = [
    'id', 'name', 'zhName', 'description', 'zhDescription', 'skills', 'pluginDir', 'teamSize', 'category',
    'version', 'enName', 'displayNameZh', 'displayNameEn', 'displayDescriptionEn',
    'tagsZh', 'tagsEn', 'quickPromptsZh', 'quickPromptsEn',
  ]
  for (const field of stateFields) {
    assert.ok(field in soloOne, `state card carries ${field}`)
  }
  assert.equal(soloOne.avatarUrl, 'dsh-workbuddy-expert/api/avatar?id=solo-one')
  assert.equal('avatarPath' in soloOne, false, 'the internal absolute avatarPath never leaks')
  const dup = state.experts.find((expert) => expert.id === 'dup-expert')
  assert.equal('avatarUrl' in dup, false, 'PNG-less experts carry no avatarUrl')
}

// Nonexistent sourcePath → pathExists=false + warning (through /api/config).
{
  const res = makeResponse()
  await configRoute.handler(makeRequest({
    method: 'POST',
    url: '/dsh-workbuddy-expert/api/config',
    headers: sameOriginHeaders,
    chunks: [JSON.stringify({ sourcePath: '/definitely/not/here' })],
  }), res)
  assert.equal(res.status, 200, 'saving a nonexistent path is allowed')
  const state = JSON.parse(res.body)
  assert.equal(state.sourcePath, '/definitely/not/here')
  assert.equal(state.pathExists, false)
  assert.ok(state.warnings.some((warning) => warning === 'source path does not exist: /definitely/not/here'),
    'the nonexistent path carries its own warning')
  assert.deepEqual(state.experts, [], 'the empty scan still answers an empty table')
  // Back to the fixture for the remaining checks.
  const back = makeResponse()
  await configRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/config', headers: sameOriginHeaders,
    chunks: [JSON.stringify({ sourcePath: fixtureRoot })],
  }), back)
  assert.equal(back.status, 200)
}

// Method + origin fence + body-cap on the mutating routes.
{
  let res = makeResponse()
  await refreshRoute.handler(makeRequest({ method: 'GET', url: '/dsh-workbuddy-expert/api/refresh' }), res)
  assert.equal(res.status, 405, 'refresh rejects GET')

  res = makeResponse()
  await refreshRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/refresh',
    headers: { origin: 'http://evil.example', host: '127.0.0.1:3080' },
  }), res)
  assert.equal(res.status, 403, 'cross-origin POST rejected')

  // The Desktop build's proxy strips origin/host/cookie/sec-fetch-site
  // before the in-process host sees the request (#648) — absence passes.
  res = makeResponse()
  await refreshRoute.handler(makeRequest({ method: 'POST', url: '/dsh-workbuddy-expert/api/refresh', headers: {} }), res)
  assert.equal(res.status, 200, 'a POST without Origin/Host (the Desktop proxy shape) is allowed')

  res = makeResponse()
  await refreshRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/refresh',
    headers: { origin: 'null', host: '127.0.0.1:3080' },
  }), res)
  assert.equal(res.status, 403, 'a present-but-unparseable Origin (null) is refused')

  res = makeResponse()
  await refreshRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/refresh',
    headers: { origin: '', host: '127.0.0.1:3080' },
  }), res)
  assert.equal(res.status, 403, 'an empty-but-present Origin is refused')

  // DNS-rebinding shape: Origin and Host BOTH name the attacker — the
  // equality holds, so Host must be the loopback gate (#678).
  res = makeResponse()
  await refreshRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/refresh',
    headers: { origin: 'http://evil.example', host: 'evil.example' },
  }), res)
  assert.equal(res.status, 403, 'a matching Origin/Host pair on a non-loopback authority is refused (rebinding)')

  // Loopback aliases with matching Origin all pass (IPv6 bracketed, localhost).
  for (const host of ['localhost:19387', '[::1]:19387', '127.0.0.1:19387']) {
    res = makeResponse()
    await refreshRoute.handler(makeRequest({
      method: 'POST', url: '/dsh-workbuddy-expert/api/refresh',
      headers: { origin: `http://${host}`, host },
    }), res)
    assert.equal(res.status, 200, `a same-origin loopback POST passes (${host})`)
  }

  // The browser's own cross-site statement is refused even when Origin
  // would otherwise match.
  res = makeResponse()
  await refreshRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/refresh',
    headers: { origin: 'http://127.0.0.1:3080', host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' },
  }), res)
  assert.equal(res.status, 403, 'sec-fetch-site: cross-site is refused outright')

  res = makeResponse()
  await configRoute.handler(makeRequest({
    method: 'POST', url: '/dsh-workbuddy-expert/api/config', headers: sameOriginHeaders,
    chunks: ['x'.repeat(5000)],
  }), res)
  assert.equal(res.status, 400, 'bodies over 4 KiB are rejected')
  assert.ok(JSON.parse(res.body).error.includes('too large'))
}

// /api/refresh forces a rescan of an unchanged tree.
{
  const before = makeResponse()
  await stateRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/state' }), before)
  fixtureWrite('solo-one/agents/solo-four.md', '---\nname: solo-four\ndescription: refresh probe\n---\n\n正文。\n')
  bumpMtime(join(fixtureRoot, 'solo-one', 'agents', 'solo-four.md'))
  const res = makeResponse()
  await refreshRoute.handler(makeRequest({ method: 'POST', url: '/dsh-workbuddy-expert/api/refresh', headers: sameOriginHeaders }), res)
  assert.equal(res.status, 200)
  assert.ok(JSON.parse(res.body).experts.some((expert) => expert.id === 'solo-four'),
    'refresh answers a freshly scanned state')
}

// Avatar route: bytes, headers, 404 matrix, and the `..` escape.
{
  // Byte-exact stream of a declared avatar.
  let res = makeResponse()
  await avatarRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/avatar?id=solo-one' }), res)
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['cache-control'], 'max-age=60', 'the avatar route is the one cacheable response')
  assert.equal(res.headers['content-length'], String(FIXTURE_PNG.length))
  assert.ok(res.buffer.equals(FIXTURE_PNG), 'avatar bytes are byte-exact')

  // A team member's own PNG.
  res = makeResponse()
  await avatarRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/avatar?id=team-x-maker' }), res)
  assert.equal(res.status, 200)
  assert.ok(res.buffer.equals(FIXTURE_PNG))

  // Uniform 404s: unknown id, ID_RE rejects, missing id, PNG-less expert.
  const notFoundBodies = new Set()
  for (const url of [
    '/dsh-workbuddy-expert/api/avatar?id=never-scanned',
    '/dsh-workbuddy-expert/api/avatar?id=../outside-assets/escape.png',
    '/dsh-workbuddy-expert/api/avatar?id=',
    '/dsh-workbuddy-expert/api/avatar',
    '/dsh-workbuddy-expert/api/avatar?id=dup-expert',
  ]) {
    res = makeResponse()
    await avatarRoute.handler(makeRequest({ url }), res)
    assert.equal(res.status, 404, `${url} answers 404`)
    notFoundBodies.add(res.body)
  }
  assert.equal(notFoundBodies.size, 1, 'every 404 answers ONE uniform no-detail body')

  // The declared `../outside-assets/escape.png` avatar: the scan kept it,
  // the containment chain must 404 it — while an innocent avatar in the
  // same tree still serves byte-identical bytes.
  res = makeResponse()
  await avatarRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/avatar?id=escape-solo' }), res)
  assert.equal(res.status, 404, 'a declared avatar resolving outside the source root is rejected (path traversal guard)')
  res = makeResponse()
  await avatarRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/avatar?id=solo-two' }), res)
  assert.equal(res.status, 200)
  assert.ok(res.buffer.equals(FIXTURE_PNG), 'the innocent avatar still serves after the escape probe')
}

// Full disposal: every route drops, a second mount registers cleanly.
offRoutes()
assert.equal(server.routes.size, 0, 'disposal removes every importer route')
const offRoutesTwo = mountImporterRoutes({ webServer: server, settings: routeSettings }, { catalog: routeCatalog })
assert.equal(server.routes.size, 4, 'a re-mount after dispose registers idempotently')
offRoutesTwo()

rmSync(fixtureRoot, { recursive: true, force: true })
rmSync(OUTSIDE_DIR, { recursive: true, force: true })

// ── 6. mountImporter end-to-end (always runnable: no schemastery needed) ────

{
  const { mountImporter } = await import(join(root, 'src', 'importer', 'index.js'))
  const harnessServer = makeFakeServer()
  const harnessSettings = makeFakeSettings({})
  const volatile = { current: fixtureRoot }
  const config = { sourcePath: { get: () => volatile.current } }
  const listeners = new Map()
  const fakeCtx = {
    on: (event, listener) => { listeners.set(event, listener); return () => listeners.delete(event) },
    webServer: harnessServer,
    settings: harnessSettings,
    get: (name) => (name === 'webServer' ? harnessServer : name === 'settings' ? harnessSettings : undefined),
  }
  const dispose = await mountImporter(fakeCtx, { config, expertsRoot: join(root, '.smoke-tmp-experts') })
  assert.equal(harnessServer.routes.size, 7, 'mountImporter registered every route (4 read-only + 3 engine) through the real catalog')
  assert.equal(typeof listeners.get('loader/volatile-update'), 'function', 'mountImporter subscribed the volatile watcher')
  // The config fallback read answers the scan path even with NO settings row.
  const stateRoute = harnessServer.routes.get('exact /dsh-workbuddy-expert/api/state')
  const res = makeResponse()
  await stateRoute.handler(makeRequest({ url: '/dsh-workbuddy-expert/api/state' }), res)
  assert.equal(res.status, 200)
  assert.equal(JSON.parse(res.body).sourcePath, fixtureRoot, 'the volatile config ref answers reads without a settings form row')
  dispose()
  assert.equal(harnessServer.routes.size, 0, 'the mountImporter disposer drops every route')
  assert.equal(listeners.has('loader/volatile-update'), false, 'the disposer detaches the volatile watcher')
}

console.log('smoke-importer: all checks passed')
