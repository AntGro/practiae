// Welcome page: a live preview of what Practiae generates.
// The preview is real, not a mock: three small example programs (music,
// training, cooking) run through the same optimized generator as the
// app's Generate button, constraints included — daily pieces, fixed
// days, an inclusion group and an exclusion group each. It deliberately
// does NOT use the demo seed: all 98 of its pieces sit at 100%, so every
// day came out identical and the chart argued against the product.
// The demo seed itself is untouched; scale is a good demo, a bad
// illustration. The logo is the original Practiae favicon.
import { lucideIcon } from './icons.js';
import { generateOptimizedRoutine } from './optimize.js';
import { tagChartHTML, tagChartLegendHTML } from './chart.js';
import { esc } from './utils.js';
import { t, getLang, setLang, getTheme, applyTheme, dayParts } from './prefs.js';

// Same preferences as the app: the hero honours the saved language and
// theme (setLang also applies the static translations on this page).
applyTheme(getTheme());
setLang(getLang());

const $ = (s) => document.querySelector(s);

// Inline Lucide icons (same embedded subset as the app — no CDN, no emoji).
document.querySelectorAll('[data-icon]').forEach((el) => {
  el.innerHTML = lucideIcon(el.dataset.icon, +(el.dataset.size || 22));
});

// One week, Monday first. perc is the app's own frequency (100 = daily,
// 57 ≈ 4 days of 7, 43 ≈ 3, 29 ≈ 2, 14 ≈ 1); the optional last field
// pins day indices. Each example balances by duration, so a lesson day
// carries fewer pieces than a scales day instead of every day holding
// the same count. Piece rows: [titleKey, tagIndex, perc, minutes, fixed?]
const EXAMPLES = {
  music: {
    icon: 'music', label: 'exampleMusic',
    tags: [['tagWarmup', '#c9a0e8'], ['tagTechnique', '#5a178a'], ['tagPieces', '#b45309'], ['tagMusicianship', '#0f766e']],
    notes: ['exMusicFixed', 'exMusicTogether', 'exMusicNever'],
    pieces: [
      ['exScales', 0, 100, 10], ['exArpeggios', 1, 57, 10], ['exEtude', 1, 43, 15],
      ['exOctaves', 1, 29, 10], ['exNocturne', 2, 57, 25], ['exBach', 2, 43, 20],
      ['exSonata', 2, 43, 25], ['exSight', 3, 29, 15], ['exEar', 3, 29, 10],
      ['exTheory', 3, 14, 20, [2]], ['exLesson', 2, 14, 60, [3]],
      ['exRunThrough', 2, 14, 45, [6]], ['exMemo', 2, 43, 15],
    ],
    exclusion: [[5, 7]], inclusion: [[8, 9]],
  },
  training: {
    icon: 'dumbbell', label: 'exampleTraining',
    tags: [['tagMobility', '#7bc98a'], ['tagStrength', '#2e6b34'], ['tagConditioning', '#c2410c'], ['tagSkill', '#1d6fb8']],
    notes: ['exTrainingFixed', 'exTrainingTogether', 'exTrainingNever'],
    pieces: [
      ['exMobility', 0, 100, 10], ['exDrills', 3, 29, 10], ['exIntervals', 2, 29, 40],
      ['exEasyRun', 2, 43, 35], ['exLongRun', 2, 14, 90, [6]],
      ['exSquats', 1, 29, 45, [0, 3]], ['exUpper', 1, 29, 40], ['exCore', 1, 43, 15],
      ['exPullups', 1, 57, 15], ['exHandstand', 3, 43, 15], ['exSingleLeg', 3, 29, 15],
      ['exDeadlift', 1, 14, 40],
    ],
    exclusion: [[3, 5]], inclusion: [[2, 3]],
  },
  cooking: {
    icon: 'chef-hat', label: 'exampleCooking',
    tags: [['tagFundamentals', '#d97706'], ['tagDishes', '#9a3412'], ['tagBaking', '#7a4212'], ['tagPalate', '#4d7c0f']],
    notes: ['exCookingFixed', 'exCookingTogether', 'exCookingNever'],
    pieces: [
      ['exNotebook', 3, 100, 5], ['exKnife', 0, 29, 15, [1, 3]], ['exEggs', 0, 43, 15],
      ['exSauce', 0, 43, 20], ['exPasta', 1, 29, 45], ['exStirFry', 1, 29, 25],
      ['exBraise', 1, 29, 60], ['exRoast', 1, 29, 60], ['exSourdough', 2, 14, 40, [5]],
      ['exStock', 0, 14, 30, [6]], ['exSpices', 3, 29, 15], ['exTasting', 3, 29, 15],
      ['exPastry', 2, 14, 50], ['exMise', 0, 43, 15],
    ],
    exclusion: [[7, 8]], inclusion: [[11, 12]],
  },
};

let current = 'music';
let chartMode = 'count';
let generated = null;

function generate(key) {
  const ex = EXAMPLES[key];
  const tagNames = ex.tags.map(([k]) => t(k));
  const pieces = ex.pieces.map(([titleKey, tag, perc, duration, fixed], i) => ({
    rank: i + 1, title: t(titleKey), composer: '', perc,
    tags: [tagNames[tag]], day_pattern: fixed ?? null, duration_min: duration,
  }));
  // The greedy draw is random and its spacing quality varies a lot
  // between draws (the optimizer can't always undo a clumped start under
  // a tight duration balance), so the preview keeps the best-spaced of
  // a few runs of the same engine rather than showing a lucky or
  // unlucky single draw.
  let gen = null;
  for (let i = 0; i < 8; i++) {
    const run = generateOptimizedRoutine(
      { num_days: 7, pieces }, ex.exclusion, ex.inclusion, { balanceBy: 'duration' });
    if (!gen || run.stats.gapAfter < gen.stats.gapAfter) gen = run;
  }
  // The chart's hash colours can collide across four tags; the example
  // owns its palette, and the day dots read from the same map.
  const colors = Object.fromEntries(ex.tags.map(([k, c]) => [t(k), c]));
  gen.tagDistribution.tag_colors = colors;
  return { ...gen, colors };
}

function renderPreview() {
  const ex = EXAMPLES[current];
  const weekdays = dayParts().weekdays; // Sunday first; the week starts Monday
  const dayNames = [1, 2, 3, 4, 5, 6, 0].map((d) => weekdays[d]);
  const { days, tagDistribution, colors } = generated;
  const tabs = Object.entries(EXAMPLES).map(([key, e]) => `
    <button type="button" class="example-tab${key === current ? ' active' : ''}"
      data-example="${key}" aria-pressed="${key === current}">
      ${lucideIcon(e.icon, 17)}<span>${esc(t(e.label))}</span>
    </button>`).join('');
  const cards = days.map((day, d) => {
    const minutes = day.reduce((s, p) => s + (p.duration_min || 0), 0);
    const items = day.map((p) => `
      <li><i style="background:${esc(colors[p.tags[0]] || '#17a2b8')}"></i>
        <span>${esc(p.title)}</span>
        ${p.day_pattern ? `<span class="example-pin" title="${esc(t('exampleFixedDay'))}">${lucideIcon('pin', 12)}</span>` : ''}
      </li>`).join('');
    return `<article class="example-day">
      <header><strong>${esc(dayNames[d])}</strong><span>${minutes} min</span></header>
      <ul>${items}</ul>
    </article>`;
  }).join('');
  const noteIcons = ['pin', 'link-2', 'ban'];
  const notes = ex.notes.map((k, i) =>
    `<li>${lucideIcon(noteIcons[i], 15)}<span>${esc(t(k))}</span></li>`).join('');
  $('#welcome-chart').innerHTML = `
    <h3>${esc(t('welcomeChartTitle'))}</h3>
    <p class="muted small">${esc(t('welcomeChartSub'))}</p>
    <div class="example-controls">
      <div class="example-tabs" role="group">${tabs}</div>
      <button type="button" class="btn example-again" data-example-again>
        ${lucideIcon('repeat', 15)}<span>${esc(t('generateAgain'))}</span>
      </button>
    </div>
    <div class="example-week">${cards}</div>
    <ul class="example-notes">${notes}</ul>
    <label class="chart-mode"><span>${esc(t('chartPieces'))}</span><input type="checkbox" id="tag-dist-mode-welcome" ${chartMode === 'duration' ? 'checked' : ''} aria-label="${esc(t('chartDurationsAria'))}"><span>${esc(t('chartDuration'))}</span></label>
    ${tagChartHTML({
      tagDistribution, columns: dayNames, mode: chartMode,
      dayTotals: days.map((day) => ({
        pieces: day.length,
        minutes: day.reduce((s, p) => s + (p.duration_min || 0), 0),
      })),
    })}
    ${tagChartLegendHTML(tagDistribution, chartMode)}`;
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-example]');
  if (tab) {
    if (tab.dataset.example !== current) {
      current = tab.dataset.example;
      generated = generate(current);
    }
    renderPreview();
    return;
  }
  if (e.target.closest('[data-example-again]')) {
    generated = generate(current);
    renderPreview();
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'tag-dist-mode-welcome') {
    chartMode = e.target.checked ? 'duration' : 'count';
    renderPreview();
  }
});

generated = generate(current);
renderPreview();
