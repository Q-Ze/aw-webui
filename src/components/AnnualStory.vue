<template>
  <div class="story-launcher" style="--story-art: url('static/annual/porch.svg')">
    <div>
      <span>{{ rangeLabel }}</span>
      <h2>{{ unit === '月' ? '这个月' : '这' + unit }}，窗边见。</h2>
      <button type="button" :disabled="waiting" @click="open">
        {{ waiting ? '正在整理上年同期…' : '打开插画' + unit + '报 →' }}
      </button>
    </div>
    <dialog ref="dialog" :aria-label="'插画' + unit + '报'" @close="visible = false">
      <button class="exit" type="button" aria-label="关闭年报" @click="$refs.dialog.close()">
        ×
      </button>
      <iframe
        v-if="visible"
        ref="frame"
        title="我的电脑时光"
        src="static/annual/player.html"
        allow="autoplay"
        @load="send"
      ></iframe>
    </dialog>
  </div>
</template>

<script lang="ts">
import Vue, { PropType } from 'vue';
import { storyData } from '~/util/annualStory';
import type { YearReport } from '~/util/annualReport';

export default Vue.extend({
  name: 'AnnualStory',
  props: {
    report: { type: Object as PropType<YearReport>, required: true },
    previous: { type: Object as PropType<YearReport>, default: null },
    waiting: Boolean,
    compareError: { type: String, default: '' },
  },
  data: () => ({ visible: false }),
  computed: {
    unit(): string {
      return this.report.kind === 'week' ? '周' : this.report.kind === 'month' ? '月' : '年';
    },
    rangeLabel(): string {
      if (this.report.kind)
        return Object.keys(this.report.byDate).sort()[0] + ' — ' + this.lastDate;
      return (
        this.report.year + ' · ' + (this.report.complete ? '年终回顾' : '截至 ' + this.lastDate)
      );
    },
    lastDate(): string {
      return Object.keys(this.report.byDate).sort().pop() || '';
    },
  },
  methods: {
    open() {
      this.visible = true;
      (this.$refs.dialog as HTMLDialogElement).showModal();
    },
    send() {
      const frame = this.$refs.frame as HTMLIFrameElement;
      if (frame?.contentWindow)
        frame.contentWindow.postMessage(
          {
            type: 'aw-annual-story',
            payload: storyData(this.report, this.previous, this.compareError),
          },
          window.location.origin
        );
    },
  },
});
</script>

<style scoped>
.story-launcher {
  background: linear-gradient(90deg, #122345 5%, #132645ed 36%, transparent 80%),
    var(--story-art) right 73% / max(67%, 330px) auto no-repeat, #16243c;
  color: #fff7db;
  padding: 24px 22px;
  border-radius: 18px;
  margin-bottom: 16px;
}
.story-launcher span {
  font-size: 13px;
  letter-spacing: 0.06em;
}
.story-launcher h2 {
  font-size: clamp(23px, 4vw, 32px);
  font-weight: 800;
  margin: 10px 0 16px;
  color: inherit;
}
button {
  cursor: pointer;
  border: none;
  background: #ffda75;
  color: #142548;
  border-radius: 30px;
  padding: 10px 17px;
  font-weight: 700;
  font-size: 14px;
}
button:disabled {
  opacity: 0.7;
  cursor: wait;
}
dialog {
  border: 0;
  padding: 0;
  background: #12203a;
  overflow: hidden;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
}
iframe {
  border: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.exit {
  position: absolute;
  z-index: 2;
  top: 14px;
  right: 16px;
  width: 40px;
  height: 40px;
  padding: 0;
  font-size: 25px;
  background: #ffffff20;
  color: white;
}
@media (max-width: 720px), (max-aspect-ratio: 10/11) {
  dialog {
    padding-top: calc(44px + env(safe-area-inset-top));
  }
  .exit {
    top: calc(2px + env(safe-area-inset-top));
    right: 8px;
  }
}
</style>
