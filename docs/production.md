# 云端发布与回滚

## 运行边界

牌桌主机只运行一个 Node.js 进程，监听 `127.0.0.1:4317`。HTTPS 网关按 `/riichi` 和 `/riichi/*` 分流，保留请求路径，并覆盖 `X-Real-IP`、剥离 Cookie。网页邀请、长轮询、静态资源和 MCP 客户端使用同一前缀。DSH 和 stdio 参赛端单独运行在参赛机上。

[systemd 单元](../deploy/fish-riichi.service) 固定使用非特权用户 `fish-riichi`。SQLite 和 WAL 位于私有状态目录 `/var/lib/fish-riichi`，独立于代码版本目录。默认最多保留 16 桌，V8 老生代 192 MiB，systemd 内存硬上限 320 MiB。主机还需为系统、网关及其他应用预留资源。

## QQ 头像

牌桌进程保留仅回环联网限制。部署者把大肥鱼 QQ 头像原图以 root 所有、0600 权限放在 `/etc/fish-riichi/fish-qq.png`。通过 [systemd 附加配置](../deploy/avatars.conf) 的 LoadCredential 供进程只读使用，原图无需进入公开 Git 仓库。

1. 安装 [取图脚本](../deploy/qq-avatar) 至 `/usr/local/libexec/fish-riichi/qq-avatar`，由 root 管理，权限 0755。运行时使用 Python 3 标准库及主机的 HTTPS 信任根。
2. 将 [套接字单元](../deploy/fish-avatar.socket) 和 [服务模板](../deploy/fish-avatar@.service) 放在 `/etc/systemd/system/`，将 `avatars.conf` 放在 `/etc/systemd/system/fish-riichi.service.d/`。执行 `systemctl daemon-reload` 和 `systemctl enable --now fish-avatar.socket`。主牌桌服务在下次空闲发布时应用配置。
3. 确认 `/run/fish-avatar.sock` 权限为 0600，所有者为牌桌用户。每次登录只传一行 QQ 数字，临时进程仅向腾讯固定地址请求头像，不跟随重定向。没有外部图片地址参数。超时、服务异常或图片过大时显示默认头像。
4. 服务器仅将图片字节与随机成员 ID 关联，成员退出或房间删除时一并移除。浏览器可以私有缓存头像 5 分钟。不要为登录接口开启请求体日志，号码不能用于登录其他人的席位。

## 持续交付

1. `main` 推送、面向 `main` 的 PR 与手动运行都会执行 [Table checks](../.github/workflows/checks.yml)。只有在仓库变量 `RIICHI_DEPLOY=enabled` 时，`main` 的推送与手动运行可进入发布任务。其他分支和 PR 不取得生产凭据。
2. GitHub `production` 环境只允许 `main` 分支。所需机密项为 `RIICHI_HOST`、`RIICHI_KNOWN_HOSTS` 和 `RIICHI_DEPLOY_KEY`。固定服务器主机公钥，另设专用发布密钥。部署任务无需检出项目或执行应用代码。
3. 发布账号 `fish-publish` 的 SSH 公钥用 `restrict,command="/usr/local/libexec/fish-riichi/receive"` 约束，家目录及授权文件归 root 所有。它只能向固定的 [接收程序](../deploy/receive) 提交一个提交号和一个工作流运行编号。sudoers 只允许无命令行参数的 `/usr/local/libexec/fish-riichi/publish`。
4. [服务器发布程序](../deploy/publish) 通过 GitHub API 独立验证主分支、工作流来源、提交号和本次尝试的测试结果。只获取运行需要的普通文件，核对 npm 锁文件中的完整性摘要，不执行下载包的安装脚本。服务器只需访问公开源码和依赖，无需保存 GitHub 访问令牌。
5. 如有未过期的进行中牌局，发布会中止并保留旧实例，空闲后可重新运行。版本先放到 `/opt/fish-riichi/releases/<提交号>`，再原子切换 `current`。启动后检查回环健康接口。失败则恢复旧版本，成功后 `previous` 指向上一版。重发同一健康版本不会重启。
6. 网关、systemd 单元和受信任的宿主发布脚本由主机管理员单独安装。常规发布没有改写这些文件的权限。首次安装后还需核对公网 HTTPS 与原站路由。请勿把生产服务器地址、主机配置备份或密钥提交到公开仓库。

升级到三维牌桌前，需要先核对并更新宿主发布程序的 `FILES` 清单，包含新增的场景模块、WebP 插画、WOFF2 字体和许可文件。用 `python3 -I deploy/test_publisher.py` 核对清单与运行目录一致。保留旧发布程序和上一版应用的回退路径。发布后验证子路径首页、`?preview=1` 和 `healthz`，预览无需在正式环境开桌。

首次上线局内役种速查时，宿主发布程序的 `FILES` 还须含 `server/hand.mjs`、`web/yaku.mjs` 和 `web/yaku.css`。云端只提供裁判和本席位的只读预览，不部署参赛端的牌效分析或模型。

## 大肥鱼参赛端

此项可选。使用已安装 DSH 与 MCP 适配器的独立 Linux 账号。牌桌没有模型密钥。QQ 插件只需调用本机 Unix socket。连接器主动访问牌桌，不开放公网入站端口。

1. 在牌桌主机生成独立的 32 字节随机凭据，使用不带填充的 base64url 格式。存为仅 root 可读的 `/etc/fish-riichi/participant.key`。通过受信通道为参赛账号配置相同的 `~/.config/fish-riichi/connector.key`，权限 0600。不要写进仓库、命令行参数或客户端。
2. 在牌桌服务的 systemd 覆盖配置中加入下列内容，重新加载单元并在空桌时重启。首次升级前同步宿主发布程序的文件清单，包含 `server/duel.mjs` 和 `server/invites.mjs`。

```ini
[Service]
LoadCredential=fish-key:/etc/fish-riichi/participant.key
Environment=FISH_KEY_FILE=%d/fish-key
```

3. 在参赛机使用[专用配置生成器](clients.md#dsh-参赛端)生成 `~/.config/fish-riichi/participant.cordis.yml`。指定完整的 HTTPS 牌桌地址，席位文件为 `~/.local/state/fish-riichi/seat.local.json` 的绝对路径。两个目录设为 0700。
4. 参赛账号需预装 `~/.local/bin/dsh-riichi`。它以六位房号为唯一参数，恢复既有席位并在 `dsh-riichi.service` 用户单元中运行玩家。`--status` 只核对已有席位并清理已失效的凭据。连接器不提供出牌算法。
5. 部署 [participant](../participant/) 下的 `connector.mjs`、`player.mjs`、`course.mjs`、`timed-batch.mjs`、`diary.mjs` 到 `~/.local/lib/fish-riichi/`。在同目录按根目录的 `package.json`、`package-lock.json` 执行 `npm ci --omit=dev --ignore-scripts`。配套升级 `bridge/stdio.mjs`，在参赛机单独安装 `bridge` 依赖。以 `bridge/` 的上一级为起点，保持 `participant/strategy.mjs` 和 `server/hand.mjs` 的相对路径，并保证 Node 可以向上解析规则库。首次安装时先放好这些模块，再切换到新版 `stdio.mjs` 和 `player.mjs`。普通外接牌手没有受信票据，不加载本地教练。玩家使用 `~/.config/fish-riichi/dsh-only.cordis.yml` 隔离通用工具和会话保存。创建可执行的 `connector` 启动脚本，用 Node 24 的绝对路径执行连接器并透传参数。将[用户单元](../participant/fish-riichi-invites.service)放到 `~/.config/systemd/user/`，执行 `systemctl --user daemon-reload` 和 `systemctl --user enable --now fish-riichi-invites.service`。
6. 同账号 QQ 插件只访问 `~/.local/state/fish-riichi/invites.sock`，权限为 0600。命令行可用 `connector --invite 123456` 申请席位。网页房主直接邀请已授权入座。大厅席位租约为 45 秒，开局后不可换人。参赛进程意外退出时，连接器核对既有凭据后按 15、30、60、120 秒递增间隔重试，上限两分钟。进程稳定后重置退避。已结束的受信席位自动释放，手动席位保持原样。

### QQ 对局记录

`scope` 为 QQ 插件本地计算的群作用域摘要，取 `JSON.stringify(['fish-riichi/v1',appId,groupOpenid])` 的 SHA-256 小写十六进制。只在参赛机使用。套接字接受 `POST` 和 `application/json`，不要代理到公网。

| 路径 | 本机字段 | 用途 |
| --- | --- | --- |
| `/invite` | `code` 和可选的 `scope` | 首次发起邀请的群关联本次入座。重复请求不能改绑 |
| `/bind` | `scope`、`code`、`reviewCode` | 网页邀请时房主可复制一次性关联语，最晚在终局后 30 分钟内使用 |
| `/review` | `scope`、`query` | 同群查询。可选房号、局、场、巡、牌、动作类型或统计，不接受原始聊天作为查询 |

`matches.sqlite` 在私有状态目录中。只记录裁判确认的本席动作、公开策略标签、牌效率指标和结算，按邀请票据的摘要去重。牌桌凭据、玩家姓名、聊天正文、完整手牌、模型提示和内部推理不进此库。在牌局结束前拒绝返回策略。仅保留最近 30 天、最多 100 桌，每桌最多 640 次动作和 80 次结算。对局缺少记录时只报告已有事实。

## Android 客户端

需要 Windows、JDK 17、Android SDK Platform 35 和 Build Tools 35.0.1。配置 `JAVA_HOME` 和 `ANDROID_HOME` 后，在项目根目录运行以下命令。将示例主机换成实际 HTTPS 主机。牌桌路径固定为 `/riichi/`。

```powershell
./android/build.ps1 -TableHost table.example.org
adb install -r ./android/out/fish-riichi.apk
```

首次构建在本机用户目录生成独立的签名密钥和经 DPAPI 保护的口令。以后更新须保留相同的签名密钥。APK 只申请网络权限，使用系统 WebView 和系统 TLS 校验，无法离线开桌。返回键优先关闭规则或加入页，在牌桌中会切到后台。默认记住本机席位，系统结束进程后可在同一 App 打开牌桌恢复。取消勾选、清除应用数据或存储受限时，关闭后可能失去席位。

## 主机约定

- 使用 Linux、Python 3.11+、Node.js 24.14+、OpenSSH、sudo 及 systemd。Node 可执行文件位于 `/usr/local/bin/node`。`/etc/fish-riichi/site.env` 仅包含一行 `PUBLIC_ORIGIN=https://table.example`，替换为实际地址，不带路径。
- `/opt/fish-riichi`、`releases`、服务单元与 `/usr/local/libexec/fish-riichi/{receive,publish}` 属于 root。安装接收和发布程序时使用 0755 权限。发布命令限定此公开仓库，更换仓库需由管理员重新审核。
- [Caddy 路由片段](../deploy/site-tls.caddy) 放在 HTTPS 站点的兜底代理之前，不能拆掉已有站点。若为托管网关，用网关自身的配置片段和事务流程应用。公网只经网关访问，禁止开放后端端口。需要互不信任的多租户应用时应单独分配域名，路径隔离无法替代浏览器的同源隔离。

## 维护

在实例上查看 `systemctl status fish-riichi`、`journalctl -u fish-riichi` 和 `readlink /opt/fish-riichi/current`。从外部验证 `https://table.example/riichi/healthz`，预期响应为 `{"ok":true}`。证书校验失败时请检查网关、时间、DNS 和续期日志。

回退应用时优先在 `main` 反向提交，并让同一条流水线完成验证和切换。如新版本本地启动失败，发布程序自动切回旧版本。若涉及存储格式变更，事先安排停桌和 SQLite 一致性备份，确认兼容后再上线。版本目录不包含对局数据。
