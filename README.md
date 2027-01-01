# aw-webui

A web-based UI for ActivityWatch, built with Vue.js

[![Build Status](https://github.com/ActivityWatch/aw-webui/workflows/Build/badge.svg)](https://github.com/ActivityWatch/aw-webui/actions)
[![Coverage Status](https://codecov.io/gh/ActivityWatch/aw-webui/branch/master/graph/badge.svg)](https://codecov.io/gh/ActivityWatch/aw-webui)
[![Known Vulnerabilities](https://snyk.io/test/github/ActivityWatch/aw-webui/badge.svg)](https://snyk.io/test/github/ActivityWatch/aw-webui)

## 插画周报、月报和年报

在导航菜单打开 **周报 · 月报 · 年报**，选择周期和日期，查询完成后即可打开插画版。

| 周期 | 默认范围 | 指定日期示例 |
| --- | --- | --- |
| 周报 `#/reports/week` | 上一个完整周，沿用每周开始日设置 | `#/reports/week/2026-12-23` |
| 月报 `#/reports/month` | 上一个完整自然月 | `#/reports/month/2026-12-01` |
| 年报 `#/annual-report` | 上一个完整年度 | `#/annual-report/2026` |

- 周报和月报直接查询指定周期及上一周期，不扫描全年。完整周期按各自实际天数比较，尚未结束时取相同进度。上月没有对应日期或上期无记录时不计算增幅。逐日记录按周期内第几天对齐，无记录不等于没有使用。

- 阅读器支持轻触、滑动、方向键、自动播放和配乐。可从目录跳转到任意章节，也能在对应页面查看月历、24 小时分布和常用应用同比。
- 末页的 **称号图鉴** 列出原创徽章和判定依据。年报共 32 枚，周报和月报各有 15 枚适合短周期的徽章，可切换已解锁称号。默认按传说、史诗、稀有、普通顺序推荐各档第一枚已解锁称号。星数表示条件难度，不代表人群比例。所选称号会出现在导出的海报、短片和离线文件中。
- 在目录中下载可离线打开的单文件 HTML，在最后一页生成 PNG 海报。浏览器支持 MediaRecorder 和画布录制时，还能录制配乐短片。录制期间保持页面可见，格式取决于浏览器。
- 数据来自本机 ActivityWatch 的桌面活动。按设置里的每日开始时间划分日期，多台设备的未离开时段取并集。应用和分类只统计前台窗口与活跃时段的交集。零记录不参与最低值排名。累计活跃时长不能直接代表工时。
- 本年度截至查询时刻，上年按相同的本地日期和时间截取。任一期缺少整月记录时，不显示百分比变化。活跃日均只计算有记录的日子。历史数据补齐或分类规则更新后，点击 **刷新数据** 重算。
- 插画报告在浏览器内生成，无需 MCP 或模型密钥。章节按实际记录选择。离线文件包含每日汇总、部分应用和分类名称，分享前请检查。若只想分享概览，可选择最后一页的海报。

阅读器及原创插画、配乐在 `static/static/annual/`（多一层 static 是因为 aw-server-rust 只对 /、/css、/fonts、/js、/static 等白名单前缀做静态服务，/annual 前缀会 404）。数据查询和统计在 `src/util/annualReport.ts`、`annualPeriod.ts` 和 `annualStory.ts`。运行 `npm test -- --runInBand --coverage=false annual` 检查这一功能。

## Getting started

Getting started with setting up the development environment is pretty straightforward:

```bash
# Start an instance of aw-server running in testing mode (on port 5666, with a separate database),
# This is what the web UI will connect to by default when run in development mode.
aw-qt --testing
# or, to run without watchers:
aw-server --testing

# Install dependencies
npm install
# or, to get exact versions of dependencies:
npm ci

# start aw-webui in dev mode
npm run serve
```

Alternatively, you can run `make dev` to install dependencies and serve the application locally.

You might have to configure CORS for it to work, see the CORS section below.

You may also want to generate fake data so you have something to test with, see: https://github.com/ActivityWatch/aw-fakedata/

## Building

To build the production bundle, simply run the following:

```bash
# Install dependencies
npm ci

# Build for production
npm run build
```

## Using a pre-release with your main install

**Note:** Running a development version of aw-webui with an old aw-server can lead to issues due to version incompatibilities.

### By copying the web-assets to your main install

You can run a development version of aw-webui with your main version of ActivityWatch by building it (or fetching the latest build from CI) and replacing the contents of the `static` directory of your aw-server (or aw-server-rust) installation. For simplicity, back up the original directory for easier switching back.

The assets are stored in the following directories (relative to your installation directory), depending on if you use aw-server-python (default) or aw-server-rust:

 - aw-server-python: `activitywatch/aw-server/aw_server/static/`
 - aw-server-rust: `activitywatch/aw-server-rust/static/`

You can copy the assets manually from your `make build` or `npm run build` output to the above locations.

Once you've put the files in the directories, you may have to do a hard refresh in your browser to invalidate any stale caches.

### Using `--webpath` with aw-server-rust

Instead of copying files, `aw-server-rust` supports loading the web UI from a custom path via the `--webpath` flag. This is especially useful on platforms where the server bundles static assets into the executable (e.g. Windows):

```bash
# Point aw-server-rust to your local build output
aw-server-rust --webpath /path/to/aw-webui/dist
```

This avoids having to copy files and makes it easy to switch between development and production builds.

### Using your main install's data

If you want to actively iterate on `aw-webui` with your local production data (with your production server running), you'll want to use a development build, automatically update it, and connect to your production data. To do this, in `aw-webui` source directory, in one terminal window run:

```bash
AW_SERVER_URL="'http://localhost:5600'" npx vue-cli-service build --watch --dest=../aw-server/static
```

If you want to add `debugger` statements in your code and otherwise break linting rules, you'll need to add a `--skip-plugins=no-debugger` to that command.
Then, in another terminal (with your venv activated) run:

```shell
python3 -m http.server --bind 127.0.0.1 27180 --directory ../aw-server/static
```

### Shipping preset categories in a build

Distributions that need their own categorization scheme (a research build, a
company-wide deployment, ...) can ship one or more *preset category sets* with
the bundle, instead of patching the built-in defaults:

```bash
AW_PRESET_CATEGORY_SETS="$(cat mypreset.json)" npm run build
```

where `mypreset.json` holds a list of category sets (the same shape the
categorization settings page imports/exports):

```json
[
  {
    "id": "mypreset",
    "categories": [
      {
        "name": ["Work"],
        "rule": { "type": "regex", "regex": "^Work$" },
        "data": { "color": "#0F0" }
      }
    ]
  }
]
```

When a build ships presets, the **first** preset in the list is active by
default on installs with no stored categorization. Remaining presets are
available in Settings → Categorization for the user to enable. Users who
already configured categories keep theirs — presets only show up as additional
sets. A set the user has edited and saved always wins over the preset definition
with the same id.

Embedders that can set a global before the app boots (Tauri, Android WebView,
custom launchers) may instead assign the same payload to
`window.__AW_PRESET_CATEGORY_SETS__`, which avoids rebuilding the bundle.

**Regex compatibility note**: preset regexes are validated against JavaScript
syntax, but they are also passed to the Python-backed categorization engine for
server-side queries. Use patterns compatible with both engines: basic groups,
quantifiers, character classes, and anchors are safe. Avoid JS-only
constructs such as named-capture-group syntax (`(?<name>...)`) — use the
Python form (`(?P<name>...)`) or omit named groups entirely.

Malformed presets are logged and ignored rather than breaking the UI.
See `src/util/presetCategories.ts`.

## Tests

Tests can be run with:

```bash
npm test
```

The Sunburst Clock uses local wall-clock coordinates, even when the reporting
day starts after midnight. On DST changes, missing local hours remain empty
and repeated local hours overlap on the same dial sector. Arcs split at offset
transitions; event data and elapsed hover durations are unchanged. The query
window still runs from the selected start to the same time on the next calendar
day (not a fixed 24 elapsed hours).

Run its deterministic DST regressions in a separate timezone-configured process
(the CI test matrix also runs this command):

```bash
TZ=Europe/Stockholm npm test -- --selectProjects jsdom --runInBand --coverage=false --runTestsByPath test/unit/SunburstClockGeometry.test.ts test/unit/SunburstClockMounted.test.ts test/unit/SunburstClock.test.ts
```

There are also E2E tests. You need to have an aw-server and the web UI running in development mode (with `npm run serve`, as instructed above). After you have that setup, you can run the tests with:

```bash
make test-e2e
```

## Development

### CORS

For development, you'll also have to add/change CORS configuration in the `aw-server` configs by adding `cors_origins = http://localhost:27180` to your
configuration file `/activitywatch/aw-server/aw-server.toml` under respective sections (`server-testing` section when running server in testing mode).

### Code structure

One of the first things that happen in the application is the execution of `src/main.js`. This loads things such as bootstrap-vue and a bunch of other stuff that's globally used (filters, resources).

The main.js file then loads the `src/App.vue` file, which is the root component of the application.
