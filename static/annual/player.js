'use strict';
const embedded = document.getElementById('report-data');
if (embedded) {
  launch(JSON.parse(embedded.textContent));
} else {
  window.addEventListener('message', function receive(event) {
    if (
      event.source !== window.parent ||
      event.origin !== location.origin ||
      event.data?.type !== 'aw-annual-story'
    )
      return;
    window.removeEventListener('message', receive);
    launch({ data: event.data.payload });
  });
}

function launch({ data, assets = {} }) {
  const $ = id => document.getElementById(id);
  const scenes = makePages(data, assets);
  const periodic = data.kind === 'week' || data.kind === 'month';
  const unit = data.kind === 'week' ? '周' : periodic ? '月' : '年';
  const filename = periodic ? data.kind + '-' + data.dates[0] : String(data.year);
  document.title = filename + ' · ' + scenes[0].heading;
  document.querySelector('main').setAttribute('aria-label', unit + '报');
  const pages = scenes.map(scene => {
    const page = document.createElement('section');
    page.className = 'page';
    page.innerHTML = scene.svg;
    page.setAttribute('aria-label', scene.heading);
    $('scenes').appendChild(page);
    return page;
  });
  const end = pages.length - 1;
  data.titles = scenes.map(s => s.heading);
  data.ink = scenes.map(s => s.ink);
  const controls = scenes.map(s => s.more);
  const book = $('book'),
    pop = $('dialog'),
    pane = $('pane'),
    audio = $('sound');
  const pad = x => String(x).padStart(2, '0'),
    total = arr => arr.reduce((s, v) => s + v, 0);
  const stamp = v => {
    let t = Math.round(v / 60);
    return t > 0
      ? (t >= 60 ? Math.floor(t / 60) + ' 小时 ' : '') + (t % 60) + ' 分'
      : v
      ? '不到 1 分钟'
      : '无活跃记录';
  };
  let index = 0,
    auto = false,
    timeId,
    chosenMusic = false,
    soundOn = false,
    toastId,
    month = 0,
    day = 0,
    hour = data.hours.indexOf(Math.max(...data.hours));
  $('pips').innerHTML = '<i></i>'.repeat(pages.length);
  function tip(s) {
    clearTimeout(toastId);
    $('toast').hidden = false;
    $('toast').textContent = s;
    toastId = setTimeout(() => ($('toast').hidden = true), 1500);
  }
  function show(i) {
    index = Math.max(0, Math.min(i, end));
    pages.forEach((p, j) => {
      p.classList.toggle('chosen', j === index);
      p.setAttribute('aria-hidden', j !== index ? 'true' : 'false');
      $('pips').children[j].classList.toggle('read', j <= index);
    });
    $('world').style.backgroundImage =
      'url(' + (assets[scenes[index].scene] || scenes[index].scene + '.svg') + ')';
    book.style.setProperty('--fg', data.ink[index]);
    $('sideprev').disabled = index === 0;
    $('sidenext').disabled = index === end;
    $('back').hidden = $('more').hidden = index === 0;
    $('more').textContent = controls[index];
    $('more').classList.toggle(
      'special',
      ['查看日历', '逐日查看', '查看 24 小时', '逐月查看', '应用同比', '应用环比'].includes(
        controls[index]
      )
    );
    $('next').hidden = index === end;
    $('save').hidden = index !== end;
    $('collection').hidden = index !== end || !data.awards?.length;
    $('nexttext').textContent =
      index === 0 ? '开启' + unit + '报' : index === end - 1 ? '揭晓称号' : '下一页';
    $('next').classList.toggle('start', index === 0);
    if (auto) plan();
  }
  function go(i) {
    if (auto) play(false);
    show(i);
  }
  function plan() {
    clearTimeout(timeId);
    if (!auto || pop.open || document.hidden) return;
    timeId = setTimeout(() => {
      if (index < end) show(index + 1);
      else {
        play(false);
        music(false);
      }
    }, 8000);
  }
  function play(on) {
    auto = on;
    clearTimeout(timeId);
    $('autotext').textContent = auto ? '暂停' : '自动播放';
    $('auto').setAttribute('aria-pressed', String(auto));
    $('playShape').setAttribute('d', auto ? 'M7 5h3v14H7ZM14 5h3v14h-3Z' : 'M7 4l13 8-13 8Z');
    if (auto) {
      if (index === end) show(0);
      if (!chosenMusic || soundOn) {
        try {
          audio.currentTime = Number.isFinite(audio.duration)
            ? (index * 8) % audio.duration
            : index * 8;
        } catch (e) {}
        music(true);
      }
      plan();
    }
  }
  function music(on) {
    soundOn = on;
    $('music').classList.toggle('off', !on);
    $('music').setAttribute('aria-pressed', String(on));
    $('music').title = on ? '关闭配乐' : '打开配乐';
    $('music').setAttribute('aria-label', $('music').title);
    if (on && !document.hidden)
      audio.play().catch(e => {
        if (e.name !== 'AbortError') {
          music(false);
          tip('当前浏览器无法播放配乐');
        }
      });
    else audio.pause();
  }
  $('auto').onclick = () => {
    if (auto) {
      play(false);
      music(false);
    } else play(true);
  };
  $('music').onclick = () => {
    chosenMusic = true;
    music(!soundOn);
    tip(soundOn ? '配乐已开启' : '配乐已关闭');
  };
  $('next').onclick = $('sidenext').onclick = () => go(index + 1);
  $('back').onclick = $('sideprev').onclick = () => go(index - 1);
  $('menu').onclick = () =>
    dialog(
      '章节目录',
      (data.awards?.length
        ? '<button class="catalog-link" data-catalog>我的称号图鉴</button>'
        : '') +
        data.titles
          .map(
            (t, i) =>
              '<button class="chap ' +
              (i === index ? 'sel' : '') +
              '" data-page="' +
              i +
              '"><span>' +
              pad(i + 1) +
              '</span>' +
              t +
              '</button>'
          )
          .join('') +
        '<button class="source" data-source>数据与统计说明</button>' +
        downloads()
    );
  $('collection').onclick = () => catalog();
  let filter = 'all';
  function pin(award) {
    // The drawing receives an internal key, never user content.
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 128 136');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = medalArt(award.id, award.tier);
    return svg;
  }

  function element(tag, text, cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  const status = a =>
    a.state === 'earned' ? '已解锁' : a.state === 'unknown' ? '记录不足' : '未解锁';
  function catalog() {
    const awards = data.awards;
    const earned = awards.filter(a => a.state === 'earned');
    const current = featuredTitle(data);
    dialog('称号图鉴 · ' + earned.length + ' / ' + awards.length, '');
    pane.append(
      element(
        'small',
        '点徽章查看解锁条件。星数代表预设难度，不代表人群排名。默认展示最高档中排在最前的已解锁称号。'
      )
    );
    const filters = element('div', '', 'filters');
    for (const [key, name] of [
      ['all', '全部'],
      ['earned', '已解锁'],
      ['other', '其余'],
    ]) {
      const button = element('button', name);
      button.dataset.filter = key;
      button.setAttribute('aria-pressed', String(key === filter));
      filters.append(button);
    }
    const list = element('div', '', 'shelf');
    pane.append(filters, list);
    for (const award of awards) {
      const unlocked = award.state === 'earned';
      if ((filter === 'earned' && !unlocked) || (filter === 'other' && unlocked)) continue;
      const selected = award === current;
      const button = element(
        'button',
        '',
        'pin' + (selected ? ' selected' : '') + (unlocked ? '' : ' dim')
      );
      button.dataset.titleId = award.id;
      button.append(
        pin(award),
        element('strong', award.name),
        element('small', award.tier + ' · ' + (selected ? '展示中' : status(award)))
      );
      list.append(button);
    }
  }
  function titleDetail(award) {
    dialog('称号详情', '');
    const hero = element('div', '', 'feature');
    hero.append(
      pin(award),
      element('h3', award.name),
      element('small', award.tier + ' · ' + status(award)),
      element('p', award.line)
    );
    const proof = element('div', '', 'proof');
    proof.append(
      element('small', '解锁条件'),
      element('p', award.condition),
      element('small', '本期记录'),
      element('b', award.evidence)
    );
    pane.append(hero, proof);
    if (award.state === 'earned') {
      const apply = element(
        'button',
        award === featuredTitle(data) ? '查看当前海报' : '用作' + unit + '报称号',
        'catalog-link'
      );
      apply.dataset.wear = award.id;
      pane.append(apply);
    } else if (award.state === 'unknown') {
      pane.append(element('small', '当前缺少判定所需的时段、分类或同期记录。'));
    }
    const back = element('button', '返回图鉴', 'return');
    back.dataset.catalog = award.id;
    pane.append(back);
    back.focus({ preventScroll: true });
  }
  function wear(award) {
    if (award?.state !== 'earned') return;
    data.preferredAward = award.id;
    const result = makePages(data, assets);
    scenes[end] = result[result.length - 1];
    pages[end].innerHTML = scenes[end].svg;
    pop.close();
    go(end);
    $('collection').focus({ preventScroll: true });
  }

  $('save').onclick = async () => {
    dialog('我的' + unit + '报海报', '正在绘制海报…');
    try {
      const image = await still(end);
      const url = image.toDataURL('image/png');
      const img = document.createElement('img');
      img.alt = unit + '报分享海报';
      img.src = url;
      pane.innerHTML =
        '<a download="ActivityWatch-' +
        filename +
        '.png" href="' +
        url +
        '">下载海报</a><small>手机上也可以长按图片保存</small>' +
        downloads();
      pane.prepend(img);
    } catch {
      pane.textContent = '海报绘制失败，请在浏览器里重试。';
    }
  };
  $('more').onclick = () => {
    if (index === end) {
      go(0);
      audio.currentTime = 0;
      return;
    }
    if (controls[index] === '逐日查看') {
      dialog('逐日记录 · ' + unit + '报', '');
      pane.append(element('small', '按周期中的第几天对齐，横线表示没有对应日期。'));
      const head = element('div', '', 'yearpair');
      head.append(element('b', '本' + unit), element('b', '上' + unit));
      pane.appendChild(head);
      for (let i = 0; i < Math.max(data.dates.length, data.priorDates.length); i++) {
        const line = element('div', '', 'yearpair');
        const item = (dates, values) =>
          dates[i] ? dates[i].slice(5) + ' · ' + stamp(values[i]) : '—';
        line.append(
          element('span', item(data.dates, data.days)),
          element('span', item(data.priorDates, data.priorDays))
        );
        pane.appendChild(line);
      }
      if (data.note) pane.appendChild(element('small', data.note));
      return;
    }
    if (['查看日历', '逐月查看'].includes(controls[index])) {
      const top = data.days.indexOf(Math.max(...data.days));
      const monthly = Array.from({ length: 12 }, (_, i) => total(monthData(i)));
      month =
        controls[index] === '查看日历'
          ? Number(data.dates[top].slice(5, 7)) - 1
          : monthly.indexOf(Math.max(...monthly));
      day = peak(month);
      calendar();
      return;
    }
    if (controls[index] === '查看 24 小时') {
      rhythm();
      return;
    }
    if (['应用同比', '应用环比'].includes(controls[index])) {
      dialog(
        periodic
          ? '常用应用 · 本' + unit + ' / 上' + unit
          : '常用应用 · ' + data.year + ' / ' + (data.year - 1),
        '<small>按本期时长排序，未匹配到上期使用记录时不计算增幅。</small>'
      );
      data.apps.forEach(([name, s], i) => {
        const before = data.appBefore[i],
          row = document.createElement('div');
        row.className = 'yearpair';
        const left = document.createElement('span'),
          right = document.createElement('span');
        left.textContent = name;
        right.textContent =
          stamp(s) +
          (before
            ? ' / ' +
              stamp(before) +
              ' (' +
              (s >= before ? '+' : '') +
              ((s / before - 1) * 100).toFixed(1) +
              '%)'
            : ' / —');
        row.append(left, right);
        pane.appendChild(row);
      });
      return;
    }
    source();
  };
  function dialog(t, h) {
    if (auto) play(false);
    $('headline').textContent = t;
    pane.innerHTML = h;
    if (!pop.open) pop.showModal();
    pop.scrollTop = 0;
  }
  $('close').onclick = () => pop.close();
  pop.onclick = e => {
    if (e.target === pop) {
      let r = pop.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        pop.close();
    }
  };
  function source() {
    const first = data.dates.find((_, i) => data.days[i] > 0);
    const last = data.dates.filter((_, i) => data.days[i] > 0).pop();
    const info = [
      '本期有记录的首末日期为 ' + first + ' 至 ' + last + '。',
      data.previous
        ? '上期有记录的首末日期为 ' + data.previous.first + ' 至 ' + data.previous.last + '。'
        : data.note,
      '每天按本地时间 ' +
        data.startOfDay +
        (periodic
          ? ' 换日。完整周期按自然周或自然月对比，未结束的周期与上期比较至相同进度。记录中断可能影响结果。'
          : ' 换日。未结束的年度按相同截止时间同比。只有两期每个月都有活动记录才计算同比，记录中断仍可能影响结果。'),
      '总时长来自 ActivityWatch 的电脑非离开时段，跨设备重叠去重。活跃日是记录到活跃时间的日期。无记录不代表没有使用电脑。极值仅比较有记录的日期、完整月份或小时段。',
      '时段按各小时累计时间统计。应用及分类取前台窗口和活跃时段的交集，按当前规则分类，合并常见跨平台应用别名。活跃时长不能说明产出或专注程度。',
      '报告在本机生成。离线文件含每日汇总、应用及分类名称，分享前请先检查。',
    ];
    if (!data.complete && data.cutoff) {
      const local = iso => new Date(iso).toLocaleString('zh-CN', { hour12: false });
      info.unshift(
        '本期截至 ' +
          local(data.cutoff) +
          (data.priorCutoff ? '，上期截至 ' + local(data.priorCutoff) : '') +
          '。'
      );
    }
    dialog('数据与统计说明', '');
    for (const text of info) {
      const p = document.createElement('p');
      p.textContent = text;
      pane.append(p);
    }
  }
  const active = data.days.filter(s => s > 0).length;
  const start = m => Math.round((Date.UTC(data.year, m, 1) - Date.UTC(data.year, 0, 1)) / 86400000);
  const monthData = m => data.days.slice(start(m), start(m + 1)),
    peak = m => {
      let a = monthData(m);
      return a.indexOf(Math.max(...a));
    };
  function calendar() {
    const a = monthData(month),
      first = (new Date(Date.UTC(data.year, month, 1)).getUTCDay() + 6) % 7;
    let html =
      '<div class="group">' +
      Array.from(
        { length: 12 },
        (_, i) =>
          '<button ' +
          (start(i) >= data.days.length ? 'disabled ' : '') +
          'class="' +
          (month === i ? 'sel' : '') +
          '" data-month="' +
          i +
          '">' +
          (i + 1) +
          ' 月</button>'
      ).join('') +
      '</div>';
    html += '<h3>' + stamp(total(a)) + ' · ' + a.filter(v => v > 0).length + ' 天活跃</h3>';
    html +=
      '<div class="group days">' +
      [...'一二三四五六日'].map(s => '<span>' + s + '</span>').join('') +
      '<span></span>'.repeat(first);
    html +=
      a
        .map(
          (s, i) =>
            '<button aria-label="' +
            (month + 1) +
            ' 月 ' +
            (i + 1) +
            ' 日 ' +
            stamp(s) +
            '" style="--amount:' +
            (s ? (0.13 + (0.48 * s) / Math.max(...data.days)).toFixed(2) : '0') +
            '" data-day="' +
            i +
            '" class="' +
            (i === day ? 'sel' : '') +
            '">' +
            (i + 1) +
            '</button>'
        )
        .join('') + '</div>';
    html +=
      '<div class="readout" aria-live="polite" id="dt">' +
      dateInfo() +
      '</div><small>点击日期看当天的活跃时间。颜色越亮，时间越长。</small>';
    const previous = data.previous?.months[month];
    if (previous)
      html +=
        '<p>上年同期 ' +
        stamp(previous) +
        ' · ' +
        (total(a) >= previous ? '+' : '') +
        ((total(a) / previous - 1) * 100).toFixed(1) +
        '%</p>';
    dialog(data.year + ' · 月历', html);
  }
  function dateInfo() {
    return '<b>' + (month + 1) + ' 月 ' + (day + 1) + ' 日</b>　' + stamp(monthData(month)[day]);
  }
  function rhythm() {
    let h =
      '<div class="group hours">' +
      data.hours
        .map(
          (s, i) =>
            '<button data-time="' +
            i +
            '" class="' +
            (hour === i ? 'sel' : '') +
            '">' +
            pad(i) +
            ' 时</button>'
        )
        .join('') +
      '</div>';
    h +=
      '<div id="hourinfo" aria-live="polite">' +
      hourInfo() +
      '</div><small>小时均值按 ' +
      active +
      ' 个活跃日计算，彩条表示每小时内的平均活跃占比。</small>';
    dialog('一天里的 24 小时', h);
  }
  function hourInfo() {
    let s = data.hours[hour];
    return (
      '<h3>' +
      pad(hour) +
      ':00 — ' +
      pad(hour + 1) +
      ':00</h3><div>本期累计　' +
      stamp(s) +
      '</div><div>日均活跃　' +
      (s > 0 && s < 3 * active ? '不足 0.1' : (s / (60 * active)).toFixed(1)) +
      ' 分钟</div><div class="track"><i style="width:' +
      s / (36 * active) +
      '%"></i></div>'
    );
  }
  pane.onclick = e => {
    const z = e.target.closest('button');
    if (!z) return;
    const d = z.dataset;
    if ('catalog' in d || 'filter' in d) {
      if (d.filter) filter = d.filter;
      if (d.catalog === '') filter = 'all';
      catalog();
      if (d.catalog) pane.querySelector('[data-title-id="' + d.catalog + '"]')?.focus();
      else pane.querySelector('[data-filter="' + filter + '"]')?.focus({ preventScroll: true });
      return;
    }
    if ('titleId' in d) {
      const award = data.awards.find(a => a.id === d.titleId);
      if (award) titleDetail(award);
      return;
    }
    if ('wear' in d) {
      wear(data.awards.find(a => a.id === d.wear));
      return;
    }
    if ('export' in d) {
      exportFile(z);
      return;
    }
    if ('film' in d) {
      recordVideo(z);
      return;
    }
    if ('page' in d) {
      pop.close();
      go(+d.page);
    } else if ('source' in d) source();
    else if ('month' in d) {
      month = +d.month;
      day = peak(month);
      calendar();
      pane.querySelector('[data-month="' + month + '"]').focus({ preventScroll: true });
    } else if ('day' in d) {
      day = +d.day;
      pane.querySelectorAll('[data-day]').forEach(b => b.classList.toggle('sel', b === z));
      $('dt').innerHTML = dateInfo();
    } else if ('time' in d) {
      hour = +d.time;
      pane.querySelectorAll('[data-time]').forEach(b => b.classList.toggle('sel', b === z));
      $('hourinfo').innerHTML = hourInfo();
    }
  };
  let from = null;
  book.addEventListener('pointerdown', e => {
    if (!pop.open && !e.target.closest('button,nav,a')) from = [e.clientX, e.clientY];
  });
  book.addEventListener('pointercancel', () => (from = null));
  book.addEventListener('pointerup', e => {
    if (!from) return;
    let dx = e.clientX - from[0],
      dy = e.clientY - from[1];
    from = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 28) {
      go(index + ((Math.abs(dx) > Math.abs(dy) ? dx : dy) < 0 ? 1 : -1));
      return;
    }
    let f = (e.clientX - book.getBoundingClientRect().left) / book.clientWidth;
    if (index === end && f > 0.29) {
      $('save').click();
      return;
    }
    go(index + (f < 0.29 && index > 0 ? -1 : 1));
  });
  document.addEventListener('keydown', e => {
    if (pop.open) return;
    if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)) {
      e.preventDefault();
      go(index + 1);
    }
    if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) {
      e.preventDefault();
      go(index - 1);
    }
    if (e.key === 'Home') go(0);
    if (e.key === 'End') go(end);
    if (e.key === ' ' && !e.target.closest('button,a')) {
      e.preventDefault();
      $('auto').click();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      audio.pause();
      clearTimeout(timeId);
    } else {
      if (soundOn) music(true);
      plan();
    }
  });
  show(0);
  // Keep downloads local. Only the packaged art, score and reader are fetched.
  const formats = [
    'video/mp4;codecs=avc1.42E028,mp4a.40.2',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const videoType =
    window.MediaRecorder &&
    window.AudioContext &&
    HTMLCanvasElement.prototype.captureStream &&
    formats.find(type => MediaRecorder.isTypeSupported(type));
  function downloads() {
    return (
      '<div class="downloads">' +
      (embedded ? '' : '<button data-export>下载离线' + unit + '报</button>') +
      (videoType ? '<button data-film>录制配乐短片</button>' : '') +
      '</div><small>离线版包含每日时长和常用应用，分享前请先检查。</small>'
    );
  }
  async function resource(file) {
    const res = await fetch(file);
    if (!res.ok) throw new Error('无法加载 ' + file);
    return res;
  }
  async function inline(file) {
    const blob = await (await resource(file)).blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  function download(blob, ext) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'ActivityWatch-' + filename + '.' + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function exportFile(btn) {
    btn.disabled = true;
    btn.textContent = '正在打包…';
    try {
      const images = {};
      await Promise.all(
        scenes.map(async s => {
          images[s.scene] = await inline(s.scene + '.svg');
        })
      );
      const html = await (await resource('player.html')).text();
      const medals = await (await resource('medals.js')).text();
      const script = await (await resource('story.js')).text();
      const player = await (await resource('player.js')).text();
      const soundtrack = await inline('music.mp3');
      const json = JSON.stringify({ data, assets: images }).replace(/</g, '\\u003c');
      const doc = html
        .replace('<script src="medals.js"></script>', () => '<script>' + medals + '</script>')
        .replace('src="music.mp3"', () => 'src="' + soundtrack + '"')
        .replace(
          '<script src="story.js"></script>',
          () =>
            '<script id="report-data" type="application/json">' +
            json +
            '</script><script>' +
            script +
            '</script>'
        )
        .replace(
          '<script src="player.js"></script>',
          () => '<script>' + player.replace(/<\/script/gi, '<\\/script') + '</script>'
        );
      download(new Blob([doc], { type: 'text/html;charset=utf-8' }), 'html');
      btn.textContent = '再次下载';
    } catch {
      btn.textContent = '打包失败，点此重试';
    } finally {
      btn.disabled = false;
    }
  }
  function image(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }
  async function artwork(i) {
    const scene = scenes[i];
    // Rasterize the caption and illustration separately. No external image
    // references remain in an SVG when it is drawn into the export canvas.
    const labels = scene.svg
      .replace(/<image [^>]*\/>/, '')
      .replace('width="450" height="800"', 'width="1350" height="2400"');
    return Promise.all([
      image(assets[scene.scene] || (await inline(scene.scene + '.svg'))),
      image('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(labels)),
    ]);
  }
  async function still(i) {
    const canvas = document.createElement('canvas');
    canvas.width = 1350;
    canvas.height = 2400;
    const ctx = canvas.getContext('2d');
    const [bg, fg] = await artwork(i);
    ctx.drawImage(bg, 0, 0, 1350, 2400);
    ctx.drawImage(fg, 0, 0, 1350, 2400);
    return canvas;
  }
  let recording = false;
  async function recordVideo(btn) {
    if (recording) return;
    recording = true;
    btn.disabled = true;
    let stream, ctx, track, recorder, raf;
    const aborted = () => !pop.open || document.hidden || !btn.isConnected;
    try {
      play(false);
      music(false);
      ctx = new AudioContext();
      await ctx.resume();
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 1280;
      const pen = canvas.getContext('2d');
      btn.textContent = '准备画面…';
      const frames = await Promise.all(scenes.map((s, i) => artwork(i)));
      const sound = await ctx.decodeAudioData(await (await fetch(audio.src)).arrayBuffer());
      if (aborted()) return;
      track = ctx.createBufferSource();
      track.buffer = sound;
      track.loop = true;
      const out = ctx.createMediaStreamDestination();
      track.connect(out);
      stream = canvas.captureStream(24);
      stream.addTrack(out.stream.getAudioTracks()[0]);
      recorder = new MediaRecorder(stream, { mimeType: videoType, videoBitsPerSecond: 3800000 });
      const chunks = [];
      const finished = new Promise((resolve, reject) => {
        recorder.ondataavailable = e => {
          if (e.data.size) chunks.push(e.data);
        };
        recorder.onstop = resolve;
        recorder.onerror = reject;
      });
      const length = 8 * frames.length;
      const startTime = ctx.currentTime;
      let cancelled = false;
      function draw() {
        const t = ctx.currentTime - startTime;
        if (aborted() || t >= length) {
          cancelled = aborted();
          if (recorder.state !== 'inactive') recorder.stop();
          return;
        }
        const [bg, fg] = frames[Math.floor(t / 8)];
        pen.globalAlpha = 1;
        pen.drawImage(bg, 0, 0, 720, 1280);
        pen.globalAlpha = Math.min(1, (t % 8) * 2.8);
        pen.drawImage(fg, 0, 18 * (1 - pen.globalAlpha), 720, 1280);
        btn.textContent = '保持页面可见，剩余 ' + Math.ceil(length - t) + ' 秒';
        raf = requestAnimationFrame(draw);
      }
      recorder.start(1000);
      track.start();
      draw();
      await finished;
      if (!cancelled && chunks.length) {
        download(new Blob(chunks, { type: videoType }), videoType.includes('mp4') ? 'mp4' : 'webm');
        btn.textContent = '再次录制';
      } else btn.textContent = '已中止，重新录制';
    } catch {
      btn.textContent = '录制失败，点此重试';
    } finally {
      cancelAnimationFrame(raf);
      if (recorder?.state === 'recording') recorder.stop();
      stream?.getTracks().forEach(t => t.stop());
      if (ctx) ctx.close().catch(() => {});
      recording = false;
      btn.disabled = false;
    }
  }
}
