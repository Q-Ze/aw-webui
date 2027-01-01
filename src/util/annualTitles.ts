import type { YearReport } from './annualReport';

type Tier = '传说' | '史诗' | '稀有' | '普通';
export interface AnnualTitle {
  id: string;
  name: string;
  tier: Tier;
  condition: string;
  evidence: string;
  line: string;
  state: 'earned' | 'locked' | 'unknown';
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const hours = (seconds: number) => (seconds / 3600).toFixed(1) + ' 小时';
const percent = (value: number) => (value * 100).toFixed(1) + '%';
const dayCount = (r: YearReport) => Object.values(r.byDate).filter(s => s > 0).length;
const editor =
  /^(code|vs code|visual studio code|visual studio|intellij idea(?: ultimate| community)?|idea|[gn]?vim|neovim|sublime text|xcode|pycharm|cursor|z ?code|android studio|webstorm|terminal|iterm2?|终端)(?:\.exe)?$/i;

// Order sets the recommendation within each tier. Tiers describe the rules,
// not observed population frequencies. Never infer work or attention from AFK.
export function annualTitles(report: YearReport, prior: YearReport | null): AnnualTitle[] {
  const titles: AnnualTitle[] = [];
  function add(
    id: string,
    name: string,
    tier: Tier,
    condition: string,
    evidence: string,
    line: string,
    earned: boolean,
    known = true
  ) {
    titles.push({
      id,
      name,
      tier,
      condition,
      evidence,
      line,
      state: !known ? 'unknown' : earned ? 'earned' : 'locked',
    });
  }

  const dates = Object.keys(report.byDate).sort();
  const values = dates.map(d => report.byDate[d]);
  const total = sum(values);
  const count = dayCount(report);
  const months = Array<number>(12).fill(0);
  const monthDays = Array<number>(12).fill(0);
  const weekday: number[] = [];
  const weekend: number[] = [];
  let longest = 0,
    streak = 0,
    sprint = 0;
  dates.forEach((date, i) => {
    const sec = values[i];
    const month = Number(date.slice(5, 7)) - 1;
    months[month] += sec;
    if (sec > 0) {
      monthDays[month]++;
      const d = new Date(date + 'T00:00:00Z').getUTCDay();
      (d === 0 || d === 6 ? weekend : weekday).push(sec);
    }
    streak =
      sec > 0 && (!i || Date.parse(date) - Date.parse(dates[i - 1]) === 86400000)
        ? streak + 1
        : Number(sec > 0);
    longest = Math.max(longest, streak);
    if (streak >= 3) sprint = Math.max(sprint, sec + values[i - 1] + values[i - 2]);
  });

  const hourly = report.hourly;
  const timed = sum(hourly);
  const peak = hourly.indexOf(Math.max(...hourly));
  const timeBand = peak < 5 ? 0 : peak < 12 ? 1 : peak < 18 ? 2 : 3;
  const nightShare = sum(hourly.slice(0, 5)) / (timed || 1);
  const morningShare = sum(hourly.slice(5, 9)) / (timed || 1);
  const eveningShare = sum(hourly.slice(18)) / (timed || 1);
  const [topName, topSeconds] = report.apps[0] || ['', 0];
  const hasTop = !!topName && topSeconds > 0;
  const isEditor = editor.test(topName);
  const peakText = timed > 0 ? '高峰 ' + String(peak).padStart(2, '0') + ':00' : '时段记录不足';
  const topText = hasTop ? '首位应用为' + (isEditor ? '开发工具' : '其他工具') : '缺少应用记录';

  // Category time can include browser use of an app. Count each tool once
  // by taking the larger of its app and category totals, never adding both.
  function tool(re: RegExp) {
    const seconds = (rows: [string, number][]) =>
      sum(
        rows
          .filter(([name]) =>
            re.test((name.split(' > ').pop() || '').trim().replace(/\.exe$/i, ''))
          )
          .map(([, s]) => s)
      );
    return Math.max(seconds(report.categories), seconds(report.apps));
  }
  const ssh = tool(/^SSH$/i);
  const library = tool(/^(Zotero|Mendeley|EndNote)$/i);
  const paper = tool(/^(Overleaf|TeXstudio|TeXShop|LyX)$/i);
  const slides = tool(/^((Microsoft )?PowerPoint|Keynote|演示文稿)$/i);
  const terminal = tool(/^(终端|terminal|iterm2?|Windows Terminal|WezTerm|Warp)$/i);
  const drawing = tool(
    /^(Figma|Sketch|Affinity Designer|Inkscape|(Adobe )?(Photoshop|Illustrator)( \d+)?|Procreate)$/i
  );
  const notes = tool(
    /^(Obsidian|Notion|Logseq|Typora|语雀|备忘录|Notes|OneNote|Microsoft OneNote)$/i
  );
  const ai = ['ChatGPT', 'Claude', 'Gemini', 'DeepSeek', 'Kimi', '豆包', '通义千问'].map(n =>
    tool(new RegExp('^' + n + '$', 'i'))
  );
  const aiCount = ai.filter(s => s >= 3600).length;
  const prevTotal = prior ? sum(Object.values(prior.byDate)) : 0;
  const comparable = !!prior && prior.year === report.year - 1 && prevTotal > 0;
  const growth = comparable ? total / prevTotal - 1 : 0;
  const previousDays = prior ? dayCount(prior) : 0;
  const fullMonths = report.complete && monthDays.every(n => n > 0);
  const hasWeekends = weekday.length >= 20 && weekend.length >= 8;
  const weekendRatio = hasWeekends
    ? sum(weekend) / weekend.length / (sum(weekday) / weekday.length)
    : 0;
  const weekendText = hasWeekends
    ? '周末活跃日均为平日的 ' + percent(weekendRatio)
    : '平日 ' + weekday.length + ' 天 · 周末 ' + weekend.length + ' 天';
  const topShare = total > 0 ? topSeconds / total : 0;
  const changed = !!prior?.apps[0] && hasTop && prior.apps[0][0] !== topName;
  const first = sum(months.slice(0, 6));
  const second = sum(months.slice(6));
  const peakRatio = fullMonths ? Math.max(...months) / Math.min(...months) : 0;

  if (report.kind) {
    const week = report.kind === 'week';
    const span = week ? '周' : '月';
    const runTarget = week ? 7 : 21;
    const studyTarget = week ? 3600 : 14400;
    const aiTarget = week ? 2 : 8;
    add(
      'bridge',
      week ? '七日筑桥人' : '长跑筑桥人',
      '传说',
      '本' + span + '连续活跃至少 ' + runTarget + ' 天。',
      '最长连续活跃 ' + longest + ' 天',
      '一天一块木板，走到了河对岸。',
      longest >= runTarget
    );
    add(
      'thesis',
      '学术三栖客',
      '史诗',
      '本' + span + '文献管理、排版和演示工具各满 ' + studyTarget / 3600 + ' 小时。',
      '三类工具中用时最少的有 ' + hours(Math.min(library, paper, slides)),
      '从参考文献到最后一页幻灯片。',
      Math.min(library, paper, slides) >= studyTarget,
      library + paper + slides > 0
    );
    add(
      'bot',
      'AI 驯兽师',
      '史诗',
      '本' + span + '使用至少两款已识别的 AI 工具，合计满 ' + aiTarget + ' 小时。',
      'AI 工具 ' + hours(sum(ai)) + ' · ' + ai.filter(n => n > 0).length + ' 款',
      '好问题，也是你的作品。',
      ai.filter(n => n > 0).length >= 2 && sum(ai) >= aiTarget * 3600,
      sum(ai) > 0
    );
    add(
      'prompt',
      '终端魔术师',
      '稀有',
      '本' + span + '终端工具累计满 ' + (week ? 3 : 12) + ' 小时。',
      '终端工具 ' + hours(terminal),
      '光标一闪，好戏开场。',
      terminal >= (week ? 3 : 12) * 3600,
      terminal > 0
    );
    add(
      'lens',
      '单窗专注者',
      '稀有',
      '至少三个活跃日，首位应用占本期活跃时长至少 40%。',
      '首位应用占 ' + percent(topShare) + ' · ' + count + ' 个活跃日',
      '一扇窗，也能装下大世界。',
      count >= 3 && topShare >= 0.4,
      hasTop && total > 0
    );
    add(
      'compass',
      '换轨领航员',
      '稀有',
      '与上个周期相比，首位应用有变化，且每期至少有三个活跃日。',
      prior && prior.apps.length && hasTop
        ? (changed ? '首位应用更替' : '首位应用未变') +
            ' · 两期活跃 ' +
            count +
            ' / ' +
            previousDays +
            ' 天'
        : '缺少可比的应用记录',
      '换一扇窗，换一种看世界的方式。',
      changed && count >= 3 && previousDays >= 3,
      hasTop && !!prior?.apps.length
    );
  } else {
    add(
      'cloud',
      '云端造物师',
      '传说',
      'SSH 累计满 500 小时，且连续活跃至少 60 天。',
      'SSH ' + hours(ssh) + ' · 连续活跃 ' + longest + ' 天',
      '键盘在手边，世界在远端。',
      ssh >= 500 * 3600 && longest >= 60,
      ssh > 0
    );
    add(
      'tree',
      '四季常青树',
      '传说',
      '完整年度的每个月都至少有 20 个活跃日。',
      '有 ' + monthDays.filter(n => n >= 20).length + ' 个月点亮了至少 20 天',
      '十二个月，长出了十二圈年轮。',
      Math.min(...monthDays) >= 20,
      report.complete
    );
    add(
      'owl',
      '星夜研究员',
      '传说',
      '文献管理与论文排版工具合计满 60 小时，且凌晨 0 至 5 点占活跃时长至少 15%。',
      '文献与排版 ' + hours(library + paper) + ' · 凌晨 ' + percent(nightShare),
      '星光和页边的批注，都留给了你。',
      library + paper >= 60 * 3600 && nightShare >= 0.15,
      timed > 0 && library + paper > 0
    );
    add(
      'rocket',
      '年度进化者',
      '传说',
      '本期及上年同期各活跃至少 180 天，活跃时长同比增长至少 25%。',
      comparable
        ? '活跃 ' + count + ' 天 · 上年 ' + previousDays + ' 天 · 同比 ' + percent(growth)
        : '缺少可比的上年数据',
      '今年的轨道，绕得更远了一点。',
      count >= 180 && previousDays >= 180 && growth >= 0.25,
      comparable
    );

    add(
      'poet',
      '午夜代码诗人',
      '史诗',
      '至少活跃 30 天，首位应用是开发工具，且活跃高峰在 00:00 至 05:00。',
      peakText + ' · ' + topText + ' · ' + count + ' 天',
      '每行代码，都有自己的韵脚。',
      count >= 30 && isEditor && timeBand === 0,
      hasTop && timed > 0
    );
    add(
      'bot',
      'AI 驯兽师',
      '史诗',
      'AI 工具合计满 100 小时，且至少两款各满 1 小时。',
      'AI 工具 ' + hours(sum(ai)) + ' · ' + aiCount + ' 款满 1 小时',
      '好问题，也是你的作品。',
      sum(ai) >= 100 * 3600 && aiCount >= 2,
      sum(ai) > 0
    );
    add(
      'sprint',
      '三日冲刺王',
      '史诗',
      '连续三个活跃日累计至少 30 小时。仅按时长推算，不推断任务截止日期。',
      '连续三个活跃日最高 ' + hours(sprint),
      '三张日历，连成一道流星。',
      sprint >= 30 * 3600,
      dates.length >= 3
    );
    add(
      'island',
      '周末隐居者',
      '史诗',
      '平日至少活跃 20 天，周末至少活跃 8 天，周末活跃日均不超过平日的 40%。',
      weekendText,
      '周末的窗外，也有好风景。',
      weekendRatio <= 0.4,
      hasWeekends
    );
    add(
      'lens',
      '单窗专注者',
      '史诗',
      '至少活跃 30 天，首位应用占全部活跃时长至少 50%。不衡量实际注意力。',
      '首位应用占 ' + percent(topShare) + ' · ' + count + ' 个活跃日',
      '一扇窗，也能装下大世界。',
      count >= 30 && topShare >= 0.5,
      hasTop && total > 0
    );
    add(
      'thesis',
      '学术三栖客',
      '史诗',
      '文献管理、论文排版和幻灯片三类工具各满 20 小时。',
      '文献、排版和演示均满 ' + Math.floor(Math.min(library, paper, slides) / 3600) + ' 小时',
      '从参考文献到最后一页幻灯片。',
      Math.min(library, paper, slides) >= 20 * 3600,
      library + paper + slides > 0
    );
    add(
      'bridge',
      '百日筑桥人',
      '史诗',
      '最长连续活跃至少 100 天。',
      '最长连续活跃 ' + longest + ' 天',
      '一天一块木板，走到了河对岸。',
      longest >= 100
    );
    add(
      'metronome',
      '节拍大师',
      '史诗',
      '全年每月都有记录，最高月时长不超过最低月的 1.5 倍。',
      fullMonths ? '最高月是最低月的 ' + peakRatio.toFixed(2) + ' 倍' : '需要全年十二个月的记录',
      '四季变换，节奏依然稳稳的。',
      peakRatio <= 1.5,
      fullMonths
    );

    const toolTitle = (
      id: string,
      name: string,
      kind: string,
      sec: number,
      target: number,
      line: string
    ) => {
      add(
        id,
        name,
        '稀有',
        kind + '累计满 ' + target + ' 小时。',
        kind + ' ' + hours(sec),
        line,
        sec >= target * 3600,
        sec > 0
      );
    };
    toolTitle('shelf', '文献收藏家', '文献管理工具', library, 30, '给好奇心，留一整排书架。');
    toolTitle('quill', '公式书写者', '论文排版工具', paper, 50, '纸上的符号，也能讲出故事。');
    toolTitle('projector', '幻灯放映师', '演示工具', slides, 80, '把想法一页一页，讲给世界听。');
    toolTitle('prompt', '终端魔术师', '终端工具', terminal, 40, '光标一闪，好戏开场。');
    toolTitle('palette', '色彩炼金师', '设计工具', drawing, 30, '把每天的颜色都收进调色盘。');
    toolTitle('journal', '灵感速记员', '笔记工具', notes, 40, '留住一闪而过的小念头。');
    add(
      'coffee',
      '清晨咖啡师',
      '稀有',
      '至少活跃 20 天，05:00 至 09:00 占活跃时长至少 20%。',
      '清晨占 ' + percent(morningShare) + ' · ' + count + ' 个活跃日',
      '第一束光，正好落在杯沿。',
      morningShare >= 0.2 && count >= 20,
      timed > 0
    );
    add(
      'lantern',
      '晚灯守望者',
      '稀有',
      '至少活跃 20 天，18:00 至午夜占活跃时长至少 45%。',
      '晚间占 ' + percent(eveningShare) + ' · ' + count + ' 个活跃日',
      '街灯亮起，你的窗口也亮了。',
      eveningShare >= 0.45 && count >= 20,
      timed > 0
    );
    add(
      'tent',
      '周末探险家',
      '稀有',
      '平日至少活跃 20 天，周末至少活跃 8 天，周末活跃日均达到平日的 1.25 倍。',
      weekendText,
      '一到周末，新的地图就展开了。',
      weekendRatio >= 1.25,
      hasWeekends
    );
    add(
      'compass',
      '换轨领航员',
      '稀有',
      '本期和上年同期各活跃至少 60 天，使用时间最多的应用发生变化。',
      comparable && prior?.apps.length && hasTop
        ? (changed ? '首位应用更替' : '首位应用未变') +
            ' · 两期活跃 ' +
            count +
            ' / ' +
            previousDays +
            ' 天'
        : '缺少可比的应用记录',
      '换一扇窗，换一种看世界的方式。',
      changed && count >= 60 && previousDays >= 60,
      comparable && hasTop && !!prior?.apps.length
    );
    add(
      'kite',
      '下半场追风者',
      '稀有',
      '全年每月都有记录，下半年活跃时长比上半年至少多 25%。',
      '上半年 ' + hours(first) + ' · 下半年 ' + hours(second),
      '风在年中转了方向。',
      second >= first * 1.25,
      fullMonths
    );
  }
  const bands = ['深夜', '晨光', '午后', '星光'];
  const limits = ['00:00 至 05:00', '05:00 至 12:00', '12:00 至 18:00', '18:00 至午夜'];
  const lines = [
    '万籁俱静，思绪还有回声。',
    '让第一束光，照见新的想法。',
    report.kind ? '愿下次，也有空看看窗外。' : '愿明年此刻，也有空看看窗外。',
    '夜幕落下，故事翻到下一页。',
  ];
  bands.forEach((band, i) => {
    [true, false].forEach(creator => {
      add(
        (creator ? 'maker' : 'scout') + i,
        band + (creator ? '创作家' : '探索家'),
        '普通',
        '活跃高峰在 ' + limits[i] + '，首位应用为' + (creator ? '开发工具。' : '非开发工具。'),
        peakText + ' · ' + topText,
        lines[i],
        timeBand === i && isEditor === creator,
        hasTop && timed > 0
      );
    });
  });
  add(
    'seed',
    '初见旅人',
    '普通',
    '有至少一个电脑活跃日。',
    '已点亮 ' + count + ' 天',
    '第一点光，已经留在这里。',
    count > 0
  );
  return titles;
}
