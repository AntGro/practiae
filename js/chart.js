// Tag distribution chart — port of the Flask app's stacked bars
// (templates/partials/_routine_table.html): one bar per day, its total
// beside it, segments stacked in tag order, tooltip on hover, and a
// Pieces/Duration toggle (by_count vs by_duration).
// `dayTotals` gives per-day { pieces, minutes }; segment heights come
// from the tag distribution. The total shown is pieces (count mode) or
// minutes (duration mode) — never the sum of tag occurrences, which
// double-counts pieces with two tags.
// Readability: sibling tags within a chapter get distinct shades
// (tagColor), tall segments carry their value inside, every segment has
// a tooltip with its share of the day, slivers keep a 2px minimum so
// they stay visible and hoverable, and the legend lists each tag's
// cycle total, largest first.
import { esc } from './utils.js';

// Dark or white text on a segment, by the segment colour's luminance.
export function textOn(hex) {
  const n = parseInt(String(hex || '#17a2b8').slice(1), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 160 ? '#1c1a17' : '#ffffff';
}

export function tagChartHTML({ tagDistribution: td, columns, mode, dayTotals }) {
  const data = mode === 'duration' ? td.by_duration : td.by_count;
  let maxTotal = 0;
  for (let d = 0; d < columns.length; d++) {
    let t = 0;
    for (const tag of td.tags) t += (data[tag] && data[tag][d]) || 0;
    if (t > maxTotal) maxTotal = t;
  }
  if (maxTotal === 0) maxTotal = 1;
  const barMaxHeight = 160; // px, as in the Flask chart
  let html = `<div class="tag-dist-chart" data-days="${columns.length}">`;
  for (let d = 0; d < columns.length; d++) {
    const segs = [];
    for (const tag of td.tags) {
      const val = (data[tag] && data[tag][d]) || 0;
      if (val > 0) segs.push({ tag, val, color: td.tag_colors[tag] || '#17a2b8' });
    }
    const totalLabel = mode === 'duration'
      ? `${Math.round(dayTotals[d].minutes)} min`
      : `${dayTotals[d].pieces}`;
    const dayTotal = mode === 'duration' ? dayTotals[d].minutes : dayTotals[d].pieces;
    const segsHtml = segs.map((seg) => {
      const h = Math.max((seg.val / maxTotal) * barMaxHeight, 2);
      // The unit lives on the day total; inside a segment it only
      // wraps or clips.
      const valueLabel = `${mode === 'duration' ? Math.round(seg.val) : seg.val}`;
      const tip = mode === 'duration'
        ? `${Math.round(seg.val)} min`
        : `${seg.val} piece${seg.val === 1 ? '' : 's'}`;
      const pct = dayTotal > 0 ? Math.round((seg.val / dayTotal) * 100) : 0;
      const full = `${seg.tag}: ${tip} (${pct}% of the day)`;
      // Both dimensions ride along, so orienting the chart is a class
      // change, never a re-render. The value shows only where it fits:
      // tall enough as a column, wide enough as a row.
      const w = (seg.val / maxTotal) * 100;
      const fits = [h >= 16 ? 'show-v' : '', w >= 9 ? 'show-h' : ''].filter(Boolean).join(' ');
      const value = fits
        ? `<span class="tag-dist-segment-value ${fits}" style="color:${textOn(seg.color)}">${esc(valueLabel)}</span>` : '';
      return `<div class="tag-dist-segment" title="${esc(full)}" style="--seg-h:${h.toFixed(1)}px;--seg-w:${w.toFixed(2)}%;background:${esc(seg.color)};">${value}<span class="tag-dist-segment-tooltip">${esc(full)}</span></div>`;
    }).join('');
    html += `<div class="tag-dist-col"><span class="tag-dist-col-total">${totalLabel}</span><div class="tag-dist-bar-wrapper">${segsHtml}</div><span class="tag-dist-col-label">${esc(columns[d])}</span></div>`;
  }
  return html + '</div>';
}

// Legend with each tag's total over the whole cycle, largest first —
// the totals make the legend informative, not just a colour key.
export function tagChartLegendHTML(td, mode = 'count') {
  const data = mode === 'duration' ? td.by_duration : td.by_count;
  const totals = td.tags.map((t) => ({
    tag: t,
    color: td.tag_colors[t] || '#17a2b8',
    total: (data[t] || []).reduce((s, v) => s + (v || 0), 0),
  }));
  totals.sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag));
  return `<div class="legend">${totals.map((x) => {
    const shown = mode === 'duration' ? `${Math.round(x.total)} min` : `${x.total}`;
    return `<span class="legend-item" title="${esc(x.tag)}: ${esc(shown)} over the cycle"><i style="background:${esc(x.color)}"></i>${esc(x.tag)} <b>${esc(shown)}</b></span>`;
  }).join('')}</div>`;
}

// Sixteen columns on a phone leave each bar about 20px: the totals
// wrap, the day names truncate to J1…, and the segment values stack
// "15" over "min". Below a readable width per day the same bars lie
// down — day name, bar, total on one row each. The decision comes from
// the chart's measured width, not the viewport, so a narrow desktop
// pane flips too and a wide tablet doesn't.
const MIN_COLUMN_PX = 52;
export function orientTagCharts(root = document) {
  root.querySelectorAll('.tag-dist-chart').forEach((chart) => {
    const decide = () => {
      const days = +chart.dataset.days || chart.children.length || 1;
      chart.classList.toggle('horizontal', chart.clientWidth / days < MIN_COLUMN_PX);
    };
    decide();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(decide).observe(chart);
  });
}
