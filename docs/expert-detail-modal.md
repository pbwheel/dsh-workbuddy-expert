# 技术方案：专家详情弹窗（只读）

> 状态：**评审修订完成 / 待实施**（2026-11-29；已吸收 Tab/滚动/快捷键/payload 校对）
> 范围：`dsh-workbuddy-expert` 市场页（设置 → WorkBuddy 专家 + 侧栏「WorkBuddy 专家」主栏页）的专家卡详情展示。
> 前置阅读：[`docs/design.md`](./design.md)、[`GLOSSARY.md`](../GLOSSARY.md)、[`client/client.js`](../client/client.js) 的 `MarketPage` / `ExpertCard` 段。
> 本版本**不实现**「开始对话」（安装 + 新建会话 + 绑定专家）；只做详情展示。

---

## 0. 一句话方案

把卡片上被截断的两行描述改成**可点击入口**，点开一个**只读的居中详情弹窗**：完整描述、标签、版本/分类/技能、专家帮你做（只读）、更多（本地 ID / 来源；安装状态在头部）。弹窗内**没有任何动作按钮**；安装/更新/卸载仍留在卡片右上角。

不新增 host 路由，不改切换事务，不加依赖。新增数据全部来自 `plugin.json`，由 scanner 带进现有 `/api/state` payload。

---

## 1. 背景与现状

### 1.1 现状

- 市场卡片描述固定两行（`.wbx-desc` 的 `-webkit-line-clamp: 2`），完整文本其实已经在 payload 里：`description` / `zhDescription` 是全文，卡片只是 CSS 截断。
- 按 232px 最小卡宽估算，两行约 34 个汉字；本机 55 张卡里中文描述大多 40–99 字，英文 69–321 字符，多数卡片确实看不全。
- 卡片当前没有 `title`、没有展开入口、没有详情面。
- 卡片右上角 hover 操作区已有安装 / 更新 / 卸载；本版本不动它们。
- 市场页有两个门：`settings.section`（设置弹窗）和 `main` + `sidebar.panellist`（侧栏主栏页）。详情弹窗必须两边都能用。

### 1.2 要解决的问题

1. 让用户看到专家的**完整描述**，而不是两行摘要；
2. 顺便把 WorkBuddy 详情页里对决策有用的元信息带过来：标签、版本、quick prompts、品牌名；
3. 不引入任何新的写操作、网络请求或会话生命周期。

### 1.3 已定决策

| # | 决策 | 结论 |
|---|---|---|
| Q10 | 详情面形态 | **A2**：详情 modal 直接取代原计划的 V1 锚定浮层；不做两套详情面 |
| Q11 | 字段范围 | **B**：现有字段 + `version` / `tags` / `quickPrompts` / `displayName` |
| Q13 | 打开方式 | **B**：点描述文字打开 modal |
| Q14 | 只读边界 | modal 内**不放**任何动作按钮；卡片右上角动作保持原样 |
| Q15 | 坏卡入口 | **A**：broken 原因放进描述位置，整块可点；modal 里显示原因 |
| Q16 | 双语 | 新增字段同时带 zh/en；英文界面用 en 并回退现有字段 |
| — | 「开始对话」 | **本版本不做**；Q8/Q9/Q12 及创建失败路径的会话决策全部延后 |

---

## 2. 目标与非目标

### 2.1 目标

1. 点卡片描述 → 打开只读详情 modal；
2. 完整描述、标签、版本、分类、技能、quick prompts、本地 ID / 来源 / 安装状态都在一个可滚动的面里；
3. 中英文都正确取字段，缺失时优雅回退；
4. 坏卡也能看原因；
5. 设置页和侧栏页两个入口行为一致；
6. 零 host 路由、零新依赖、零构建。

### 2.2 非目标

- 不做「开始对话」/「召唤」/安装后自动建会话；
- 不在 modal 里放安装/更新/卸载；
- 不显示 WorkBuddy 的使用量、`ex_...` 公共 ID、开发者主页链接（使用量是云端统计，后两者不在专家目录里）；
- 不引入 markdown 渲染；描述按纯文本 + `white-space: pre-wrap` 展示；
- 不改选择器（`conversation.input.left`）、不改切换事务、不改 registry；
- 不改 `localeNameOf`：英文卡片名可能仍是裸 id，与 modal 标题的 `enName` 存在已知差异，本版接受；
- 不改市场搜索的匹配字段（tags/quickPrompts 暂不参与搜索）。

---

## 3. 数据模型

### 3.1 新增 scanner 字段

全部来自专家目录的 `.codebuddy-plugin/plugin.json`，在 `src/importer/scanner.js` 的 `cards.push` 处落到扫描卡；`stateCardOf` 只剔除 `avatarPath`，所以新字段会自动进入 `/api/state`。

| 字段 | 来源 | 说明 |
|---|---|---|
| `version` | `plugin.json` `version` | 版本字符串，如 `2.2.0` |
| `enName` | solo：**plugin.json** `profession.en` → frontmatter `displayName.en` → frontmatter `profession.en` → `name`；team：frontmatter `profession.en` → `displayName.en` → `name` | 英文功能名，`zhName` 的英文对偶 |
| `displayNameZh` | `plugin.json` `displayName.zh` | 品牌名，如「码小序」 |
| `displayNameEn` | `plugin.json` `displayName.en` | 品牌名英文，如 `Minix` |
| `displayDescriptionEn` | `plugin.json` `displayDescription.en` | 英文展示描述；与 `description`（agent frontmatter 的触发语）分开 |
| `tagsZh` / `tagsEn` | `plugin.json` `tags[].zh` / `.en` | 字符串数组，保序、去空 |
| `quickPromptsZh` / `quickPromptsEn` | `plugin.json` `quickPrompts[].zh` / `.en` | 字符串数组，保序、去空 |

现有字段继续使用：`id`、`name`、`zhName`、`description`、`zhDescription`、`category`、`skills`、`pluginDir`、`avatarUrl`、`installed`、`updatable`、`broken`。

### 3.2 `enName` 的取值链

`zhName` 的现有逻辑不变；`enName` 镜像它：

```js
// solo：plugin.json profession.en 优先；team：成员自己的 frontmatter 优先
const enNameCandidates = isTeam
  ? [enOf(fields.profession), enOf(fields.displayName)]
  : [manifestProfessionEn, enOf(fields.displayName), enOf(fields.profession)]
enNameCandidates.push(name)
const enName = enNameCandidates.find((candidate) => candidate !== '') ?? name
```

这样 `wechat-miniprogram-expert` 的英文标题能显示成 `WeChat Mini Program Developer | Minix`，而不是 `wechat-miniprogram-expert`。

### 3.3 展示时的回退链

| UI 元素 | 中文 | 英文 |
|---|---|---|
| 功能名 | `zhName` | `enName` |
| 品牌名 | `displayNameZh` | `displayNameEn` |
| 标题 | `功能名 + 品牌名`（相等时只显示一次） | 同左 |
| 完整描述 | `zhDescription` → `description` | `displayDescriptionEn` → `description` → `zhDescription` |
| 标签 | `tagsZh`，空则 `tagsEn` | `tagsEn`，空则 `tagsZh` |
| 专家帮你做 | `quickPromptsZh`，空则 `quickPromptsEn` | `quickPromptsEn`，空则 `quickPromptsZh` |
| 分类 | `categoryLabelOf(category, localeId)` | 同左 |
| 版本 | `version`（空显示 `—`） | 同左 |
| 状态 | `broken` / `installed`+`updatable` / 未安装 | 同左 |

### 3.4 坏卡原因

`MarketPage` 里的 cards 合并块（[client.js](../client/client.js#L2519)）目前把 broken 卡合并成 `{ broken: true }`；原因在 `body.broken` 列表里。本方案在这个内联块里补一个字段（不是独立函数）：

```js
cards.push(brokenById[id] !== undefined
  ? Object.assign({}, card, { broken: true, brokenReason: strOf(brokenById[id].reason) })
  : card)
```

卡片描述按钮和详情 modal 都优先用 `brokenReason`——**替换**描述槽文本（卡片与 modal 口径一致：坏卡的描述位置只显示原因，不与原描述并列，避免展示与导出状态矛盾的旧文本）；缺失时回退 `t('exportBrokenStamp')`。注意：`BROKEN_MANIFEST_REASON` 是中文常量（`清单缺失，请卸载重装`），英文界面会显示中文；与现有 `BrokenRow` 一致，本版不改。

### 3.5 payload 影响

- Q11 的核心字段（`version` / `displayName` / `tags` / `quickPrompts`）逐卡文本约 30 KB，与评审的 29.5 KB 一致；Q16 再加 `enName` / `displayDescriptionEn` 后，逐卡 JSON 序列化约 **50 KB**（纯文本约 40 KB）。两者都远小于现有 `persona` 的 350 KB 量级；§7 统一按 50 KB 保守计。
- 不改 `stateCardOf` 结构，不新增路由，不新增缓存键。
- 旧 payload（没有新字段）不会崩：所有读取都走 `strOf` / `Array.isArray` 回退。

---

## 4. UI 设计

### 4.1 触发

- 卡片上的描述整段变成 `<button>`，视觉上仍是两行截断文本；hover 出现下划线/品牌色，`cursor: pointer`。
- 键盘：`Tab` 可聚焦，`Enter` / `Space` 打开；`aria-haspopup="dialog"`。
- 坏卡：描述位置显示 `brokenReason`，整块同样可点。
- 描述和 `brokenReason` 都为空：不渲染按钮（没有可看的内容）；这是罕见路径，不额外加「详情」按钮。
- 卡片右上角的安装/更新/卸载不受影响；描述按钮不会触发这些动作。

### 4.2 布局

```text
┌────────────────────────────────────────────────────┐
│ [头像] 微信小程序开发专家 | 码小序             [×] │
│        wechat-miniprogram-expert                   │
│        ✓ 已装                                      │
│ ────────────────────────────────────────────────── │
│ 精通微信小程序原生开发框架与微信生态，擅长          │
│ WXML/WXSS 界面构建、云开发与支付能力接入……          │
│                                                    │
│ [小程序开发] [微信生态] [云开发]                    │
│                                                    │
│ ┌──────────┬──────────┬──────────┐                 │
│ │ v2.2.0   │ 工程开发  │ 1 个     │                 │
│ │ 版本      │ 分类      │ 技能     │                 │
│ └──────────┴──────────┴──────────┘                 │
│                                                    │
│ 专家帮你做                                          │
│ “帮我开发一个微信小程序”                            │
│ “用WXML/WXSS写小程序页面”                          │
│                                                    │
│ 更多                                               │
│ 本地 ID   wechat-miniprogram-expert                │
└────────────────────────────────────────────────────┘
```

- 头部：头像 56px、标题（功能名 | 品牌名）、等宽本地 ID、状态徽标、关闭按钮。
- 描述：完整文本，`white-space: pre-wrap`，`overflow-wrap: anywhere`。
- 标签：chips；没有标签则整段隐藏。
- 元信息：三列网格（版本 / 分类 / 技能）；窄屏单列。
- 「专家帮你做」：只读的 prompt 行；没有则整段隐藏。
- 「更多」：本地 ID；来源（`pluginDir`）与本地 ID 不同才显示；状态已在头部徽标，不重复。没有 WorkBuddy 的使用量 / `ex_...` ID。
- 没有任何安装/更新/卸载/开始对话按钮。

### 4.3 只读边界

- modal 内唯一可交互控件是关闭按钮（以及 Esc / 点遮罩关闭）。
- 卡片右上角的安装/更新/卸载继续工作；modal 打开时它们被遮罩挡住，关闭后恢复。
- 不在 modal 里放「复制」按钮（本版本只做展示；文本可手动选中复制）。

### 4.4 双语

- 中文界面：`zhName` / `displayNameZh` / `zhDescription` / `tagsZh` / `quickPromptsZh`。
- 英文界面：`enName` / `displayNameEn` / `displayDescriptionEn` / `tagsEn` / `quickPromptsEn`。
- 所有数组都有跨语言回退；所有字段缺失时隐藏对应区块，不显示空标题。
- 卡片的英文描述保持现状（`description`，agent frontmatter 触发语），避免顺手改搜索和摘要；modal 用 `displayDescriptionEn` 提供更完整的英文展示。
- 已知不一致：英文界面卡片名仍走 `localeNameOf` 的 `name`（frontmatter `displayName.en` || id），modal 标题用 `enName`。本版不改 `localeNameOf`（会连带选择器菜单文案），接受这个差异，后续统一。

### 4.5 响应式与可访问性

- 桌面：居中 modal，`width: min(640px, 100%)`，`max-height: min(84vh, 760px)`，内容区滚动。
- 窄屏（≤ 640px）：面板占满宽度，外边距 12px，元信息改单列。
- 遮罩：`position: fixed; inset: 0`，使用 `--dsw-alias-bg-mask-1`；z-index 高于市场页内容。
- 焦点：打开时记录 `document.activeElement`，聚焦关闭按钮；关闭后焦点回到描述按钮。
- Tab：在 `document` 上以 **capture** 阶段监听，Tab 在 modal 焦点圈首尾 wrap 并 `preventDefault()`。host 设置弹窗的 Tab-wrap 在 `document` 冒泡阶段，且带 `defaultPrevented` 前置守卫；capture 先跑，host 看到 `defaultPrevented` 就让路。用 `preventDefault()` 命中守卫，不要依赖 `stopPropagation()`（会波及其他全局监听）。焦点圈按 `button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]` 计算；当前 modal 只有关闭按钮，wrap 退化为保持焦点。
- Esc：同一个 capture 监听处理；先 `preventDefault()` 阻断设置弹窗，`event.repeat` / `event.isComposing` / `shift+Esc` 时不关闭。
- 背景滚动：设置页实际滚动容器是 `.options`，侧栏页是 `.wbp-host`，都不是 body，`body` 锁无效。改为在遮罩上挂 **native non-passive** `wheel` / `touchmove`：事件目标在 modal 滚动体内时放行，否则 `preventDefault()`；modal body 加 `overscroll-behavior: contain`，防止滚到边缘后链到背景。
- `data-shortcut-modal="expert-detail"` 挂在面板上；host 快捷键系统通过 `modalSelector` + `dataset.shortcutModal` 识别当前 modal context（`dsh-client-shortcuts/src/client/dom.ts`、`native.ts`），不加会落到 `'other'`。
- 点遮罩关闭；点面板内部不关闭。
- `role="dialog"`、`aria-modal="true"`、`aria-labelledby` 指向标题。
- 文本只走 React 文本节点，不使用 `dangerouslySetInnerHTML`。

---

## 5. 实现

### 5.1 `src/importer/scanner.js`

1. 增加 `localeListOf(value, locale)` 小工具：把 `[{en, zh}, …]` 读成去空的字符串数组。
2. 在 `scanPluginDirectory` 里计算：
   - `manifestProfessionEn`、`manifestDisplayNameZh/En`、`manifestDescriptionEn`、`version`、`tagsZh/En`、`quickPromptsZh/En`；
   - 按 §3.2 计算 `enName`。
3. 在 `cards.push` 增加 §3.1 的字段；现有字段不动。
4. 更新文件头部的 Field mapping 注释。

不新增源码文件、不改导出格式（`expert.yml` 仍只写 id/display_name/description/order；新字段只服务市场详情）。

### 5.2 `client/client.js`

1. **纯函数**（放在 `localeDescriptionOf` 附近，便于 smoke 直接测）：
   - `detailTitleOf(expert, localeId)`：功能名 | 品牌名；
   - `detailDescriptionOf(expert, localeId)`：§3.3 的描述回退；
   - `detailTagsOf(expert, localeId)` / `detailPromptsOf(expert, localeId)`：跨语言回退；
   - `detailStatusOf(expert, t)`：broken / 可更新 / 已装 / 未安装。
2. **`ExpertDetail` 组件**：
   - 只读 modal；头部、描述、标签、元信息、quick prompts、更多；
   - `React.useEffect` 处理 **Tab 焦点圈、Esc、焦点恢复、遮罩 wheel/touchmove 拦截**（`typeof document === 'undefined'` 时直接返回，保证 smoke 可跑；滚动拦截必须用 ref + `addEventListener(..., { passive: false })`，不要依赖可能是 passive 的 React `onWheel`）；
   - 关闭按钮 `useRef`；面板带 `data-shortcut-modal="expert-detail"`；
   - 不使用 `react-dom` / portal / 新依赖。
3. **`ExpertCard`**：
   - 新增可选 `onOpenDetail` prop；
   - 描述从 `<p className="wbx-desc">` 改为 `<button className="wbx-desc wbx-desc-btn">`；
   - broken 卡显示 `brokenReason`；
   - 没有描述且没有 broken 原因时不渲染按钮。
4. **`MarketPage`**：
   - 新增 `detailExpert` state；
   - cards 合并块补 `brokenReason`（内联块，非独立函数）；
   - `cardOf` 传 `onOpenDetail`；
   - 页面根节点末尾条件渲染 `ExpertDetail`，传 `localeId`、`t`、`onClose`；
   - `detailExpert` 每次渲染按合并后的 cards **实时重解析**（后台刷新后弹窗内容跟随表格，而不是钉住打开时的快照）；打开的卡片从表格消失时自动关闭 modal，同一 id 回归也不复活。
5. **CSS**：
   - `.wbx-desc-btn`：按钮 reset，保留 `.wbx-desc` 的两行 clamp；
   - `.wbx-detail-*`：遮罩、面板、头部、body、标签、元信息、prompt 行、更多行、关闭按钮；
   - `.wbx-detail-body { overscroll-behavior: contain; }`；
   - 复用现有主题 token 与 `${SOLID_SURFACE}` / `${MONO}`；
   - 窄屏媒体查询。
6. **i18n**：zh/en 同步加 key（版本、分类、技能、专家帮你做、更多、本地 ID、来源、状态、未安装、关闭、无描述）；`installedStamp` / `updatableStamp` / `exportBrokenStamp` 已有现成文案，直接复用，不重复造「已安装/可更新/清单损坏」。
7. **导出**：把纯函数和 `ExpertDetail` 加进 `module.exports`，供 smoke 使用。

### 5.3 不改的文件

- `src/importer/routes.js`：`stateCardOf` 已经 spread 扫描卡，只剔 `avatarPath`，新字段自动带出；
- `src/registry.js`、`src/switch.js`、`src/selector-routes.js`、`package.json`：不动；
- 选择器：不动；
- 搜索：不动。

### 5.4 样式与两个入口

- 详情 modal 用 `position: fixed` 遮罩 + 居中面板，渲染在 `MarketPage` 根节点末尾。
- 设置页：`settings.section` 是 body-portal modal，`.panel` 有 `overflow: hidden` 但没有 `transform`；fixed 子元素不会被 overflow 裁切。若实测被裁，回退方案是原生 `<dialog>` 的 top layer（不引入 `react-dom`）。
- 侧栏主栏页：`.wbp-host` 有 `overflow-y: auto`，fixed 同样不受影响。
- 两个入口共用同一个 `MarketPage`，无需分支。
- 背景滚动由遮罩上的 native non-passive `wheel` / `touchmove` 拦截（`.options` / `.wbp-host` 才是实际滚动容器，不锁 body）；面板带 `data-shortcut-modal="expert-detail"`。

---

## 6. 测试计划

### 6.1 `scripts/smoke-importer.mjs`

- 给 `solo-one` 的 `plugin.json` 补 `version`、`displayName`、`tags`、`quickPrompts`；
- 断言 `version` / `displayNameZh` / `displayNameEn` / `displayDescriptionEn` / `tagsZh` / `tagsEn` / `quickPromptsZh` / `quickPromptsEn` / `enName`；
- 断言 `solo-two`（无这些字段）得到空字符串 / 空数组，不崩；
- 断言 `team-x-lead` 的 `enName` 取 frontmatter `profession.en`（成员优先）；
- 现有卡数、排序、指纹断言保持通过。

### 6.2 `scripts/smoke-client.mjs`

- 纯函数：`detailTitleOf` / `detailDescriptionOf` / `detailTagsOf` / `detailPromptsOf` 的 zh/en 回退；
- 给 `MARKET_TABLE` / `MARKET_STATE` 的 `solo-a` 补 `version` / `enName` / `displayNameZh/En` / `displayDescriptionEn` / `tagsZh/En` / `quickPromptsZh/En`；`corrupt-one` 的 broken 原因走 `broken` 列表；
- 组件机：
  - 找到卡片描述按钮，`onClick` 后出现 `role="dialog"`；
  - 断言 `aria-modal="true"`、`aria-labelledby`、`data-shortcut-modal="expert-detail"`；
  - 断言完整描述、标签、版本、分类、技能、quick prompts、本地 ID / 来源；
  - 断言 modal 内没有 `.wbx-btn`（只读边界）；
  - 点关闭按钮后 modal 消失；
  - 坏卡：点描述位置打开 modal，显示 broken 原因；
  - 英文 locale：标题用 `enName | displayNameEn`，描述用 `displayDescriptionEn`；
  - 无字段卡：区块隐藏，不渲染空标题。
- 现有市场页断言（卡片数、安装确认、筛选、团队隐藏）保持通过。
- smoke 没有真实 DOM，Tab 焦点圈、遮罩滚动拦截、全局快捷键 context 用 §6.3 的手工验证覆盖；组件机只断言属性与结构。

### 6.3 手工验证

- 设置 → WorkBuddy 专家：点描述开 modal；滚动、Esc、点遮罩、焦点返回；
- 设置入口连续 Tab / Shift+Tab：焦点在详情 modal 内循环，不跳回设置面板；
- 滚轮/触控板在遮罩上滚：设置 `.options` 不滚；在 modal body 内可滚，滚到边缘不链到背景；
- 按住 Esc 不重复关闭；中文输入法组合中 Esc 不关闭；
- 全局快捷键在详情打开时按 `data-shortcut-modal="expert-detail"` context 处理；
- 侧栏「WorkBuddy 专家」主栏页：同上（背景容器是 `.wbp-host`）；
- 亮/暗主题、窄窗口、长描述、无标签卡、坏卡、英文界面；
- 确认卡片右上角安装/更新/卸载仍可用。

---

## 7. 风险与取舍

| 风险 | 说明 | 处理 |
|---|---|---|
| 设置弹窗内 fixed 被裁 | `.panel` 有 `overflow: hidden`，通常不裁 fixed；若实测裁切 | 回退原生 `<dialog>` top layer；不引入 `react-dom` |
| host 设置弹窗 Tab-wrap 劫持 | host 的 `useModalLayer` 在 document 冒泡阶段做 Tab wrap，详情 modal 不在它的模态栈里；焦点在关闭按钮按 Tab 会被拽回设置面板 | 详情层在 document **capture** 阶段处理 Tab，首尾 wrap + `preventDefault()`；host 有 `defaultPrevented` 前置守卫，看到就让路 |
| 背景滚动 | 实际滚动容器是设置页 `.options` / 侧栏 `.wbp-host`，不是 body；body 锁无效 | 遮罩上 native non-passive `wheel` / `touchmove`：目标在 modal body 内放行，否则 `preventDefault()`；modal body `overscroll-behavior: contain` |
| 嵌套 modal 的 Esc | 设置弹窗也有 Esc；host 忽略 `repeat`，且有 IME 守卫 | 同一个 capture 监听；先 `preventDefault()` 阻断设置弹窗，`event.repeat` / `event.isComposing` 时不关 |
| 全局快捷键 | 详情 modal 不注册 host 的模态栈 | 面板加 `data-shortcut-modal="expert-detail"`；host 快捷键系统读 `dataset.shortcutModal` |
| `<button>` 上的 line-clamp | 个别 Chromium 版本按钮内 clamp 表现不同 | 实测；必要时改为 `div role="button"` + 键盘处理 |
| 长文本撑高 | 描述/quick prompts 可能很长 | 内容区滚动 + `max-height`；`overflow-wrap: anywhere` |
| 新字段缺失 | 旧 payload / 某些 plugin.json 没有 tags | 全部走空回退，隐藏区块 |
| 英文标题退化成 id | 少数专家既无 `profession.en` 也无 `displayName.en` | `enName` 回退 `name`；可接受 |
| 英文卡片名 vs modal 标题 | 卡片名走 `localeNameOf` 的 `name`（可能是 id），modal 标题用 `enName`；改 `localeNameOf` 会连带选择器菜单文案 | 本版接受差异，后续统一 |
| broken 原因只有中文 | `BROKEN_MANIFEST_REASON` 是中文常量，英文 modal 仍显示中文 | 与现有 `BrokenRow` 一致，本版接受；需要时再加英文键 |
| 「更多」重复信息 | 本地 ID 与来源常同值；状态与头部徽标重复 | 来源与 ID 相同则隐藏；状态只放头部徽标 |
| 只读 modal 无入口（空描述） | 描述和 broken 原因都为空 | 不渲染按钮；罕见路径，后续需要再加「详情」入口 |
| payload 增量 | Q11 核心字段约 30 KB；Q16 双语后逐卡 JSON 约 50 KB | 不碰 persona；量级可接受 |

---

## 8. 验收标准

1. 点任意有描述的专家卡描述 → 打开只读详情 modal；完整描述不再截断；
2. 标签、版本、分类、技能、quick prompts、本地 ID / 来源 / 状态按 §4.2 展示；
3. modal 内没有任何动作按钮；卡片右上角安装/更新/卸载不受影响；
4. 坏卡可点，modal 显示 broken 原因；
5. 中英文界面都正确；缺失字段隐藏区块，不出现空标题；
6. 设置页与侧栏页两个入口行为一致；
7. Tab / Shift+Tab 焦点不离开详情 modal，设置弹窗的 Tab-wrap 不劫持；Esc 忽略 `repeat` / IME；
8. modal 打开时设置页 `.options` 与侧栏 `.wbp-host` 都不滚；modal body 自己可滚；
9. 面板带 `data-shortcut-modal="expert-detail"`，全局快捷键 context 正确；
10. Esc、遮罩、关闭按钮都能关；焦点回到触发按钮；设置弹窗不会被误关；
11. `node scripts/smoke.mjs`、`smoke-client.mjs`、`smoke-importer.mjs`、`smoke-install.mjs` 全绿；
12. 不新增 host 路由、不新增依赖、不改选择器/切换事务。

---

## 9. 后续版本（不在本方案）

「开始对话」（安装 + 新建会话 + 绑定专家）本版本不做，但技术侦察结论保留在这里，避免下次重新踩：

- live host 的选择器只在 `sessionId` 存在时挂载，`client.js` 的 staged-draft 分支是防御性死代码；
- 新会话创建时 Agent 已经 live，`sessions.create` / `connectWorkspace` 都能拿到 sessionId；
- 安装不是原子的：`exportCard` 先 `mkdir`，最后才写 `.expert-source.json`；中途失败会留下既不能重装也不能卸载的半成品文件夹；
- 空白会话默认隐藏、会被下一次 New Session 复用；在空白会话上组装专家会留下“复用后仍带着旧专家”的状态；
- 因此未来版本更适合走 host 路由 `start-with-expert`（原子安装 + 创建 + 组装 + 返回 sessionId），而不是客户端四步编排。

这些是后续版本的输入，不影响本方案的只读范围。

---

## 10. 评审修订记录（2026-11-29）

- **Tab 焦点圈**：改为在 `document` capture 阶段处理，首尾 wrap + `preventDefault()`；host 设置弹窗的 `useModalLayer` 在 document 冒泡阶段，靠 `defaultPrevented` 前置守卫让路。不再只写「Tab 困在 modal 内」。
- **背景滚动**：设置页实际滚动容器是 `.options`，侧栏是 `.wbp-host`，body 锁无效；改为遮罩 native non-passive `wheel` / `touchmove` 拦截 + modal body `overscroll-behavior: contain`。
- **快捷键**：面板加 `data-shortcut-modal="expert-detail"`；host 快捷键系统通过 `modalSelector` + `dataset.shortcutModal` 识别 context。
- **Esc**：忽略 `event.repeat` / `event.isComposing`，对齐 host 的 Esc 语义。
- **payload 口径**：Q11 核心字段约 30 KB（与评审 29.5 KB 一致）；Q16 双语字段合计约 50 KB；§7 的 `< 20 KB` 已删除。
- **文档勘误**：`enName` 首项明确为 plugin.json 的 `profession.en`；`mergeState` 改为「MarketPage 内的 cards 合并块」；i18n 复用 `installedStamp` / `updatableStamp` / `exportBrokenStamp`。
- **已知差异**：英文卡片名仍是 `name`（可能是 id），modal 标题用 `enName`；broken 原因是中文常量；「更多」的来源/状态按相等去重。三项均记录在 §7，本版接受。
