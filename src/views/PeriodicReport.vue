<template>
  <div class="periodic">
    <ReportTabs :kind="kind" />
    <section class="controls">
      <h4>{{ label }}报</h4>
      <button type="button" :disabled="!bounds" @click="move(bounds.back)">← 上{{ label }}</button>
      <input
        type="date"
        :value="bounds && bounds.here"
        :max="bounds && bounds.today"
        :aria-label="'选择' + label + '内日期'"
        @change="move($event.target.value)"
      />
      <button type="button" :disabled="!bounds || !bounds.next" @click="move(bounds.next)">
        下{{ label }} →
      </button>
      <button type="button" :disabled="!bounds || !bounds.next" @click="move(bounds.today)">
        本{{ label }}
      </button>
      <button type="button" :disabled="loading" @click="load">刷新</button>
    </section>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="loading" role="status">正在整理{{ label }}报…</p>
    <p v-else-if="!stats || !stats.activeDays">这段时间还没有电脑活跃记录。</p>
    <template v-else-if="report">
      <AnnualStory
        :key="kind + bounds.here"
        :report="report"
        :previous="prior"
        :compare-error="note"
      />
      <section class="block">
        <h5>{{ periodName }}</h5>
        <p class="muted">{{ comparison }}</p>
        <div class="summary">
          <div v-for="item in summary" :key="item.label">
            <small>{{ item.label }}</small>
            <strong>{{ item.value }}</strong>
            <small v-if="!note">上{{ label }} {{ item.before }}</small>
          </div>
        </div>
        <p>{{ note || change }}</p>
      </section>
      <section class="block">
        <h5>每天的电脑时光</h5>
        <p class="muted">点击日期查看时长。无记录的日期不参与最低值比较。</p>
        <div class="chart" :class="{ compact: kind === 'month' }">
          <button
            v-for="(row, i) in series"
            :key="row.date"
            :aria-pressed="selected === i"
            :aria-label="row.date + ' ' + duration(row.sec)"
            type="button"
            @click="selected = i"
          >
            <span :style="{ height: row.height + '%' }"></span>
            <small>{{ row.tick }}</small>
          </button>
        </div>
        <p aria-live="polite">{{ series[selected].date }} · {{ duration(series[selected].sec) }}</p>
        <div v-for="row in extremes" :key="row.label" class="compare">
          <b>{{ row.label }}</b
          ><span>{{ row.high }}</span
          ><span>{{ row.low }}</span>
        </div>
      </section>
      <section v-if="report.apps.length" class="block">
        <h5>常用应用</h5>
        <div class="compare"><small>应用</small><small>本期</small><small>上期</small></div>
        <div v-for="[app, sec] in report.apps.slice(0, 5)" :key="app" class="compare">
          <b>{{ app }}</b
          ><span>{{ duration(sec) }}</span
          ><span>{{ priorApp(app) }}</span>
        </div>
      </section>
      <p class="muted">
        统计按本地时间
        {{ report.startOfDay }}
        换日，跨设备重叠时段只计算一次。周报按设置的每周起始日计算。设备离线或缺失记录可能影响环比。
      </p>
    </template>
  </div>
</template>

<script lang="ts">
import Vue, { PropType } from 'vue';
import moment from 'moment';
import { useSettingsStore } from '~/stores/settings';
import { getShortReport, computeStats, YearReport } from '~/util/annualReport';
import { reportExtremes, comparisonNote } from '~/util/annualStory';
import { shortPeriods, ShortKind } from '~/util/annualPeriod';
import ReportTabs from '~/components/ReportTabs.vue';
import AnnualStory from '~/components/AnnualStory.vue';

export default Vue.extend({
  name: 'PeriodicReport',
  components: { AnnualStory, ReportTabs },
  props: {
    kind: { type: String as PropType<ShortKind>, required: true },
    date: { type: String, default: '' },
  },
  data: () => ({
    loading: false,
    request: 0,
    error: '',
    note: '',
    selected: 0,
    bounds: null as ReturnType<typeof shortPeriods> | null,
    report: null as YearReport | null,
    prior: null as YearReport | null,
  }),
  computed: {
    label(): string {
      return this.kind === 'week' ? '周' : '月';
    },
    stats() {
      return this.report ? computeStats(this.report) : null;
    },
    before() {
      return this.prior ? computeStats(this.prior) : null;
    },
    series() {
      if (!this.report) return [];
      const byDate: Record<string, number> = this.report.byDate;
      const max = Math.max(1, ...Object.values(byDate));
      return Object.keys(byDate)
        .sort()
        .map((date, i) => ({
          date,
          sec: byDate[date],
          height: byDate[date] ? Math.max(1, (100 * byDate[date]) / max) : 0,
          tick:
            this.kind === 'week'
              ? '周' + '日一二三四五六'[moment(date).day()]
              : i % 5 === 0
              ? String(i + 1)
              : '',
        }));
    },
    extremes() {
      return this.report ? reportExtremes(this.report).filter(e => e.label !== '月份') : [];
    },
    periodName(): string {
      return this.series[0].date + ' — ' + this.series[this.series.length - 1].date;
    },
    comparison(): string {
      const r = this.bounds;
      if (!r.previous) return '上月没有对应日期。';
      const priorEnd = r.previous.end.clone().subtract(1, 'millisecond');
      if (r.current.complete)
        return (
          '对比 ' + r.previous.start.format('YYYY-MM-DD') + ' — ' + priorEnd.format('YYYY-MM-DD')
        );
      return (
        '截至 ' +
        r.current.end.format('MM-DD HH:mm') +
        '，上期取 ' +
        r.previous.start.format('MM-DD') +
        ' 至 ' +
        r.previous.end.format('MM-DD HH:mm')
      );
    },
    summary() {
      const s = this.stats,
        b = this.before;
      return [
        {
          label: '累计活跃',
          value: this.duration(s.totalSec),
          before: b ? this.duration(b.totalSec) : '',
        },
        { label: '活跃天数', value: s.activeDays + ' 天', before: b ? b.activeDays + ' 天' : '' },
        {
          label: '活跃日均',
          value: this.duration(s.avgHoursPerActiveDay * 3600),
          before: b ? this.duration(b.avgHoursPerActiveDay * 3600) : '',
        },
      ];
    },
    change(): string {
      if (!this.before?.totalSec) return '';
      const delta = this.stats.totalSec - this.before.totalSec;
      if (Math.abs(delta) < 1) return '与上期活跃时长持平。';
      return (
        '较上期' +
        (delta > 0 ? '增加' : '减少') +
        ' ' +
        this.duration(Math.abs(delta)) +
        '（' +
        (delta > 0 ? '+' : '') +
        ((delta / this.before.totalSec) * 100).toFixed(1) +
        '%）。'
      );
    },
  },
  watch: { '$route.fullPath': 'load' },
  mounted() {
    this.load();
  },
  beforeDestroy() {
    this.request++;
  },
  methods: {
    move(day: string) {
      if (day)
        this.$router.push('/reports/' + this.kind + '/' + day).catch(e => {
          if (e.name !== 'NavigationDuplicated') throw e;
        });
    },
    duration(sec: number): string {
      if (!(sec > 0)) return '无记录';
      if (sec < 60) return Math.max(1, Math.round(sec)) + ' 秒';
      const m = Math.round(sec / 60);
      return (m >= 60 ? Math.floor(m / 60) + ' 时 ' : '') + (m % 60) + ' 分';
    },
    priorApp(app: string): string {
      if (this.note) return '—';
      const prev = this.prior?.apps.find(([name]) => name === app);
      return prev ? this.duration(prev[1]) : '未见记录';
    },
    async load() {
      const id = ++this.request;
      this.error = '';
      this.note = '';
      this.report = null;
      this.prior = null;
      this.loading = true;
      this.bounds = null;
      try {
        const settings = useSettingsStore();
        await settings.ensureLoaded();
        if (id !== this.request) return;
        const ranges = shortPeriods(
          this.kind,
          this.date,
          settings.startOfDay,
          settings.startOfWeek
        );
        this.bounds = ranges;
        const current = await getShortReport(this.kind, ranges.current);
        if (id !== this.request) return;
        this.report = current;
        if (!this.stats.activeDays) return;
        this.selected = this.series.findIndex(row => row.date === this.stats.busiestDay.date);
        if (!ranges.previous) {
          this.note = '上月没有对应日期，暂不计算环比。';
          return;
        }
        try {
          const prior = await getShortReport(this.kind, ranges.previous, true);
          if (id !== this.request) return;
          this.prior = prior;
          this.note = comparisonNote(current, prior);
        } catch {
          if (id === this.request) this.note = '上期数据加载失败，请刷新重试。';
        }
      } catch (e) {
        if (id === this.request) this.error = (e as Error).message || String(e);
      } finally {
        if (id === this.request) this.loading = false;
      }
    },
  },
});
</script>

<style scoped>
.periodic {
  max-width: 720px;
  padding: 1rem 0.5rem 3rem;
  margin: auto;
}
.controls,
.summary {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 18px;
}
.controls h4 {
  margin: 0 auto 0 0;
}
.controls button,
.controls input {
  border: 1px solid #8799b877;
  background: transparent;
  color: inherit;
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 14px;
}
.controls button:not(:disabled):hover {
  background: #5988bc24;
}
.controls button:disabled {
  opacity: 0.45;
}
.block {
  background: var(--aw-card-bg, #fff);
  border-radius: 15px;
  box-shadow: 0 1px 5px #13244413;
  padding: 19px;
  margin-bottom: 16px;
}
.block p {
  margin: 7px 0;
  font-size: 14px;
}
.muted,
.summary small,
.compare small {
  color: var(--aw-vis-subtext, #66748a);
  font-size: 13px;
}
.summary {
  margin: 14px 0;
}
.summary div {
  flex: 1;
}
.summary strong {
  display: block;
  font-size: clamp(16px, 3vw, 22px);
  margin: 4px 0;
}
.compare {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr;
  gap: 8px;
  padding: 9px 0;
  border-top: 1px solid #92a6bd30;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.compare > *:not(:first-child) {
  text-align: right;
}
.chart {
  display: flex;
  height: 156px;
  padding: 12px 0 24px;
  margin-bottom: 16px;
}
.chart button {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: none;
  border: 0;
  position: relative;
  padding: 0;
  min-width: 0;
  color: inherit;
}
.chart span {
  margin: 0 auto;
  display: block;
  width: 70%;
  background: #508cd2;
  border-radius: 4px 4px 0 0;
}
.chart [aria-pressed='true'] span {
  background: #ea7c40;
}
.chart small {
  position: absolute;
  left: 50%;
  top: 105%;
  transform: translateX(-50%);
  white-space: nowrap;
}
.chart button:hover {
  background: #8398bb18;
}
@media (max-width: 500px) {
  .block {
    padding: 14px;
  }
  .controls h4 {
    flex-basis: 100%;
  }
  .controls input,
  .controls button {
    font-size: 13px;
    padding: 7px;
  }
  .summary small,
  .compare {
    font-size: 12px;
  }
}
</style>
