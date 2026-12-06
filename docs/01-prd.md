# Candy · 产品与数据设计

面向个人使用，提供**秒记**、**带子任务的任务树**和**带完成时间的糖果罐**。
单用户，密码登录，手机和电脑同一套界面，强调色为粉色。

## 已定决策

| 问题 | 决定 |
|---|---|
| 技术栈 | Svelte 静态 SPA + Node 24 + Hono + `node:sqlite`，Docker 单镜像部署 |
| 鉴权 | 单用户密码、argon2id、会话 cookie、同源 CSRF 检查 |
| 子任务 | 自引用 `parent_id`，层数不限，界面按缩进展示 |
| 顶层完成 | 独立于子项：子项全勾完只提示「要不要把整个任务打勾」，不自动完成 |
| 完成后去向 | 顶层任务完成后整块（含子项）直接进糖果罐（Archive），主列表不保留；底部弹出提示条，可点「撤销」 |
| 离线写入 | 必做：本地先生效，写入待发送队列，恢复网络后自动重发；ID 由客户端生成，重发幂等 |
| 冲突 | 单用户，按字段的 `updated_at` 取最新，不做合并 |
| 多端更新 | 回到前台立即拉增量 + 每 30 秒轮询 `GET /api/sync?since=`；以后需要实时再升级 SSE |
| 前端 | 手机与电脑两套布局（手机底栏 + 底部弹层，电脑侧栏 + 居中对话框） |
| 强调色 | 粉色（浅泡泡粉 #ffb3d9，不用玫红） |
| 导入导出 | 一次性脚本导入 `TODO LIST.md`；可选定时导出只读 `TODO.md`；JSON 全量备份/恢复 |
| 历史完成时间 | 从 `TODO LIST.md` 的 git 历史还原：某任务首次从「未勾选」变「已勾选」的那次提交时间即完成时间；确实还原不出的才记哨兵 1970（只计累计、不计日期） |
| 糖果罐物理 | matter-js 刚体，糖果逐颗落入堆叠；全部静止后的摆位缓存到 localStorage，再次进入直接复用、不重跑模拟 |
| 仪表盘数据源 | 前端由本地任务表直接计算（`lib/stats.ts`），不请求 `/api/stats`：秒开、离线可用、勾完立刻更新 |
| 子项折叠 | 清单页有全局「收起子项/展开子项」；每个有子项的任务行有单独折叠箭头 |
| 离线切页 | Service Worker 安装时按构建产物清单（`sw-manifest.json`）预缓存全部路由 chunk，离线时切页面无需联网 |
| 性能约束 | 物理画布离开视口或标签页隐藏时暂停；同步只在页面可见/联网/有改动时触发 |

## 数据模型

```
task     id(TEXT, 客户端 UUID) PK, parent_id?, pos(REAL), title,
         status(todo|doing|done|cancelled|delayed),
         tier?(1..4，仅顶层有意义), flag?(important|star), note?,
         source?, source_ref? UNIQUE,
         created_at, updated_at, completed_at?, deleted_at?
session  id_hash PK, created_at, expires_at, user_agent
```

- `pos` 为浮点数，同级插入取前后两项的中间值；间隔过小时对该层整体重排。
- 删除一律软删除（写 `deleted_at`），否则其他设备无法同步到删除动作。
- `completed_at` 是核心：每个任务（含子项）完成时单独记录，用于时间线、热力图和回看。
- 符号对照：`[ ]`=todo，`[/]`=doing，`[x]`=done，`[-]`=cancelled，`[>]`=delayed；`[!]`=flag important，`[*]`=flag star。

## 口径与规则（沿用 TODO LIST.md 的 lint 规则）

- 只有顶层任务（`parent_id` 为空）参与分区；子项完成不影响顶层状态。
- 顶层 `done` / `cancelled` 的整块任务离开主列表，进入糖果罐，分区按 Tier：T1、T2、T3、T4。
- 主列表按 Tier 从小到大；同一 Tier 内 important 与 star 置顶，其余保持 `pos` 顺序。
- `delayed` 单独成区，不参与排序，不进糖果罐。
- 撤销：完成顶层任务后 6 秒内可撤销，撤销会把整块的 `status`、`completed_at` 还原。
- Tier 可在标题里直接输入，如 `T2 复习化学`，创建时自动识别并从标题中剥掉。

## 同步协议

- 客户端为每次改动生成变更 `{id, op, fields, updated_at}`，先写本地缓存，再入待发队列（localStorage / IndexedDB）。
- `POST /api/sync` 一次提交一批变更；服务端按 `id` 幂等 upsert，逐字段比较 `updated_at`，较新者胜；返回服务端当前的增量与新的 `cursor`。
- `GET /api/sync?since=<cursor>` 只拉增量（含软删除）。
- 服务端时间戳为准的 `cursor` 用单调递增的 `rev`，避免多设备时钟不一致。

## 页面

1. **清单**：顶部速记栏（回车创建；Tab 缩进为子任务，Shift+Tab 反缩进）、按 Tier 分组的任务树（可一键收起子项）、Delayed 折叠区。
2. **罐子**（Dashboard）：物理糖果罐（颜色=Tier，大小=子项数，可点糖果进详情）、今日/本周完成数、连续天数、带月份与星期刻度并按宽度自适应的热力图、可切换是否显示子项的完成时间线。
3. **已完成**：独立的完成记录页，按完成日期倒序分组，带 Tier 筛选、搜索、子项数与完成时刻。
4. **详情**（`/task/{id}`）：父级链条、子任务、创建与完成时间，可直接改状态、Tier、标记。
5. **设置**：导出 JSON / 导入 JSON、修改显示偏好、登出。

## API（全部 `/api`，除 login/health 外需会话或 Agent Token）

> 完整参考见 [03-api.md](03-api.md)（字段、错误码、Agent 用法与示例）。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/login` `/auth/logout`，GET `/auth/me` | 登录、退出和会话检查 |
| GET | `/tasks?status=&tier=&parent_id=` | 查询任务（供前端和 Agent 读取） |
| POST | `/tasks` | 新增；带 `source_ref` 且已存在时返回已有记录（幂等） |
| PATCH | `/tasks/:id` | 更新状态、标题、Tier、标记、排序、父级 |
| DELETE | `/tasks/:id` | 软删除（含子树） |
| GET/POST | `/sync` | 增量拉取 / 批量提交变更 |
| GET | `/stats` | 糖果罐统计：计数、连续天数、热力图、时间线 |
| GET | `/export` | JSON 全量备份 |
| POST | `/import?dry_run=1` | JSON 恢复（先预览，确认后整库替换） |

## 迭代顺序

1. 后端：schema、会话鉴权、任务树 CRUD、增量同步。
2. 前端：清单页、大纲式输入、完成与撤销提示、响应式布局。
3. 离线写入队列与多端同步。
4. 糖果罐 Dashboard。
5. `TODO LIST.md` 导入脚本、Docker 部署、可选 `TODO.md` 导出。
