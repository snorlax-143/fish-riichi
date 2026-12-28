# 云端发布与回滚

## 运行边界

牌桌主机只运行一个 Node.js 进程，监听 `127.0.0.1:4317`。HTTPS 网关按 `/riichi` 和 `/riichi/*` 分流，保留请求路径，并覆盖 `X-Real-IP`、剥离 Cookie。网页邀请、长轮询、静态资源和 MCP 客户端使用同一前缀。DSH 和 stdio 参赛端单独运行在参赛机上。

[systemd 单元](../deploy/fish-riichi.service) 固定使用非特权用户 `fish-riichi`。SQLite 和 WAL 位于私有状态目录 `/var/lib/fish-riichi`，独立于代码版本目录。默认最多保留 16 桌，V8 老生代 192 MiB，systemd 内存硬上限 320 MiB。主机还需为系统、网关及其他应用预留资源。

## 持续交付

1. `main` 推送、面向 `main` 的 PR 与手动运行都会执行 [Table checks](../.github/workflows/checks.yml)。只有在仓库变量 `RIICHI_DEPLOY=enabled` 时，`main` 的推送与手动运行可进入发布任务。其他分支和 PR 不取得生产凭据。
2. GitHub `production` 环境只允许 `main` 分支。所需机密项为 `RIICHI_HOST`、`RIICHI_KNOWN_HOSTS` 和 `RIICHI_DEPLOY_KEY`。固定服务器主机公钥，另设专用发布密钥。部署任务无需检出项目或执行应用代码。
3. 发布账号 `fish-publish` 的 SSH 公钥用 `restrict,command="/usr/local/libexec/fish-riichi/receive"` 约束，家目录及授权文件归 root 所有。它只能向固定的 [接收程序](../deploy/receive) 提交一个提交号和一个工作流运行编号。sudoers 只允许无命令行参数的 `/usr/local/libexec/fish-riichi/publish`。
4. [服务器发布程序](../deploy/publish) 通过 GitHub API 独立验证主分支、工作流来源、提交号和本次尝试的测试结果。只获取运行需要的普通文件，核对 npm 锁文件中的完整性摘要，不执行下载包的安装脚本。服务器只需访问公开源码和依赖，无需保存 GitHub 访问令牌。
5. 如有未过期的进行中牌局，发布会中止并保留旧实例，空闲后可重新运行。版本先放到 `/opt/fish-riichi/releases/<提交号>`，再原子切换 `current`。启动后检查回环健康接口。失败则恢复旧版本，成功后 `previous` 指向上一版。重发同一健康版本不会重启。
6. 网关、systemd 单元和受信任的宿主发布脚本由主机管理员单独安装。常规发布没有改写这些文件的权限。首次安装后还需核对公网 HTTPS 与原站路由。请勿把生产服务器地址、主机配置备份或密钥提交到公开仓库。

## 主机约定

- 使用 Linux、Python 3.11+、Node.js 24.14+、OpenSSH、sudo 及 systemd。Node 可执行文件位于 `/usr/local/bin/node`。`/etc/fish-riichi/site.env` 仅包含一行 `PUBLIC_ORIGIN=https://table.example`，替换为实际地址，不带路径。
- `/opt/fish-riichi`、`releases`、服务单元与 `/usr/local/libexec/fish-riichi/{receive,publish}` 属于 root。安装接收和发布程序时使用 0755 权限。发布命令限定此公开仓库，更换仓库需由管理员重新审核。
- [Caddy 路由片段](../deploy/site-tls.caddy) 放在 HTTPS 站点的兜底代理之前，不能拆掉已有站点。若为托管网关，用网关自身的配置片段和事务流程应用。公网只经网关访问，禁止开放后端端口。需要互不信任的多租户应用时应单独分配域名，路径隔离无法替代浏览器的同源隔离。

## 维护

在实例上查看 `systemctl status fish-riichi`、`journalctl -u fish-riichi` 和 `readlink /opt/fish-riichi/current`。从外部验证 `https://table.example/riichi/healthz`，预期响应为 `{"ok":true}`。证书校验失败时请检查网关、时间、DNS 和续期日志。

回退应用时优先在 `main` 反向提交，并让同一条流水线完成验证和切换。如新版本本地启动失败，发布程序自动切回旧版本。若涉及存储格式变更，事先安排停桌和 SQLite 一致性备份，确认兼容后再上线。版本目录不包含对局数据。
