# AW 日程快照与日历订阅服务

这个本机服务将本机 schedule bucket 的完整内容写成 JSON 快照，通过现有 Seafile 文件夹同步；它也合并本机、快照和过渡期 aw-sync 副本，提供苹果日历可订阅的完整 ICS。

日程统一在 AW 中新增、修改和删除。苹果「日历」订阅只负责显示，不需要 EventKit 或日历访问权限。

## macOS 安装与更新

需要 Python 3.9 或更新版本，以及可用的 `Asia/Shanghai` IANA 时区数据。macOS 的系统时区数据库通常已满足要求，本次 macOS 安装无需第三方 Python 包。安装脚本会在更改服务前验证解释器、时区并编译和导入待安装模块；检查失败时保留已有服务继续运行。

在源码仓库或发布的 dist 仓库中运行：

```sh
python3 scripts/install-schedule-service.py --dry-run
python3 scripts/install-schedule-service.py --install
```

安装脚本将 `server.py` 和 `ical.py` 复制到 `~/Library/Application Support/activitywatch/schedule-service/`，创建用户 LaunchAgent `org.activitywatch.schedule-service`，立即启动，并在登录后自动运行。它不修改 ActivityWatch 的配置，不启动额外的 aw-server，也不访问 SQLite。

更新服务时重新运行 `--install`。已有端口、AW 地址、快照目录、时区、刷新周期和额外允许来源会保留，只有显式提供的参数被更新。例如：

```sh
python3 scripts/install-schedule-service.py --install --python /opt/homebrew/bin/python3 --poll-seconds 60
```

可选参数：`--host`、`--port`、`--aw-url`、`--snapshot-dir`、`--timezone`、`--poll-seconds`、`--cache-dir`、`--allow-origin`。`--allow-origin` 可以重复；提供时替换之前配置的额外来源。默认只监听本机 `127.0.0.1:5601`，读取 AW 的 `http://127.0.0.1:5600`。

状态与日志：

```sh
curl http://127.0.0.1:5601/api/status
launchctl print gui/$(id -u)/org.activitywatch.schedule-service
```

日志位于 `~/Library/Logs/activitywatch/schedule-service/`，缓存位于 `~/Library/Caches/activitywatch/schedule-service/`。若状态仍未就绪，确认 ActivityWatch 正常运行，然后查看 `stderr.log`。服务失败会由 LaunchAgent 重试。

如需移除服务，明确运行：

```sh
python3 scripts/install-schedule-service.py --uninstall
```

卸载停止 LaunchAgent 并移除已安装的服务源码；保留 JSON 快照、缓存、日志和无关文件。

## 苹果日历订阅

先确认 `http://127.0.0.1:5601/api/status` 已就绪。在苹果「日历」中选择「文件 → 新建日历订阅」，填入：

```text
http://127.0.0.1:5601/schedule.ics
```

粘贴时保留完整 `http://127.0.0.1:5601/schedule.ics`，选择存储在本机，并设置自动刷新周期。
本机 HTTP 服务未使用 TLS，苹果日历可能提示「不安全连接」；确认地址是自己的本机服务后，由用户决定继续订阅。
不要将地址改为 `webcal://` 或 `https://`：已在本机观察到 webcal 调用链尝试 TLS，纯 HTTP 服务会拒绝这类请求。
AW 页面提供复制地址与菜单操作说明，避免自动转换传输协议。
AW 新增、修改或删除日程后，日历在下一次订阅刷新时更新；也可以手动刷新验证。服务输出全部可见日程，覆盖当前网页周/月以外的日期。

Air 和 mini 各自订阅自己的本机地址，显示各自合并后的日程。`127.0.0.1` 指当前电脑，不能作为 iPhone 可访问的 Mac 地址；手机订阅需要以后提供稳定且可达的服务地址。

AW 页面关闭后，本机服务仍按低频轮询更新内容。Seafile 的同步延迟、服务的刷新周期和苹果日历的自动刷新周期会依次影响可见时间。

## 快照与失败行为

快照默认位于 `~/ActivityWatchSync/schedule/<hostname>.json`。每机写自己的完整快照，保留 uid 和删除墓碑，先写临时文件再原子替换。Seafile 冲突副本也按 `*.json` 收集。

只同步这些纯 JSON 文件。不要将任何 SQLite 文件交给 Seafile 同步。

损坏或暂不可读的快照会被记录为警告，AW 页面可以继续显示其他来源。日历订阅不会把读取失败当成删除：它保留最近一次成功的完整 ICS；没有可用内容时返回失败状态，避免用空日历清除已有日程。

服务 API：

| 请求 | 功能 |
| --- | --- |
| `GET /api/status` | 就绪状态、订阅地址、刷新时间和警告 |
| `GET /api/snapshots` | 可读快照，按 mtime 从新到旧排列；单文件失败返回警告 |
| `POST /api/refresh` | 重新读取 AW、写本机快照并刷新完整订阅 |
| `GET /schedule.ics` | 最近成功生成的完整只读订阅 |

## Windows 与前台运行

服务本身使用 Python 标准库，可在 Windows 或其他平台前台运行；macOS LaunchAgent 安装脚本仅支持 macOS。Windows 需要 Python 3.9+ 和可用的 IANA 时区数据库。Windows 通常没有供 `zoneinfo` 使用的系统 IANA 时区库，单独安装 Python 不能保证默认时区可用。

先验证启动服务所用的同一个 Python 解释器：

```powershell
python -c "from zoneinfo import ZoneInfo; print(ZoneInfo('Asia/Shanghai'))"
```

如果出现 `ZoneInfoNotFoundError`，为该解释器提供时区数据，例如安装 `tzdata`，然后重新验证：

```powershell
python -m pip install tzdata
python -c "from zoneinfo import ZoneInfo; print(ZoneInfo('Asia/Shanghai'))"
```

确认验证成功后再启动。这里的 `tzdata` 需求适用于缺少时区数据库的 Windows 环境，macOS 使用现有系统时区数据。

在服务文件所在的项目目录运行：

```powershell
python scripts/schedule/server.py --snapshot-dir "$env:USERPROFILE\ActivityWatchSync\schedule"
```

需要登录后启动时，可以在 Windows「任务计划程序」创建登录触发任务，程序填写 Python 的完整路径，参数填写 `server.py` 的完整路径及配置参数，并设置服务目录为起始目录。这是前台程序的启动配置，不包含 Windows 系统服务安装器。

Windows 日历客户端如果支持 ICS URL 订阅，也可以使用本机 `http://127.0.0.1:5601/schedule.ics`；具体刷新方式由客户端决定。

## 发布给消费机

静态网页 dist 更新后，消费机还需运行本节的服务安装命令。发布树必须同时带上 `scripts/install-schedule-service.py` 和 `scripts/schedule/{server.py,ical.py,README.md}`，保持相对目录关系；源码和消费机安装脚本都从其同级 `schedule/` 目录读取服务文件。
