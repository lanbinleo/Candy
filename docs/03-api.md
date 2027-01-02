# Candy API（Agent 版）

给自动化 Agent 读写待办的接口说明。部署令牌固定归属原账号，只能访问清单、同步、统计、个人导入导出和已启用的日迹。不能调用管理中心、助理或通知订阅接口。

浏览器和 Linux 客户端通过 `POST /api/auth/login` 提交用户名与密码，原账号可省略用户名。登录后调用 `GET /api/auth/me` 获取稳定的 `id`、`features`、`allowed` 和偏好。在后续业务请求中发送 `X-Candy-User`，值为当前本地队列所属的账号 ID。此字段用于拒绝身份不一致的请求，不能切换会话身份。新成员请求必须携带该字段，服务工作线程取推送事件除外。

- **Base URL**：`https://candy.example.com/api`，使用你自己的部署域名
- **鉴权**：`Authorization: Bearer <CANDY_AGENT_TOKEN>`
- **数据格式**：请求与响应都是 JSON（UTF-8）
- **时间**：ISO 8601 UTC，如 `2026-01-01T10:15:00.000Z`。「今天/本周/连续天数」按 `TZ_APP` 计算，默认 `Asia/Shanghai`。
- **请求体上限**：1 MB

`GET /api/health` 无需鉴权，返回服务端当前时间与业务时区（`time_zone`）。

---

## 一、任务对象 Task

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 客户端生成即可（`[A-Za-z0-9_-]`），服务端按此幂等 |
| `parent_id` | string \| null | 父任务；`null` 为顶层。层数不限 |
| `pos` | number | 同级排序，越小越靠前；新建省略则自动排到末尾 |
| `title` | string | 标题，必填，≤500 字 |
| `status` | enum | `todo` / `doing` / `done` / `cancelled` / `delayed` |
| `tier` | number \| null | `1`~`4`，只对顶层有意义 |
| `flag` | enum \| null | `important` / `star` / `null` |
| `note` | string \| null | Markdown 备注，最多 5000 个 UTF-16 单元 |
| `source` | string \| null | 来源标记，例如 `my-agent` |
| `source_ref` | string \| null | 外部唯一标识（如邮件 Message-ID），**唯一索引，幂等键** |
| `created_at` | string | 创建时间（UTC ISO） |
| `updated_at` | string | 最后修改时间 |
| `completed_at` | string \| null | 完成时间 |
| `due_date` | string \| null | 可选截止日期，`YYYY-MM-DD`；只代表最晚完成日 |
| `due_time` | string \| null | 业务时区下的可选截止时分，24 小时制 `HH:mm` |
| `planned_date` | string \| null | 安排日期，`YYYY-MM-DD`，不据此判断逾期 |
| `remind_at` | string \| null | 一次性提醒，业务时区下的 `YYYY-MM-DDTHH:mm`，优先于默认提前量 |
| `deleted_at` | string \| null | 软删除时间 |
| `rev` | number | 单调递增的同步游标，只读 |

**语义要点**

- 只有顶层任务会进「糖果罐」（`/stats` 的 `candies`）；子项各自记完成时间，用于时间线与热力图。
- `status` 改成 `done` 且没给 `completed_at` 时，服务端自动补当前时间；改成其他状态会自动清空 `completed_at`。
- 清除 `due_date` 会清除时分。设置时分时必须已有日期或同时提交日期。仅清除 `due_time` 保留日期。没有时刻的待办在次日才过期。增量同步写入非空时分时请一并发送对应日期。
- 删除是**软删除**，且会连同整棵子树一起标记。
- 新建顶层任务时，标题以 `T1`~`T4` 开头会被自动识别成 Tier 并从标题里剥掉（`"T2 复习化学"` → `title="复习化学"`, `tier=2`）。

---

## 二、接口

### 1. 查询任务

```
GET /api/tasks?status=todo&tier=1&parent_id=null
```

| 参数 | 说明 |
|---|---|
| `status` | 可选，按状态过滤 |
| `tier` | 可选，1~4 |
| `parent_id` | 可选，传 `null` 只取顶层；传具体 id 取该任务的子项 |

返回：

```json
{ "tasks": [ { "id": "a1", "title": "写周报", "status": "todo", "tier": 2, "...": "..." } ] }
```

排序：`tier` 升序（无 Tier 排最后），再按 `pos`。**不分页**，一次返回全部匹配项。

### 2. 新建任务

```
POST /api/tasks
Content-Type: application/json

{ "title": "T2 复习化学", "parent_id": null, "due_date": "2026-12-31", "source": "my-agent", "source_ref": "mail-12345" }
```

- `id` 可省略（服务端生成 UUID），也可自带以保证重放安全。
- **带 `source_ref` 且已存在时，直接返回已有记录（HTTP 200，不是 201）**，可用于邮件重复导入。
- 成功返回 `201` + 完整任务对象。

### 3. 修改任务

```
PATCH /api/tasks/:id
Content-Type: application/json

{ "status": "done" }
```

只传要改的字段。返回修改后的完整任务。

### 3.1 合并相邻同级待办

向 `POST /api/tasks/merge` 提交前一项 `target`、当前项 `source` 的 ID 和各自的 `targetRev`、`sourceRev`。两项须同组、同状态、相邻且可编辑。先完成同步。普通项直接合并。若返回 `preview` 和 `version`，展示预览，用户同意后用原请求附带 `confirm` 等于该版本再次提交。任务或关联发生变化时刷新后重试。无法安全合并的属性冲突直接拒绝。

成功返回 `undo` 和受影响的日迹日期 `dates`。将 `undo` 单独提交到同一接口可整次撤销。令牌在当前服务进程保留 60 秒，任务版本变化后拒绝撤销。合并和撤销后都要重新拉取增量。日迹和计划的任务引用一并迁移。关联源任务的离线子项同步时会跟随目标，源任务新收到的独立编辑可将其恢复为可见任务。

### 4. 删除任务（含子树）

```
DELETE /api/tasks/:id      → 204
```

### 5. 增量同步

```
GET /api/sync?since=<rev>
```

返回自 `rev` 之后所有变化的任务（含软删除的）：

```json
{ "rev": 152, "tasks": [ { "id": "a1", "deleted_at": "2026-01-01T10:20:00.000Z", "...": "..." } ] }
```

### 6. 批量提交变更

```
POST /api/sync

{
  "since": 120,
  "changes": [
    { "id": "a1", "updated_at": "2026-01-01T10:15:00.000Z", "fields": { "title": "改个名" } },
    { "id": "b2", "updated_at": "2026-01-01T10:15:01.000Z",
      "fields": { "title": "新任务", "status": "todo", "tier": 1 } }
  ]
}
```

- 单次最多 500 条。
- 新任务只需 `fields.title`；其余字段有默认值。
- 返回同 `GET /sync` 的结构（`since` 之后的全部增量），便于一次拿到别人改的东西。

### 7. 统计（糖果罐）

```
GET /api/stats
```

返回 `today` / `total` / `today_done` / `week_done` / `streak` / `by_tier` / `heat` / `candies` / `timeline`。

### 8. 备份与恢复

```
GET  /api/export                    → { version: 2, exported_at, tasks, time: { entries, tags, settings, categories } }
POST /api/import?dry_run=1          → { dry_run: true, incoming, current, time_entries }
POST /api/import                    → 整库替换，返回 { dry_run:false, imported, rev, tasks }
```

v1 JSON 恢复任务并保留现有日迹。v2 在一个事务内恢复任务、日迹、人物与地点及日迹设置。预览会实际验证引用与时段冲突，然后回滚。预览中的 `time_entries: null` 表示旧版任务备份，`0` 表示新版备份中的日迹为空。

### 9. 日迹与外部日程

所有下列接口位于 `/api/time`，沿用 Candy 的会话或 Bearer Token。日迹使用业务日期及从当天零点算起的整数分钟，`unit_min` 只影响快录。每天的第 1440 分钟是结束边界。

| 方法与路径 | 用途 |
|---|---|
| `GET /config` | 业务日期、分类列表、设置、人物和地点 |
| `POST /categories`、`PUT /categories/:id`、`DELETE /categories/:id` | 新建、修改分类；删除自建分类或把内置分类恢复默认 |
| `PUT /settings` | 保存 `unit_min`（5、10、15）、`sleep_start`、`sleep_end` |
| `GET /entries?date=YYYY-MM-DD` | 按时间排列的当天记录，也可用 `from`、`to`（含首尾） |
| `POST /entries` | 创建单条或数组，最多 500 项，整批提交或回滚 |
| `PATCH /entries/:id`、`DELETE /entries/:id` | 编辑或删除 |
| `POST /entries/:id/split` | 按当天绝对分钟 `split_at_min` 原子拆分，保留复盘内容 |
| `POST /sleep/apply?date=YYYY-MM-DD` | 按设置只补所选日期内尚未记录的睡眠时段，可重复调用 |
| `GET /suggestions?category_id=growth` | 该分类最多十个常用事件名 |
| `GET /entries/:id/review-suggestions` | 当前时间块的人物、地点填入建议，最多两条 |
| `POST /tags`、`PATCH /tags/:id` | 用 `kind`（person/place）、`name`、`description` 创建，同类同名复用。编辑名称和描述后，历史引用仍有效。人物可设置唯一的 `self` 标记 |
| `GET /stats?from=YYYY-MM-DD&to=YYYY-MM-DD` | 时间用途、三原色分钟、达标天数、逐日快乐分、快乐与意义分布、人物和地点评分 |

`daily` 按日期升序包含首尾和空日期。`total` / `rated` 是按段均分，`score_min` / `rated_min` 是时长加权均分，分母为零时均分无值。`logged_min` 用于覆盖率，排除略过与未评分睡眠。`blocks`、`histogram`、`categories` 和 `company` 的字段见复盘设计稿。

`spectrum` 仍为成长、联结、身体三个加权分钟数。实际用途取记录的 `bucket`，为空则取分类默认值。实际用途为 `stolen` 的分钟全部进入 `buckets.stolen`。分布图的分母为三个 `spectrum` 值之和加 `buckets.stolen`，其余零权重分钟只进入时间用途统计。

`tags[].count` 为关联该标签的已评分段数，`average` 为这些时间块的时长加权均分。同一段可以出现在多个人物行和一个地点行，在区间总分里只计算一次。记录的 `people` 最多包含 50 个互异的人物 ID，`location` 为单个地点 ID 或 `null`。

分类对象为 `{ id, name, color, weights, bucket, titles, builtin, system, archived }`。`weights` 是成长、联结、身体三原色比例，和为 1 或全 0；`bucket` 是默认时间用途（`necessary`、`discretionary`、`sleep`、`stolen`）；`titles` 是最多 20 个常用事件。

- 内置分类只能改 `name`、`color`、`bucket`、`titles`。改 `weights` 或设 `archived` 返回 400。`DELETE` 会恢复默认并返回 `{ category }`。
- 自建分类 ID 形如 `c-xxxxxxxx`，最多 24 个，可设 `weights`、`archived`。已被记录引用时 `DELETE` 返回 409（`CATEGORY_IN_USE`），可改为停用。已有记录单独调整过三原色时，改为中性分类也会返回 409，可先在这些记录的复盘里恢复预设。
- `skipped`（略过）是系统分类（`system: true`），用于标记忘记记或不想记的时段：占住时间线，但不计入 `/stats`。它不能修改或删除。
- 写入记录时 `category_id` 必须是已有分类（含停用的），否则返回 400。
- v2 JSON 备份含 `time.categories`（内置分类的修改与自建分类）。恢复时若提供该字段，先替换分类再写入日迹；旧备份没有该字段时保留现有分类。

课表适配器负责将学校的循环规则、节次或日期例外展开为具体日期，再调用 `POST /api/time/entries`。例如下面这批数据只包含一节课。

```json
[
  {
    "date": "2026-12-07",
    "start_min": 480,
    "duration_min": 40,
    "category_id": "growth",
    "bucket": "necessary",
    "title": "数学课",
    "source_ref": "timetable:term-1:lesson-1"
  }
]
```

同一日期重复提交同一 `source_ref` 会返回已有记录，保留用户的修改。与已有时间块相交返回 HTTP 409（`TIME_OVERLAP`），整个批次回滚。跨午夜的新增记录自动分成两天。修改、拆分、删除可携带 `If-Match`（上次读取的 `updated_at`）以检测过期编辑。日迹写入独立于待办同步游标。

---

## 三、并发与幂等

- **幂等**：`source_ref` 唯一；`POST /tasks` 重复调用不会产生重复数据。
- **冲突**：字段级「最后写入者胜」。每个字段记录自己的时间戳（服务端按 `updated_at` 比较），所以 A 设备改标题、B 设备同时改状态，两边都不会丢。
- **游标**：`rev` 单调递增。客户端保存上次拿到的 `rev`，下次带 `since=<rev>` 即可增量拉取。

---

## 四、错误

统一信封：

```json
{ "error": { "code": "VALIDATION", "message": "参数不合法", "details": [ ... ] } }
```

| HTTP | code | 含义 |
|---|---|---|
| 400 | `VALIDATION` | 参数不合法（附 zod issues） |
| 401 | `UNAUTHORIZED` | Token / 会话无效 |
| 403 | `CSRF` | 带 `Origin` 且与 Host 不一致（仅浏览器场景） |
| 404 | `NOT_FOUND` | 任务或接口不存在 |
| 409 | `CONSTRAINT` | 违反唯一/外键约束（如 `source_ref` 冲突） |
| 413 | `TOO_LARGE` | 登录请求超过 10 KiB、备份导入超过 64 MiB 或普通 API 请求超过 1 MiB |
| 429 | `TOO_MANY_REQUESTS` | 密码登录失败过多（Agent 用 Token 不受影响） |
| 503 | `NOT_CONFIGURED` | 服务端未配置密码哈希 |

---

## 五、照抄就能用的例子

### curl

```bash
export CANDY_TOKEN='<你的 CANDY_AGENT_TOKEN>'
export CANDY_API='https://candy.example.com/api'   # 换成你自己的部署地址

# 建一条
curl -s -X POST "$CANDY_API/tasks" \
  -H "Authorization: Bearer $CANDY_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"T2 复习化学","source":"my-agent"}'

# 查今天的待办
curl -s "$CANDY_API/tasks?status=todo&parent_id=null" \
  -H "Authorization: Bearer $CANDY_TOKEN"

# 勾完成
curl -s -X PATCH "$CANDY_API/tasks/<id>" \
  -H "Authorization: Bearer $CANDY_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"status":"done"}'
```

### Python（幂等导入邮件待办）

```python
import os, requests

API = os.environ["CANDY_API"]
H = {"Authorization": f"Bearer {os.environ['CANDY_TOKEN']}"}

def upsert_from_mail(msg_id: str, title: str, note: str = "") -> dict:
    r = requests.post(f"{API}/tasks", headers=H, json={
        "title": title,
        "note": note,
        "source": "my-agent",
        "source_ref": msg_id,      # 同一封邮件重复跑不会产生重复任务
    }, timeout=10)
    r.raise_for_status()
    return r.json()

def mark_done(task_id: str) -> dict:
    r = requests.patch(f"{API}/tasks/{task_id}", headers=H, json={"status": "done"}, timeout=10)
    r.raise_for_status()
    return r.json()
```

### 增量轮询（只取变化）

```python
rev = 0
while True:
    r = requests.get(f"{API}/sync", headers=H, params={"since": rev}, timeout=10)
    data = r.json()
    for t in data["tasks"]:
        handle(t)          # 含 deleted_at 非空的删除事件
    rev = data["rev"]
    time.sleep(30)
```

---

## 六、边界

- 没有分页：任务多时 `/tasks` 会返回全部，Agent 端自己裁剪。
- 没有批量删除接口；需要删多棵树就多次 `DELETE`，或走 `/sync` 提交 `deleted_at`。
- Tier 只影响顶层排序，给子项设 `tier` 不会报错但没有展示意义。
- 所有「今天/本周」口径都按 `TZ_APP`（默认 `Asia/Shanghai`）。

## AI 助理

以下路径相对于 `/api/assistant`。页面使用已有登录会话。模型只可调用已声明的业务工具，无法向数据库提交 SQL。

| 接口 | 行为 |
|---|---|
| `GET /state` | 返回消息、待审批操作及预览、记忆、计划、设置和业务时区。最新的 `new_thread` 标记之后为当前对话。 |
| `POST /new` | 传 `{}` 开始新对话。有待审批操作时先返回 400，用户确认取消后传 `{"cancelPending":true}`。成功返回 204。 |
| `POST /chat` | 传 `{"message":"查一下最近的通勤"}`，返回 SSE。 |
| `POST /steer` | 传 `{"run_id":"…","message":"先查昨天"}`，把新指令排在当前模型步骤后处理。 |
| `PATCH /settings` | 可传 `{"auto_execute":true}` 开启部分写入自动执行。默认关闭。 |
| `POST /approvals/:id` | 传 `{"decision":"approve","indices":[0]}` 执行从零开始的所选项，省略索引批准全部。`reject` 拒绝整批。已处理的审批不能重放。 |
| `DELETE /messages` | 清空全部对话，取消待审批项，保留业务数据和长期记忆。 |

聊天与审批续答共用一个运行状态。处理期间再提交聊天或审批会收到 409（`ASSISTANT_BUSY`）。向当前运行追加指令成功返回 202，运行已结束或 ID 不匹配时返回 409（`ASSISTANT_IDLE`）。开始新对话或清空对话会停止旧请求尚未执行的操作。

审批请求带 `Accept: text/event-stream` 时，先返回 `committed` 或 `rolled_back`，再继续输出助理回复。普通 JSON 请求会等待续接，回滚返回 400。聊天流中 `run` 提供运行 ID，`thinking` 是思考预览，`delta` 是答复正文，`tool` 提供调用进度，`mutated` 表示自动执行的写入已提交，`steered` 以 `messages` 和 `count` 返回已接入的追加指令及数量，`tool_error` 表示可修正的调用错误，`approval` 表示需确认的新方案，`done` 提供消息 ID，`error` 包含用户可读的 `message` 与诊断用的 `code`（如 `MODEL_HTTP_400`、`INTERRUPTED`、`AGENT_FAILED`）。模型工具轮次没有固定次数上限，每个模型步骤仍有 120 秒超时。Steer 不打断当前步骤，已完成写入不回滚。收到 `committed` 后即使续答中断也不得重发审批。连续审批只重建模型上下文，不重复执行之前的工具。

### 业务工具

| 工具 | 参数和返回内容 |
|---|---|
| `list_tasks`、`get_task` | 标题及备注搜索，支持按父项、状态、优先级、标记过滤，`offset` 翻页，每页最多 300 项。按 ID 返回任务、祖先路径和直接子项。 |
| `create_task` | 可传任意现有 `parent_id` 和可选 `due_date`、`due_time`、`planned_date` 与已开启的 `remind_at`。新树示例为 `{"title":"出行","subtasks":[{"title":"证件","subtasks":["护照"]},"衣物"]}`。 |
| `update_task`、`delete_task` | ID 加待修改字段。父级传 null 可移到顶层，`due_date:null` 清除截止日。删除整个子树。审批检查目标版本。 |
| `get_task_stats` | 糖果罐、连续天数、优先级及最近 30 天完成趋势。 |
| `search_journal` | 支持 `query`、`match`（exact、contains、similar）、`from`、`to`、`person`、`location`、`category`、`task_id`、`reviewed`、`offset`、`limit`。返回总数、总分钟数、下一页偏移和条目。默认 20 条，最多 50 条。 |
| `get_time_entry`、`get_day_journal`、`get_time_summary` | 按 ID 查详情、按日期查记录、按起止日期查统计。统计跨度最多 366 天。 |
| `get_time_context`、`get_review_suggestions` | 查询分类、人物地点、使用次数和录入偏好，按日迹 ID 查相邻和同名记录的复盘建议。 |
| `get_free_time`、`get_plans` | 空档按日期、来源 journal 或 plans 及可选起止分钟数查询。计划按日期列出。 |
| `create_time_entry`、`update_time_entry`、`delete_time_entry` | 新增、按 ID 和 fields 局部修改、按 ID 删除。标签和分类可传 ID 或完整名称，近似命中不会自动替换写入目标。 |
| `create_tag`、`update_tag`、`create_category`、`update_category`、`update_time_settings` | 管理日迹标签、分类和时间偏好。 |
| `create_plan`、`update_plan`、`update_memory` | 管理独立计划和长期记忆。 |
| `search_web`、`fetch_webpage` | 按联网设置搜索或读取公开网页。 |

每个工具结果带时间。失败结果包括 `tool`、`code`、`message`、`fields`、`written` 和 `hint`。待修正、跳过、已回滚和已执行的操作分别标记为 `deferred`、`skipped`、`rolled_back` 和 `executed`。详见[助理使用说明](06-assistant.md)。

开启 `auto_execute` 后，新增和修改待办、日迹及 AI 计划会在 Candy 内立即提交并继续同步。删除、memory、日迹设置、标签与分类维护仍然需要审批。关闭后恢复全部写入审批。
