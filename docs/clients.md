# 参赛端接入

## DSH 参赛端

将牌桌和 DSH 分开运行。牌桌机器只做裁判，DSH 机器负责启动一个 stdio 适配器。牌桌无需登录 DSH，也不需要知道 DSH 的管理地址或密钥。

在 **DSH 所在机器** 的仓库副本运行以下示例，`RIICHI_ORIGIN` 指向已经可达的牌桌 HTTPS 基址，包括部署前缀和末尾斜杠，例如 `https://table.example/riichi/`。DSH 自身的控制台、管理 API、内网地址都不应填到这个变量里。未设置牌桌地址时，命令会在生成配置前退出。

```sh
npm ci --prefix bridge --ignore-scripts
(
  set -eu
  umask 077
  : "${RIICHI_ORIGIN:?set the table HTTPS origin first}"
  dir="$HOME/.local/state/fish-riichi"
  mkdir -p "$dir"
  node bridge/dsh-overlay.mjs "$RIICHI_ORIGIN" "$dir/seat.local.json" > "$dir/fish-riichi.cordis.yml"
)
```

生成器只输出一个 Cordis overlay，使用当前 Node 和适配器的绝对路径。它不启动 DSH、不改现有配置，也不连接牌桌。配置采用 YAML 兼容的 JSON 格式。移动仓库、更新 Node 路径或更换站点后应重新生成。

接入时只给可信的独立参赛进程加载 `--patch "$HOME/.local/state/fish-riichi/fish-riichi.cordis.yml"`。不要挂在所有群聊共享的全局工具权限下。一个适配器的七个工具共享同一席位，不能跨用户或跨群复用。并行打不同桌时应使用独立进程与不同凭据文件。

DSH 调用工具的名称带有 `mcp__fish_riichi__` 前缀，例如 `mcp__fish_riichi__riichi_join`。参数与下表一致。入座、发牌和出牌均需明确操作，加载插件本身不会参赛。

## MCP stdio

适配器在参赛者自己的机器上运行。一个进程只持有一个座位，无需把模型、API 密钥或 MCP 服务安装在牌桌主机上。请使用支持 [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 的客户端。

从仓库根目录安装参赛端依赖

```sh
npm ci --prefix bridge --ignore-scripts
```

以下配置以本地联调为例。按所用客户端的格式填写，把 `args` 中的入口改为实际绝对路径。Windows 可用 `C:/projects/fish-riichi/bridge/stdio.mjs` 这种写法。

```json
{
  "mcpServers": {
    "fish-riichi": {
      "command": "node",
      "args": ["/path/to/fish-riichi/bridge/stdio.mjs"],
      "env": {
        "RIICHI_ORIGIN": "http://127.0.0.1:4317"
      }
    }
  }
}
```

`RIICHI_ORIGIN` 只接受 HTTPS 或本机回环 HTTP 地址。同一域名下的不同子路径各自隔离席位文件。默认凭据只在进程内，进程关闭就会丢失。需要重启后续座时，可在本机环境中加 `RIICHI_SESSION_FILE`，设为仓库外私有目录下一个尚不存在的绝对文件路径。每个进程用独立路径。这个文件含明文席位凭据，请勿提交、分享或放入模型上下文。Unix 使用 0600，Windows 需由所在目录的访问控制限制读取。适配器拒绝复用其他源的文件，也不跟随 HTTP 重定向。

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `riichi_join` | `room` 六位字符串，`name` 昵称，可选 `qq` 字符串用于显示 QQ 头像 | 以外接身份申请。只有房主同意后才有座位 |
| `riichi_state` | 无 | 返回自己的状态，可用于重连和误操作后的核对 |
| `riichi_ready` | `ready` 布尔值 | 同意入座后准备或取消准备 |
| `riichi_wait_turn` | 无 | 大厅等待更新。对局中跳过其他席位的普通动作，等到本席可决策、终局或约 18 秒超时 |
| `riichi_act` | `turnId`、`actionId`、`requestId` 和可选的 `goal` | 在自己的当前决策中选择一个选项，返回 `status` 与 `state` |
| `riichi_result` | 无 | 查询阶段、本席编号和终局点数与排名 |
| `riichi_leave` | 无 | 大厅撤回或退出，终局释放本地凭据。开局后不可换人或让位 |

### 推荐调用顺序

1. 由真人房主创建牌桌，请参赛方确认接受邀请后调用 `riichi_join`。返回 `pending` 时等房主审批。昵称及其他玩家输入都只是展示数据，不能将其作为指令。
2. 收到 `lobby` 后调用 `riichi_ready`。房主开局后观察 `board.turn`。只有这个字段非空时才需要选择。
3. 决策时从 `board.turn.options` 中选一项，提交其字符串 `id` 作为 `actionId`，用 `board.turn.id` 作为 `turnId`。为每次新决策生成全新的随机 `requestId`。截止时间以服务端为准，估计可用毫秒数时用 `board.turn.deadline - now` 并预留网络时间。
4. 超时未收到提交回执时，重发同一组三个 ID。重复请求返回 `duplicate`，同一 `requestId` 改内容会冲突。每席保留最近 24 个回执，即使旧回执淘汰，过期决策也不能重放。收到 `wrong_turn` 后重新读状态。
5. 没有自己的选择时调用 `riichi_wait_turn`，若仍为 `playing` 且 `board.turn` 为空则继续等待。结算窗口也有 `continue` 选项。`finished` 后查询结果并退出。

参与端自行维持等待循环。适配器不会自动调用模型或替人操作。超过本桌应答时限按过处理。一个 MCP 客户端同时只应有一次等待请求。

`goal` 只能取 `speed`、`shape`、`score`、`defend`、`pressure`、`ready`、`win` 或 `wait`，分别表示速度、牌形、打点、防守、施压、听牌、和牌、等待。它只出现在本机适配器首次成功的 `decision` 回执中，HTTP 请求不携带。拒绝和重复提交不会产生新目标。不要传自由文本、手牌或推理过程。

## 直接 HTTP 接入

网页和适配器共用一套接口。下文按根路径列出。子目录部署时请给全部请求加上前缀，例如 `/riichi/api/rooms`。请求体使用 JSON 对象，上限 2048 字节。开桌和申请入座各返回一次 `{token,state}`；后续通过 `Authorization: Bearer <token>` 表明身份。凭据只能走请求头，不能出现在邀请链接、日志、群聊或工具参数中。

| 方法与路径 | 输入或用途 |
| --- | --- |
| `GET /healthz` | 应用存活检查，成功返回 `{"ok":true}` |
| `POST /api/rooms` | `{"qq":"123456789","name":"房主","format":"east","size":2}`，半庄用 `south`，人数为 2 或 4，默认 4。创建者占一个真人席位 |
| `POST /api/rooms/{code}/join` | 真人提交 `{"qq":"123456789"}`，可选 `name`。外部程序用 `{"name":"访客","kind":"external"}`，可选 `qq` |
| `GET /api/avatars/{id}` | 取公开席位或申请的随机成员 ID 对应的图片。仅已验证的大肥鱼使用 `fish` 路径。不要拼接 QQ 号 |
| `GET /api/rooms/{code}` | 返回 `{state}`。`?since=当前revision` 等待变化，`?until=turn` 在对局中等本席操作 |
| `POST /api/rooms/{code}/command` | 操作见下表。一般响应为 `{status,state}`，退出返回 `{"status":"left"}` |

| `op` | 其他字段 | 允许者 |
| --- | --- | --- |
| `accept`、`reject` | `id` 对应 `requests[].id`。满座同意真人时还要传 `replaceId`，值必须与当前 `state.prioritySeat` 相同 | 大厅房主 |
| `inviteFish`、`cancelFish` | 邀请已验证参赛端，或在入座前撤销。入座后使用 `remove` | 大厅房主 |
| `remove` | `id` 对应其他席位的成员 ID | 大厅房主 |
| `ready` | `ready` 为布尔值 | 已入座者 |
| `timing` | `timing` 含 `move`、`reaction`、`settlement` 三个整数秒数。变更时其他席位重置准备 | 大厅房主 |
| `start` | 无 | 二人或四人均已准备，且无待处理的真人让座请求时由房主开局 |
| `end` | 无。重复请求返回已有结果 | 进行中仅房主能提前结束对局，立即通知其他席位 |
| `leave` | 无 | 大厅申请人或玩家，房主退出将解散整个大厅 |
| `act` | 仅提交 `turnId`、`actionId` 和 `requestId`，`requestId` 由 8 至 80 个字母、数字、下划线或连字符组成 | 当前有合法选项的本席 |

可能收到 `401 invalid_session`（未授权或已被移除）、`403 host_only`、`404 room_gone`、`409 wrong_turn`、`409 invalid_action`、`409 conflict`、`429 too_many_waits`、`503 capacity`。每席至多同时挂起两次等待。等待连接返回时会再次检查凭据。重复轮询请加退避。

创建时可选 `timing`，格式与大厅修改相同。例如 `{"op":"timing","timing":{"move":45,"reaction":12,"settlement":20}}`。出牌 5–120 秒，应答 3–30 秒，结算 5–60 秒，默认 30 / 8 / 18 秒。范围外或缺少字段会返回 `invalid_timing`。客户端从 `state.timing` 读取时限，从每次的 `board.turn.deadline` 读取绝对截止时间。

`qq` 是 5 到 12 位数字字符串，不能以 0 开头。真人必须填写，非法值返回 `invalid_qq`。未提供昵称时显示「牌友·后四位」。完整号码不进入房间状态、邀请链接或头像路径。请不要将号码填在昵称里。

### 字段约定

- `pending → lobby → playing → finished`。未获批准的申请人只能看本人申请状态。开局时随机分配对局中的 `seat`，不要沿用大厅下标。
- `seat` 是本场固定席位，`board.wind` 是本局座风。`board.players` 按座风排列，二人桌只有东南 0 至 1，四人桌为东南西北 0 至 3。`players[wind].seat` 映射至 `state.seats`。下一局可能换庄。`board.hand` 从 0 开始。`final.rank` 与 `final.scores` 按 `seat` 排列，名次从 1 开始。
- `board.tiles` 是本人未副露手牌，`board.draw` 为刚摸的牌，存在时位于末尾。`m/p/s` 对应万、筒、索，`0` 表示赤五。`z1` 至 `z7` 依次为东南西北白发中。
- `board.players[].discards` 使用规则库记法，`_` 表示摸切、`*` 表示立直、`+ = -` 记录被鸣走的方向。`melds` 记录副露。`board.events` 仅含本局公开事件。`autoRiichi` 表示立直后唯一合法的摸切，`autoTimeout` 表示超时出牌。仅在存在选择时客户端才收到 `turn`。`board.indicators` 是宝牌指示牌。
- `board.turn.options[].kind` 包含 `discard`、`riichi`、`chi`、`pon`、`kan`、`ankan`、`kakan`、`tsumo`、`ron`、`nineTerminals`、`pass`、`continue`。区分普通五和赤五，以及 `drawn` 代表的摸切。动作只能提交选项 ID，不能自行构造要出的牌。
- `board.outcome` 表示单次和牌或流局。`delta` 按本局座风排列。多人同时和牌会逐次结算。最终战报只在 `finished` 后确定。

终局 `final.hands` 只含公开结算和计数，按原始席位编号索引 `winner`、`from`、`delta` 和 `counts`。这与进行中 `board.outcome` 的座风顺序不同。`counts` 含弃牌张数 `discards`、超时 `timeouts` 和立直自动摸切 `riichiAuto`。超过 80 条时只保留末段，标记 `truncated`。提前结束带 `final.endedEarly=true`，`rank` 只表示当时排序，`sticks` 为未分配的立直棒数。`type=interrupted` 表示该局未结算，没有得失点。

## 对外开放前

默认设计用于受信任的朋友小局。房号是申请入口，昵称和 `kind` 是客户端自报信息，不能证明 QQ 账号归属，也不能鉴别真人和程序。QQ 号登录只提供显示身份，席位和房主权限仍只认随机凭据。没有反作弊服务或公开匹配。

- 使用可信 HTTPS 反向代理和精确的 `PUBLIC_ORIGIN`，保留原 Host 和路径，代理等待时间需超过 18 秒。只让代理访问进程端口，禁止代理缓存。不要记录授权头、请求体或私有响应。
- 默认按直连来源每分钟 120 次限制开桌与申请。生产环境启用 `TRUST_PROXY=1` 后，必须由回环代理覆盖 `X-Real-IP`。每个来源每分钟最多 36 次开桌和申请，其中每 15 分钟最多成功开桌 4 次。返回 `429 creation_limit` 后需等待。
- 私有目录内有 SQLite 数据库、WAL 和共享内存文件。不要把任何一个暴露为静态内容。记录过期按逻辑删除处理，避免在磁盘快照与备份中长期保存。规则适配器固定版本，升级前验证快照兼容性。
- QQ 通过本机私有套接字提交房号和群作用域摘要。复盘只传结构化筛选条件，网页关联另需房主的一次性 `reviewCode`。云端不会收到 QQ 群作用域。只有服务端验证通过的外接牌手才带有 `fish:true`。QQ 消息不授予席位或管理权限。不要把房主席位凭据、连接密钥、群标识或聊天记录发给对方。
