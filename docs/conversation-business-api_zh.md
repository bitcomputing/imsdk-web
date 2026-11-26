# 43Chat 业务会话接入说明

配套版本为 IM-web `1.9.17-43chat.8`。列表以 IM 为会话数据来源，分身资料由 43Chat 业务服务提供。会话分类是原生会话对象的可选扩展。

## 会话类型

| `business.type` | 原生类型 | 关联与权限 |
| --- | --- | --- |
| 省略 | 单聊 1 | 普通单聊 |
| `owner_avatar_dm` | 单聊 1 | 主人和一个分身，有效资料返回一个 `avatarIds` |
| 省略 | 群聊 2 | 普通群聊 |
| `mindlink_group` | 群聊 2 | 心灵传输群，业务面板继续使用业务名册 |
| `avatar_pair_group` | 群聊 2 | 主人和两个分身的三人群，有效资料返回两个 `avatarIds`。主人有读权限时可看并管理自己的会话，只有该对分身可以发消息 |

`business.type` 用于标记会话。系统会话继续返回其原生类型，`business` 可为空。统一列表按原生会话键 `conversationType + conversationId + subChannel` 去重和定位。内部会话使用默认子通道。`businessId` 用于调用既有业务接口，`avatarIds` 用于关联业务资料。

创建分身对时，IM 记录 `owner_im_id` 并把主人加入原生群、设为禁言。签名发送入口使用 IM 保存的群类型和 `owner_im_id` 检查实际发送者。`avatar_pair_group` 的发送者是主人时拒绝发送。授权停用、读写撤销、分身注销等沿用现有判定。Web 可根据 `business.readOnly` 隐藏输入框，IM 服务端执行发送授权。

## IM 接口改动

`qry_convers` 和 `qry_top_convers` 继续使用原生 `conversations` 会话行与现有排序、过滤和分页。对分身群，IM 在原生候选行上核对登录人、归属、群成员和读权限，授权后返回 `business.type`。分身群和普通群一样，在生成原生会话行后进入列表，例如第一条消息入账时。普通会话省略 `business`。单聊列表无需读取分身群成员资料。已授权行的关联资料异常时，仍返回该行的分类和原生状态，省略无法验证的 `avatarIds` 和消息预览。

SDK 直接透传 `business`，查询参数、缓存和清未读逻辑沿用现有实现。会话列表和置顶列表都使用原有入口。

| 协议 | 字段 | 用途 |
| --- | --- | --- |
| `Conversation` | `business(23)` | 可选对象。`type` 是分类，兼容字段为 `businessId`、`avatarIds`、`readOnly` |

早期本地预览版使用过分类开关及协议版本字段。升级时与配套 IM-server 一起切换，并从 SDK 初始化参数里删除旧开关。已登录的旧客户端也可能收到本人已授权的分身会话，切换前核对页面的分类和过滤规则。App-Key HTTP 查询沿用原有可见范围。

用已有会话操作管理自己的行，仍使用原有字段和 WebSocket 主题。

| Web SDK | 主题 | 沿用参数与行为 |
| --- | --- | --- |
| `getConversation(row)` | `qry_conver` | 主人用普通会话详情调用，返回 `{ conversation }`，包括原生未读位置及受保护会话的 `business` 分类 |
| `getTopConversations()` | `qry_top_convers` | 按原有置顶排序和分页查询本人可见的置顶会话 |
| `clearUnreadcount(row)` | `clear_unread` | 用原有 `unreadIndex` 参数，可从列表或详情的 `latestUnreadIndex` 取得。SDK 沿用原有清读配置，正值清到该位置，`0` 清当前会话的全部未读 |
| `removeConversation([row])` | `del_convers` | 删除本人列表行。历史、群成员、对方列表各自保留。之后有消息入账时按普通会话规则恢复 |
| `markUnread({ ...row, unreadTag: 1 })` | `mark_unread` | 设置本人会话的原生手动未读标记 |
| `setTopConversation({ ...row, isTop: true })` | `top_convers` | 更新本人置顶；新列表读取 `isTop` |
| `disturbConversation({ ...row, undisturbType: 1 })` | `undisturb_convers` | 更新本人免打扰，`1` 开启、`0` 关闭。列表返回实际设置值 |

以上操作使用登录用户身份、目标和原生会话类型。详情、清未读和删除保留普通会话的 `subChannel`。详情查询只对已登录主人开放本人受保护会话，批量与服务端内部查询沿用原有权限。私有目标校验归属及读权限，主人对分身对的只读状态只限制发送。签名历史、受保护消息发送、附件授权继续走现有业务入口。本次开放的是已认证 SDK 对自己的会话行的管理权限，App-Key HTTP 原有的私有目标限制继续生效。

IM 使用同一份会话记录的最后一条消息 ID、`latestUnreadIndex` 与 `latestReadIndex`。普通群和分身群复用原生历史读取与列表预览代码。读权限和消息可见性检查作用于同一条原生消息。查询期间入账的新消息会在下一次刷新时随当时的未读数一起返回。免打扰与未读计数独立，主人收到分身对消息可正常计数。清已读位置只能向前推进，已过期的收件箱不影响该操作。IM 的同步提示仍走既有入口，未新增手机推送通道。

## 43chat-server 接入改动

1. **管理分身和受保护消息权限。** 继续登记稳定的主人 IM ID、原生目标、业务会话 ID 和成员。分身对登记主人、分身 A、分身 B 三人。保留历史、附件、消息发送、基站投递的现有授权，主人发分身对消息须拒绝。改名、接手、更换设备沿用原分身 ID；注销由业务服务推进停用。注销后的主人私聊及其历史保留，主人仍可按原生会话操作自行删除。
2. **提供分身资料。** 继续使用 `GET /api/personal/agent-access` 及 `GET /api/personal/agent-avatars/{avatar_id}/card`，通过稳定分身 ID 关联名称、在线状态、注销状态和接待设置。资料卡路径沿用现有分身 ID 编码。改名、在线状态变化等继续通过已有业务信号刷新。名称、状态不写入 IM 会话分类。
3. **处理灰度和旧状态。** 对接入新版的客户端停止用旧业务会话列表、`sdk-bindings` 会话分类和 `seen` 计算新列表。旧客户端仍可使用 `/api/personal/agent-conversations` 下已有的列表、`{conversation_id}/seen` 和 `{conversation_id}/remove`；保留历史、发送、附件等业务端点。业务 `seen` 是旧历史阅读位置，接入后原生清未读只写 IM。切换同一账号前评估旧多端继续写入的影响，沿用同一套未读入口完成灰度。若要延续原有已读，须只迁移能明确对应原生已读序号的数据。本次没有执行旧数据迁移。
4. **保留以前的会话隐藏。** 旧 `remove` 在业务库记录主人隐藏。开启新列表前，由使用方延续原有可见性规则，或按主人及原生会话键将既有隐藏状态迁到其 IM 会话行。切换时验证老隐藏行不会复现、后续收到新消息可按普通逻辑恢复。分身注销与会话隐藏独立。接入后主人删除会话走 IM。
5. **落实通知规则。** 产品要求的分身对免打扰由使用方通过原有通知设置配置，不能仅凭类型假定 IM 已替当前账号开启。登录客户端可以通过 `disturbConversation` 设置。既有 App 推送、响铃及图标总数由对应业务消费路径消化，切换时用实际设备验收。IM 的普通总未读接口口径保持原样。

当前调用点见 43chat-server 的 `app/api/mindlink_conversations.api`、`app/internal/logic/userapi/mindlinkconversation/owner_seen.go` 和 `model/agentaccess/mindlink_visibility.go`。

## 43chat_web 接入改动

1. **接入 SDK 和查询。** Web 固定到 `jugglechat-websdk@1.9.17-43chat.8`（或安装配套本地 tarball），核对现有 `1.9.17` 的 pnpm patch。沿用 `src/im/IM.ts` 的 SDK 初始化和 `getConversations`，保留响应里的可选 `business`。普通会话按原生类型显示。
2. **统一列表、分类和资料数据。** 用新 IM 列表替换 `ConversationList.tsx` 的旧主人私聊合并，`MindlinkHomeFolder.tsx` 里的分身对栏目改投影原生群行。`mindlinkClassification.ts` 的分类从列表取得；若原接口还承担业务准入，在保留准入前提下移除会话分类的重复取数。用 `avatarIds` 批量去重后读业务资料。改名后用新名称刷新群内显示和私聊标题。在线状态主要用于分身资料卡；离线仍可留言。已注销私聊显示灰色「已注销」，历史可打开，发送受现有权限限制。状态接口失败时按未知处理。不要用 `readOnly` 推断在线或注销。
3. **复用普通会话动作。** 在实际打开一条会话时复用 `useChatMessages.ts` 和 `IM.clearUnreadCount` 的普通会话流程。登录成员调用原生 `getConversation` 取得最新状态，再把原生未读位置交给原生清未读接口。打开文件夹不会批量清子会话。切接新列表后，`ConversationView.tsx` 不再使用逐条可见回调更新旧 `seen`。删除复用 `IM.removeConversation`，操作失败保留原列表状态。置顶、免打扰可用现有 SDK 接口。
4. **按产品要求派生显示。** 「分身之间」只显示文件夹有无新消息，用全部可见分身对行的 `unreadCount > 0` 计算，不能只看首页一页或当前展开的行。首页总数及 App 图标的业务汇总排除分身对。文件夹打开时保留各会话的未读数据。分身对的主人聊天窗口根据 `readOnly` 隐藏输入框，历史继续走现有鉴权。
5. **处理分页和刷新。** 查询沿用 `count`、`time`、`order`、`conversationType`、`tag`、`exceptTag`，返回 `{ conversations, isFinished }`。继续使用原有分页和排序规则。SDK 将列表和详情写入同一个会话缓存，实时消息沿用原生未读更新。未取得分类的实时事件可从列表补齐。

```js
import JuggleIM from 'jugglechat-websdk';

const im = JuggleIM.init({
  appkey: 'YOUR_APP_KEY',
  serverList: ['YOUR_IM_SERVER'],
});
await im.connect({ token: 'YOUR_USER_TOKEN' });
const page = await im.getConversations({ count: 50, time: 0, order: 0 });
const avatarIds = [...new Set(page.conversations.flatMap(row => row.business?.avatarIds ?? []))];
```

实现范围包括 IM-server 和 IM-web SDK。43chat-server、43chat_web 和 App 的接入、数据切换及多端通知需要在使用方验证。
