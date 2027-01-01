// Self-contained renderer shared by the Web UI and downloaded reports.
// The input only contains aggregates. Text must stay text even for an app
// or category whose name contains XML markup.
function featuredTitle(data) {
  const earned = (data.awards || []).filter(a => a.state === 'earned');
  return earned.find(a => a.id === data.preferredAward) || earned[0];
}

function makePages(data, assets = {}) {
  const { year, days, dates, hours, apps, categories, previous } = data;
  const week = data.kind === 'week';
  const periodic = week || data.kind === 'month';
  const unit = week ? '周' : periodic ? '月' : '年';
  const vs = '上' + unit + (data.complete && periodic ? '' : '同期');
  const caption = periodic
    ? dates[0].replaceAll('-', '.') + ' — ' + dates[dates.length - 1].slice(5).replace('-', '.')
    : String(year);
  const sum = a => a.reduce((s, v) => s + v, 0);
  const active = days.filter(v => v > 0).length;
  const total = sum(days);
  const number = v => Math.round(v).toLocaleString('en-US');
  const hrs = v => (v / 3600).toFixed(1);
  const fmt = sec => {
    if (sec === 0) return '0 分';
    if (sec < 60) return Math.max(1, Math.round(sec)) + ' 秒';
    const minutes = Math.round(sec / 60);
    return (minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' : '') + (minutes % 60) + ' 分';
  };
  const md = d => Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(-2)) + ' 日';
  const peak = a => a.indexOf(Math.max(...a));
  const low = a => a.indexOf(Math.min(...a.filter(x => x > 0)));
  const peakHour = peak(hours);
  const pad = h => String(h).padStart(2, '0');
  const clock = h => pad(h) + ':00';
  const part =
    peakHour < 5
      ? '凌晨'
      : peakHour < 9
      ? '清晨'
      : peakHour < 12
      ? '上午'
      : peakHour < 14
      ? '中午'
      : peakHour < 18
      ? '下午'
      : '晚上';
  const hourWord = '〇一二三四五六七八九十'.split('').concat(['十一', '十二'])[peakHour % 12 || 12];
  const timeName = sum(hours) > 0 ? part + hourWord + '点' : '这' + unit;
  const badge = featuredTitle(data);
  const months = Array(12).fill(0);
  days.forEach((s, i) => (months[Number(dates[i].slice(5, 7)) - 1] += s));
  const finished = months.slice();
  if (!data.complete) finished[Number(dates[dates.length - 1].slice(5, 7)) - 1] = 0;
  const topMonth = peak(finished),
    minMonth = low(finished);
  const best = peak(days),
    least = low(days);
  let streak = 0,
    longest = 0,
    last = 0;
  days.forEach((s, i) => {
    streak = s > 0 ? streak + 1 : 0;
    if (streak > longest) {
      longest = streak;
      last = i;
    }
  });
  const runs = days.slice(2).map((s, i) => days[i] + days[i + 1] + s);
  const run = peak(runs);
  const dark = '#15223c',
    cream = '#fff8df',
    gold = '#ffda72',
    red = '#a33126',
    sea = '#67ded0';
  let ink, body;
  const pages = [];
  const escape = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const label = (x, y, t, size = 18, color = ink, weight = 550, max = 382, align = 'start') => {
    // Estimate mixed Latin / CJK widths before fitting long user labels.
    const width =
      Array.from(String(t)).reduce(
        (n, c) => n + (/[^\x00-\x7f]/.test(c) ? 1 : /[ .iIl:]/.test(c) ? 0.32 : 0.65),
        0
      ) * size;
    const scale = width > max ? ' textLength="' + max + '" lengthAdjust="spacingAndGlyphs"' : '';
    body +=
      '<text x="' +
      x +
      '" y="' +
      y +
      '" text-anchor="' +
      align +
      '" font-size="' +
      size +
      '" font-weight="' +
      weight +
      '" fill="' +
      color +
      '"' +
      scale +
      '>' +
      escape(t) +
      '</text>';
  };
  const short = (s, max = 18) =>
    Array.from(s).length > max
      ? Array.from(s)
          .slice(0, max - 1)
          .join('') + '…'
      : s;
  const lines = (y, ls, c = ink, size = 18) =>
    ls.forEach((t, i) => label(34, y + 31 * i, t, size, c));
  const rect = (x, y, w, h, c, r = 0) => {
    body +=
      '<rect x="' +
      x +
      '" y="' +
      y +
      '" width="' +
      w +
      '" height="' +
      h +
      '" rx="' +
      r +
      '" fill="' +
      c +
      '"/>';
  };
  function page(scene, heading, tag, fg, more, draw) {
    ink = fg;
    body = '';
    if (tag) {
      label(34, 82, heading, 15, ink, 750, 220);
      label(415, 82, pad(pages.length) + '   /   ' + tag, 13, ink, 750, 146, 'end');
    }
    draw();
    const bg = assets[scene] || scene + '.svg';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 450 800" width="450" height="800" font-family="Arial, PingFang SC, Microsoft YaHei, sans-serif"><image xlink:href="' +
      bg +
      '" width="450" height="800"/><g class="rise">' +
      body +
      '</g></svg>';
    pages.push({ scene, heading, more, ink, svg });
  }
  page('porch', timeName + '，窗边见', '', cream, '', () => {
    label(
      35,
      86,
      year + '   /   ' + (week ? 'WEEK' : periodic ? 'MONTH' : 'YEAR') + ' IN REVIEW',
      15,
      cream,
      800
    );
    label(28, 177, timeName, Math.min(68, 268 / timeName.length), cream, 950, 278);
    label(28, 258, '窗边见', 78, cream, 950);
    body +=
      '<circle cx="277" cy="240" r="10" fill="' +
      gold +
      '"/><path d="M37 277 Q150 264 248 278 Q144 272 39 282Z" fill="' +
      gold +
      '"/>';
    label(
      36,
      317,
      periodic ? '我的电脑时光 · ' + unit + '报' : '我的 ' + year + ' 电脑时光',
      20,
      cream,
      750
    );
    label(
      225,
      705,
      periodic
        ? 'ACTIVITYWATCH    /    ' + caption
        : 'ACTIVITYWATCH    /    01.01 — ' + dates[dates.length - 1].slice(5).replace('-', '.'),
      13,
      '#c5d9ed',
      700,
      365,
      'middle'
    );
  });
  page('clock', '时间加起来', 'TIME', dark, '统计说明', () => {
    const roundH = Math.round(total / (3600 * days.length));
    const diff = Math.round(roundH * 3600 * days.length - total);
    if (!periodic && roundH > 0 && diff > 0 && diff < 3600) {
      label(30, 148, '再多 ' + (diff < 60 ? diff + ' 秒' : fmt(diff)), 46, red, 900);
      label(30, 209, '就刚好是每天 ' + roundH + ' 小时。', 34, dark, 850);
    } else {
      label(
        30,
        155,
        periodic || total < 3600 ? fmt(total) : number(total / 3600) + ' 小时',
        55,
        red,
        900
      );
      label(30, 208, '平均每天 ' + fmt(total / days.length), 29, dark, 800);
    }
    const full = Math.round(total);
    lines(257, [
      '把这 ' + days.length + ' 天的电脑活跃时间加起来，',
      '是 ' +
        number(Math.floor(full / 3600)) +
        ' 小时 ' +
        Math.floor((full % 3600) / 60) +
        ' 分 ' +
        (full % 60) +
        ' 秒。',
    ]);
    for (let h = 1; h <= 12; h++) {
      const angle = (h * Math.PI) / 6 - Math.PI / 18;
      label(222 + 86 * Math.sin(angle), 533 - 86 * Math.cos(angle), h, 21, dark, 800, 45, 'middle');
    }
  });
  page(
    'planes',
    periodic ? '和上' + unit + '的你相遇' : '和去年的你相遇',
    periodic ? 'COMPARE' : 'YEAR ON YEAR',
    cream,
    '统计说明',
    () => {
      if (previous) {
        const delta = total - previous.sec,
          dayDiff = active - previous.days;
        label(31, 148, '比' + vs, 37, cream, 900);
        label(
          30,
          212,
          (delta >= 0 ? '+' : '') + ((delta / previous.sec) * 100).toFixed(1) + '%',
          62,
          gold,
          900
        );
        lines(257, [
          '活跃时间' + (delta >= 0 ? '多了' : '少了') + fmt(Math.abs(delta)) + '。',
          '活跃天数' +
            (dayDiff === 0
              ? '持平。'
              : (dayDiff > 0 ? '多了' : '少了') + Math.abs(dayDiff) + ' 天。'),
        ]);
      } else {
        label(30, 152, '先记住这' + unit + '的你。', 38, cream, 850);
        lines(208, [data.note, '有记录的日子里，平均每天', '活跃 ' + fmt(total / active) + '。']);
      }
      rect(29, 466, 392, 233, dark, 22);
      const cols = [
        ['', periodic ? '本' + unit : year, periodic ? vs : previous ? year - 1 : vs],
        ['活跃时长', hrs(total) + ' h', previous ? hrs(previous.sec) + ' h' : '—'],
        ['活跃天数', active + ' 天', previous ? previous.days + ' 天' : '—'],
        [
          '活跃日均',
          hrs(total / active) + ' h',
          previous ? hrs(previous.sec / previous.days) + ' h' : '—',
        ],
      ];
      cols.forEach((row, i) =>
        row.forEach((v, j) =>
          label(
            [51, 246, 393][j],
            508 + 54 * i,
            v,
            17,
            j === 1 ? gold : cream,
            700,
            120,
            j === 0 ? 'start' : 'end'
          )
        )
      );
    }
  );
  if (periodic) {
    page('stars', '每天的光', 'DAYS', cream, '逐日查看', () => {
      label(30, 161, active + ' 个活跃日', 41, gold, 850, 257);
      lines(216, [
        '最长连续活跃 ' + longest + ' 天。',
        md(dates[last - longest + 1]) + ' — ' + md(dates[last]),
        (week ? '这一周' : '这个月') + '，最亮的一天是 ' + md(dates[best]) + '。',
      ]);
      const colWidth = 382 / 7;
      const offset = week ? 0 : (new Date(dates[0] + 'T00:00:00Z').getUTCDay() + 6) % 7;
      if (week) {
        days.forEach((v, i) => {
          const x = 61 + i * colWidth;
          const h = (v / days[best]) * 156;
          if (v) rect(x - 12, 510 - h, 24, h, i === best ? gold : '#9ae0db', 6);
          label(
            x,
            536,
            '周' + '日一二三四五六'[new Date(dates[i] + 'T00:00:00Z').getUTCDay()],
            15,
            cream,
            600,
            46,
            'middle'
          );
          label(x, 500 - h, v ? hrs(v) : '—', 14, cream, 700, 46, 'middle');
        });
        label(34, 579, '每天活跃小时数 · 金色为本周最高值', 15, cream);
      } else {
        [...'一二三四五六日'].forEach((wd, i) =>
          label(60 + i * 54, 321, wd, 14, cream, 600, 38, 'middle')
        );
        days.forEach((v, i) => {
          const x = 60 + ((i + offset) % 7) * 54,
            y = 349 + Math.floor((i + offset) / 7) * 37;
          rect(x - 21, y - 15, 42, 31, i === best ? gold : v ? '#c6eef2' : '#40437f', 9);
          if (v && i !== best)
            body +=
              '<rect x="' +
              (x - 21) +
              '" y="' +
              (y - 15) +
              '" width="42" height="31" rx="9" fill="#4994d2" opacity="' +
              v / days[best] +
              '"/>';
          label(x, y + 6, Number(dates[i].slice(-2)), 16, v ? dark : cream, 700, 36, 'middle');
        });
        label(34, 579, '颜色越深，活跃越久 · 金色为最高值 · 紫色无记录', 15, cream);
      }
    });
  } else
    page('stars', '日历上的光', 'DAYS', cream, '查看日历', () => {
      label(29, 176, active + ' 天', 78, gold, 900, 264);
      lines(222, [
        days.length + ' 天里，你点亮了 ' + active + ' 天。',
        '最长的一串光，足足 ' + longest + ' 天。',
        md(dates[last - longest + 1]) + ' — ' + md(dates[last]),
      ]);
      days.forEach((v, i) => {
        const x = 43 + (i % 25) * 15.15,
          y = 336 + Math.floor(i / 25) * 15.15;
        if (i > last - longest && i <= last) label(x, y + 5, '✦', 15, gold, 700, 15, 'middle');
        else
          body +=
            '<circle cx="' +
            x +
            '" cy="' +
            y +
            '" r="3.3" stroke="' +
            (v ? cream : '#a9a9d3') +
            '" fill="' +
            (v ? cream : 'none') +
            '"/>';
      });
      label(38, 584, '✦  最长连续记录       ●  有记录       ○  无记录', 15, cream, 600);
    });
  if (sum(hours) > 0)
    page('harbour', '一天里的潮汐', 'RHYTHM', dark, '查看 24 小时', () => {
      label(31, 145, '原来是' + timeName + '。', 37, ink, 900);
      label(30, 208, clock(peakHour) + ' — ' + clock(peakHour + 1), 46, red, 900);
      lines(
        252,
        [
          '这个时段，你平均每个活跃日',
          '会在电脑前度过 ' + (hours[peakHour] / 60 / active).toFixed(1) + ' 分钟。',
          '有记录的时段中，' + clock(low(hours)) + ' 这小时最安静。',
        ],
        ink,
        17
      );
      hours.forEach((s, i) => {
        const h = (146 * s) / hours[peakHour],
          x = 37 + i * 15.85;
        if (!s) return;
        rect(x, 536 - h, 12.8, h, i === peakHour ? '#ff4c29' : dark, 1);
        for (let k = 5; k < h - 5; k += 11) rect(x + (k % 2 ? 3 : 7), 532 - k, 3, 4, gold);
      });
      rect(0, 535, 450, 7, dark);
      [0, 6, 12, 18, 23].forEach(i =>
        label(43 + i * 15.85, 563, i + ' 时', 14, dark, 750, 42, 'middle')
      );
    });
  if (apps.length)
    page(
      'cat',
      periodic ? '本' + unit + '应用榜' : '年度应用榜',
      'APPS',
      dark,
      periodic ? '应用环比' : '应用同比',
      () => {
        label(30, 141, '最熟悉的窗口', 36, ink, 850);
        label(30, 199, short(apps[0][0]), 52, red, 900, 360);
        label(34, 249, '陪了你 ' + fmt(apps[0][1]) + '。', 19, ink, 750, 264);
        apps.forEach(([name, s], i) => {
          const y = 346 + i * 53;
          label(50, y, pad(i + 1), 15, red, 700);
          label(86, y, short(name), 19, ink, 700, 189);
          label(397, y, hrs(s) + ' 小时', 16, ink, 700, 113, 'end');
          rect(86, y + 10, 311, 6, '#e9d6b2', 3);
          rect(86, y + 10, (311 * s) / apps[0][1], 6, i ? '#17968c' : '#ff6647', 3);
        });
        const before = data.appBefore[0];
        lines(
          663,
          before
            ? [
                '和' + vs + '相比，你在它的窗口里',
                (apps[0][1] >= before ? '多' : '少') +
                  '停留了 ' +
                  fmt(Math.abs(apps[0][1] - before)) +
                  '。',
              ]
            : ['这扇窗占了你电脑活跃时长的', ((100 * apps[0][1]) / total).toFixed(1) + '%。'],
          cream
        );
      }
    );
  page(
    'night',
    active > 1 ? '一长一短的两天' : '点亮的第一天',
    'RECORDS',
    cream,
    periodic ? '逐日查看' : '查看日历',
    () => {
      label(31, 145, md(dates[best]) + '，最长的一天', 30, cream, 800);
      label(31, 221, fmt(days[best]), 51, gold, 900);
      if (data.peakApps.length)
        lines(270, [
          '那天最常用的是 ' + short(data.peakApps[0].name) + '。',
          '在这个窗口里，你度过了 ' + fmt(data.peakApps[0].sec) + '。',
        ]);
      else
        lines(270, [
          '这一天的活跃时间相当于',
          '活跃日均时长的 ' + ((days[best] * active) / total).toFixed(1) + ' 倍。',
        ]);
      label(60, 434, dates[best].slice(5).replace('-', '.'), 20, cream, 800);
      if (runs.length) {
        for (let i = 0; i < 3; i++) {
          label(
            91 + i * 134,
            583,
            dates[run + i].slice(5).replace('-', '/'),
            15,
            cream,
            600,
            119,
            'middle'
          );
          label(91 + i * 134, 614, fmt(days[run + i]), 16, gold, 750, 119, 'middle');
        }
        label(
          225,
          666,
          '最密集的连续三天，合计 ' + fmt(runs[run]) + '。',
          17,
          cream,
          550,
          389,
          'middle'
        );
      }
      label(
        225,
        702,
        active > 1
          ? '最短的活跃日是 ' + md(dates[least]) + '，只有 ' + fmt(days[least]) + '。'
          : '目前只有一天留下了记录。',
        17,
        cream,
        550,
        389,
        'middle'
      );
    }
  );
  if (categories.length)
    page('desk', '书桌上的时间', 'DESK', '#422439', '统计说明', () => {
      if (data.books) {
        label(32, 147, '阅读，写作，', 40, ink, 850);
        label(32, 200, '还有做幻灯片。', 40, ink, 850);
        lines(254, [
          'Zotero 的高峰在 ' + data.categoryPeaks[0] + ' 月。',
          'Overleaf 在 ' + data.categoryPeaks[1] + ' 月用得最久，',
          'PowerPoint 则是 ' + data.categoryPeaks[2] + ' 月。',
        ]);
      } else {
        label(32, 147, '如果把时间', 40, ink, 850);
        label(32, 200, '装订成书。', 40, ink, 850);
        const top = short(categories[0][0].split(' > ').pop());
        lines(256, [
          '最厚的一本，名字叫「' + top + '」。',
          data.categoryPeaks[0]
            ? '它在 ' + data.categoryPeaks[0] + ' 月留下了最多的记录。'
            : '这里是你的常用分类。',
        ]);
      }
      categories.forEach(([k, v], i) => {
        const x = [55, 32, 47][i],
          c = i === 1 ? '#422439' : cream;
        label(x + 29, 528 + i * 55, short(k.split(' > ').slice(-2).join(' / ')), 18, c, 700, 168);
        label([357, 355, 382][i], 528 + i * 55, hrs(v) + ' 小时', 17, c, 700, 97, 'end');
      });
      label(
        225,
        709,
        '这 ' +
          categories.length +
          ' 类窗口合计约 ' +
          number(sum(categories.map(c => c[1])) / 3600) +
          ' 小时。',
        17,
        cream,
        600,
        390,
        'middle'
      );
    });
  if (!periodic)
    page('city', '每个月的起伏', 'MONTHS', dark, '逐月查看', () => {
      label(
        30,
        145,
        minMonth < 0 ? '今年刚刚开始。' : topMonth + 1 + ' 月，走在最前面。',
        34,
        dark,
        850
      );
      if (minMonth >= 0) {
        label(30, 217, fmt(finished[topMonth]), 41, red, 850);
        lines(261, [
          minMonth === topMonth
            ? '只有一个完整月份有记录。'
            : '最安静的是 ' + (minMonth + 1) + ' 月，累计 ' + fmt(finished[minMonth]) + '。',
          '每栋楼，代表一个月的活跃时间。',
        ]);
      } else lines(205, ['等第一个有记录的月份结束，', '再来看看谁走在最前面。']);
      months.forEach((s, i) => {
        const x = 34 + i * 32.2,
          h = (199 * s) / Math.max(...months);
        if (!s) return;
        rect(x, 617 - h, 26, h, i === topMonth && minMonth >= 0 ? red : dark, 1);
        for (let r = 6; r < h - 7; r += 11) rect(x + (r % 2 ? 6 : 15), 615 - h + r, 5, 6, gold, 1);
      });
      rect(0, 615, 450, 185, dark);
      months.forEach((v, i) =>
        label(47 + i * 32.2, 643, i + 1, 16, v ? cream : '#7c89a1', 650, 27, 'middle')
      );
      const ranked = finished.filter(Boolean).sort((a, b) => b - a);
      lines(
        684,
        ranked.length > 1
          ? [
              '排名前两位的月份，相差 ' +
                (ranked[0] === ranked[1] ? '0 秒' : fmt(ranked[0] - ranked[1])) +
                '。',
              '月度排名只取已有记录的完整月份。',
            ]
          : ['月度排名只取已有记录的完整月份。'],
        cream,
        16
      );
    });
  if (data.tools?.length === 2) {
    page('planes', 'AI 工具的上下半场', 'AI', cream, '统计说明', () => {
      const [a, b] = data.tools;
      const first = a.first >= b.first ? a : b,
        second = a.second >= b.second ? a : b;
      const changed = first !== second;
      label(30, 149, changed ? '常用的 AI 搭档，' : '这两位 AI 搭档，', 36, cream, 900);
      label(30, 198, changed ? '换了个名字。' : '陪你走过这一年。', 36, cream, 900);
      lines(246, [
        '这两款工具里，上半年用得更多的是',
        first.name + '，累计 ' + fmt(first.first) + '。',
        '到了下半年，' + second.name + ' 陪你 ' + fmt(second.second) + '。',
      ]);
      rect(29, 481, 392, 216, dark, 20);
      const max = Math.max(a.first, b.first, a.second, b.second);
      label(185, 521, '1 — 6 月', 16, cream, 700);
      label(310, 521, '7 — 12 月', 16, cream, 700);
      [first, first === a ? b : a].forEach(({ name, first: x, second: y }, i) => {
        const baseline = 566 + 67 * i,
          c = i ? gold : sea;
        label(54, baseline, name, 18, cream, 700, 112);
        [x, y].forEach((s, j) => {
          label(185 + j * 125, baseline, hrs(s) + ' h', 17, c, 700, 100);
          rect(185 + j * 125, baseline + 12, 88, 7, '#444e65', 3);
          if (s > 0) rect(185 + j * 125, baseline + 12, (88 * s) / max, 7, c, 3);
        });
      });
    });
  }
  if (data.terminal?.length) {
    const t = data.terminal;
    const m = peak(t),
      fraction = t[m] / sum(t);
    if (fraction > 0.4 && sum(t) >= 3600)
      page('terminal', '终端里的彩蛋', 'TERMINAL', cream, '统计说明', () => {
        label(31, 145, m + 1 + ' 月，终端忙了起来。', 34, cream, 900);
        lines(205, [
          '这一年，终端窗口陪了你 ' + fmt(sum(t)) + '。',
          '其中 ' + (100 * fraction).toFixed(1) + '% 都在这个月。',
        ]);
        label(202, 366, 'TERMINAL', 13, cream, 700, 230, 'middle');
        label(59, 409, '> ' + year + ' / ' + pad(m + 1), 18, sea, 700);
        label(57, 471, hrs(t[m]) + ' h', 53, gold, 850, 255);
        label(90, 525, '> ' + (fraction * 100).toFixed(1) + ' %', 17, sea, 700);
        lines(665, ['只看这一个月，', '你在终端里度过了 ' + fmt(t[m]) + '。'], cream, 17);
      });
  }

  if (!periodic && previous)
    page('terminal', '同比变化最大的月份', 'CHANGES', cream, '逐月查看', () => {
      const shifts = months.map((s, m) => s - previous.months[m]);
      const m = peak(shifts.map(Math.abs)),
        delta = shifts[m];
      label(30, 150, m + 1 + ' 月，变化最大。', 36, cream, 850);
      lines(206, [
        '上年同期，累计活跃 ' + fmt(previous.months[m]) + '。',
        '这一次是 ' + fmt(months[m]) + '。',
      ]);
      label(202, 366, 'ACTIVITYWATCH', 12, cream, 700, 230, 'middle');
      label(59, 409, '> ' + (year - 1) + ' → ' + year + '  /  ' + (m + 1) + ' 月', 18, sea, 700);
      label(57, 471, (delta > 0 ? '+' : '') + hrs(delta) + ' h', 49, gold, 850, 255);
      label(
        90,
        525,
        '> 同比 ' +
          (delta >= 0 ? '+' : '') +
          ((100 * delta) / previous.months[m]).toFixed(1) +
          ' %',
        17,
        sea,
        700
      );
      lines(
        666,
        [
          '在有对照记录的月份里，',
          '有 ' + shifts.filter(v => v > 0).length + ' 个月的活跃时长超过上年同期。',
        ],
        cream,
        17
      );
    });
  page(
    'sunset',
    periodic ? '我的' + unit + '报称号' : '我的年度称号',
    '',
    cream,
    '再看一次',
    () => {
      label(
        34,
        85,
        periodic ? unit + '报 · ' + caption : '我的 ' + year + ' 年度称号',
        periodic ? 15 : 17,
        cream,
        750,
        245
      );
      if (badge) {
        const count = data.awards.filter(a => a.state === 'earned').length;
        rect(293, 63, 121, 29, '#241e46', 14);
        label(
          353,
          83,
          badge.tier + '  ·  ' + count + ' / ' + data.awards.length,
          14,
          gold,
          750,
          108,
          'middle'
        );
        label(29, 165, badge.name, 53, cream, 950, 376);
        body += '<path d="M34 180 Q126 168 265 180 Q120 176 34 185Z" fill="' + gold + '"/>';
        label(34, 222, badge.evidence, 18, cream, 700, 371);
        label(34, 255, badge.line, 18, cream, 500, 374);
        body +=
          '<g transform="translate(219 316) scale(1.53)">' +
          medalArt(badge.id, badge.tier) +
          '</g>';
      } else {
        label(30, 165, '窗边时光', 51, cream, 900);
        lines(224, ['愿下次，也有空看看窗外。']);
      }
      [
        [34, active + ' 天', '活跃天数', 94],
        [142, (periodic ? hrs(total) : number(total / 3600)) + ' h', '累计活跃约', 119],
        [
          281,
          apps.length ? short(apps[0][0], 11) : clock(peakHour),
          apps.length ? (periodic ? '本' + unit + '应用' : '年度应用') : '活跃时段',
          137,
        ],
      ].forEach(([x, v, k, w]) => {
        label(x, 702, v, 25, cream, 850, w);
        label(x, 725, k, 14, '#c1d1eb', 500, w);
      });
    }
  );
  return pages;
}
