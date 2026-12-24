# 核心接口约定：入场核验

> 主路径：提交预约 → 审批 → **入场核验** → 离场核验。本文约定主路径上最关键的一步——入场核验（到场确认）。
> 约定文件即本文件：`docs/api.md`。

## 会话要求（实验五预备起生效）

所有需身份验证的接口**必须通过 Authorization header 携带会话 token**，身份以会话为准（请求体中的 `user_id` 不被信任）：

```
Authorization: Bearer <token>
```

`token` 由登录/注册成功响应返回（`{"success":true,"token":"...","user":{...}}`），24 小时过期。会话持久化存储，**服务重启后仍有效**（二轮报告 §四：文档与实现已对齐）；需要紧急下线全部会话时调用 `POST /api/logout-all`（携带本人 token，撤销该用户全部 token，见下方约定）。

**安全约定**：token 仅通过 Authorization header 传递，**禁止使用 query 参数或请求体传递**，防止泄漏到日志、浏览器历史记录或 Referer 头。

## 请求

```
POST /api/reservations/:id/checkin
Authorization: Bearer <token>
Content-Type: application/json

{
  "latitude": 22.7123,               // 可选，数字；场地已配置坐标时必传，学生本人核验用
  "longitude": 114.3456              // 可选，数字；同上
}
```

`:id` 为预约 id，放在 URL 路径中。身份由会话决定：本人核验需带定位，管理员代核验跳过定位。

## 成功

HTTP `200`，返回：

| 字段 | 类型 | 说明 |
|---|---|---|
| success | boolean | true |
| checked_in_at | string | 入场核验时间，ISO 8601（UTC） |
| message | string | 给使用者看的提示文字 |

示例：

```json
{
  "success": true,
  "checked_in_at": "2026-11-04T08:30:00.000Z",
  "message": "入场核验成功"
}
```

## 失败（均为本系统实际会发生的情况）

| HTTP 状态 | 触发条件 | 返回 error（提示文字） |
|---|---|---|
| 401 | 未携带 token / token 无效或过期 | `未登录或会话已过期，请重新登录` |
| 404 | 预约 id 不存在 | `预约不存在` |
| 403 | 会话身份既非预约本人也非管理员 | `无权限核验此预约` |
| 400 | 预约状态不是已通过 | `只有已通过的预约才能核验入场` |
| 400 | 已核验入场后重复调用 | `该预约已核验入场，请勿重复操作` |
| 400 | 尚未到入场时间（早于开场前 30 分钟） | `尚未到入场时间，该场地最早可于 XX:XX 入场` |
| 400 | 定位超出场地核验半径 | `定位核验失败：您距「XX」约 XX 米，超出核验范围（XX 米），请到达场馆后再核验` |
| 400 | 场地已配置坐标但请求未携带定位 | `定位核验失败：无法获取您的位置，请允许浏览器定位权限后重试` |

失败响应统一格式：`{ "error": "<提示文字>" }`，前端原样弹出给使用者。

## 会话登出（实验六新增约定）

```
POST /api/logout
Authorization: Bearer <token>
```

登出即**服务端撤销**当前 token（仅清前端 localStorage 不算登出）。

| 字段 | 类型 | 说明 |
|---|---|---|
| success | boolean | true |
| message | string | 提示文字 |

失败：未携带/无效 token → `401 { "error": "未登录或会话已过期，请重新登录" }`。

效果约定：登出后用原 token 访问任何需身份接口必须得到 401；重复登出同一 token 同样返回 401（幂等安全）。

## 全端下线（实验七新增约定）

```
POST /api/logout-all
Authorization: Bearer <token>
```

撤销**当前用户名下的全部 token**（换设备/怀疑泄露/修改口令后使用）。同一用户名的多个 token 中，只要有一个有效即可调用；调用后该用户所有旧 token 全部失效。

| 字段 | 类型 | 说明 |
|---|---|---|
| success | boolean | true |
| message | string | 提示文字（含撤销数量） |

失败：未携带/无效 token → `401 { "error": "未登录或会话已过期，请重新登录" }`。

效果约定：调用后该用户任一旧 token 访问需身份接口必须得到 401。


## 取消时限（实验七问题修复：课件 17.3 必做项「开场前 1 小时禁退」）

`POST /api/reservations/:id/cancel`（学生本人）：

- 已通过（approved/confirmed）的预约，距时段开场不足 **60 分钟**时拒绝取消，此时学生只能到场使用或由管理员处理。
- 返回 `400 { "error": "距开场不足 60 分钟，无法取消预约（开场前 60 分钟以上才可取消）" }`。
- 待审批（pending）的申请可随时撤销；管理员代取消（`POST /api/admin/reservations/:id/cancel`）不受该时限限制。
- 取消成功后若该时段有候补队列，系统按排队顺序自动递补并写入通知。

## 候补队列（满员候补 + 自动递补）

| 接口 | 身份 | 说明 |
|---|---|---|
| `POST /api/time-slots/:id/waitlist` | 学生会话 | 仅在该时段已约满时允许；成功返回 `{ success:true, position, waitlist_id, message }`；未满 `400 该时间段尚有名额，请直接预约`；已在队列 `400 您已在该时间段的候补队列中` |
| `GET /api/waitlist/my` | 会话 | 返回本人候补记录（含 venue_name/date/time_slot/position/status） |
| `POST /api/waitlist/:id/cancel` | 本人会话 | 退出候补；非本人 `403`；已结束 `400` |

递补规则：取消预约释放名额后，按加入候补时间先后把排在最前的候补者自动转为 `approved` 预约并通知（`waitlist_promoted`）；若候补者信誉分不足或与已有预约时间冲突，则标记为 `expired` 并顺延给下一位。

## 时段冲突校验

`POST /api/reservations` 新增：同一学生在同一日期已有 `pending/approved/confirmed` 预约且时间区间与本次重叠（跨场地同样生效）时返回
`400 { "error": "该时段与您已有的预约冲突：「场地名」YYYY-MM-DD HH:MM-HH:MM" }`。

## 自然语言预约助手

`POST /api/assistant/parse`（会话必填，未登录 401）

请求：`{ "text": "明天晚上7点羽毛球" }`

响应：`{ "success": true, "parsed": { raw, venue_id, venue_name, date, time_slot, candidates:[{ id, venue_id, venue_name, date, time_slot, capacity, available, waitlist_count }], reply }, "reply": "..." }`

说明：本地规则解析（场地关键词 / 今天明天后天、周几、M月D日 / 上下午与点分），不直接下单；前端将候选时段交用户确认后再调用 `POST /api/reservations`。`.


## 三档审批（v1.3）

`POST /api/reservations` 按信誉分三档处理：`>=8` 自动通过（`status: approved`）；`6 <= credit < 8` 转管理员人工审批（`status: pending`，响应含 `pending_review: true`，通知类型 `pending_approval`）；`<6` 自动驳回（`status: rejected`）。响应新增 `status` 与 `pending_review` 字段。

## 预约改期（v1.3）

`POST /api/reservations/:id/reschedule`（本人或管理员）

请求：`{ "venue_id": 3, "date": "YYYY-MM-DD", "time_slot": "HH:MM-HH:MM" }`

失败：401 未登录 / 403 非本人 / 404 预约不存在 / 400（状态已结束、已入场、距开场不足 60 分钟（学生）、目标时段不存在、与当前相同、已结束、场地维护中、已约满、与其他预约冲突）。

成功：`{ success: true, reservation, promoted, message: "改期成功" }`；原时段释放后触发候补自动递补。

## 场地维护状态（v1.3）

`PUT /api/venues/:id/status`（管理员）：`{ "maintenance": true|false, "note": "设备检修" }`。
维护中：`GET /api/time-slots` 对应时段 `maintenance:true`、`available:0`；`POST /api/reservations` 与候补加入返回 `400 该场地维护中，暂不可预约（说明）`。

## 个人中心统计（v1.3）

`GET /api/my/statistics`（会话）：`{ success:true, statistics:{ credit, credit_max, credit_line, total, approved, completed, no_show, overtime, cancelled, rejected, monthly:[{month,count}] } }`。

## 导出与备份（v1.3）

- `GET /api/admin/export/reservations?date=&venue_id=&status=`：支持日期/场地/状态筛选。
- `GET /api/admin/students/export`：导出入学名单 CSV。
- `GET /api/admin/backups`：列出 backups/ 中 data.json / app.db 备份。
- `POST /api/admin/backups/restore`：`{ "file": "data.json.YYYY-MM-DDTHH-MM-SS" }` 仅允许在线恢复 data.json（恢复前自动保存 pre-restore 快照）；app.db 备份需停机手动替换。

## 通知长轮询（v1.3）

`GET /api/notifications/poll?since=<ISO 时间>`（Authorization 头）：首次不带 since 立即返回 `{ changed:true, server_time }`；带 since 时最多挂起 20 秒，期间出现新通知（> since）立刻返回 `changed:true`，超时返回 `changed:false`。前端据此替代 15 秒定时轮询。
