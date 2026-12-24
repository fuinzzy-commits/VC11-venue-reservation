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
