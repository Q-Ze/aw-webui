<template>
  <nav aria-label="报告周期" class="report-tabs">
    <router-link
      v-for="tab in tabs"
      :key="tab.kind"
      :to="tab.to"
      :aria-current="kind === tab.kind ? 'page' : null"
      >{{ tab.label }}</router-link
    >
  </nav>
</template>

<script lang="ts">
import Vue from 'vue';

export default Vue.extend({
  name: 'ReportTabs',
  props: { kind: { type: String, required: true } },
  data: () => ({
    tabs: [
      { kind: 'week', label: '周报', to: '/reports/week' },
      { kind: 'month', label: '月报', to: '/reports/month' },
      { kind: 'year', label: '年报', to: '/annual-report' },
    ],
  }),
});
</script>

<style scoped>
.report-tabs {
  display: flex;
  gap: 4px;
  border-radius: 14px;
  background: var(--aw-vis-track, #edf1f6);
  padding: 5px;
  margin-bottom: 18px;
}
.report-tabs a {
  flex: 1;
  text-align: center;
  border-radius: 10px;
  color: inherit;
  text-decoration: none;
  padding: 9px;
  font-size: 15px;
  font-weight: 600;
}
.report-tabs a[aria-current='page'] {
  background: #183355;
  color: #fff6d8;
}
.report-tabs a:hover {
  box-shadow: inset 0 0 0 1px #8299bf;
}
</style>
