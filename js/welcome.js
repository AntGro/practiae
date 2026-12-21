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
import { tagChartHTML, tagChartLegendHTML, orientTagCharts } from './chart.js';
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

// Monday first; a week unless the example says otherwise. Group lists
// hold ranks, as the app's own do, so they're 1-based. perc is the app's
// own frequency (100 = daily,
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
  // A real upper/lower split, not exercises sprinkled over seven days.
  // Inclusion groups make each session travel whole, the exclusion
  // group keeps sessions and the bike apart, and frequency plus
  // spacing put the repeats three days apart — which is why the
  // recovery days exist without anyone having to schedule rest.
  training: {
    icon: 'dumbbell', label: 'exampleTraining',
    tags: [['tagUpper', '#2e6b34'], ['tagLower', '#1d6fb8'], ['tagConditioning', '#c2410c'], ['tagRecovery', '#7bc98a']],
    notes: ['exTrainingFixed', 'exTrainingTogether', 'exTrainingNever'],
    pieces: [
      ['exBench', 0, 29, 20], ['exRow', 0, 29, 15], ['exOverhead', 0, 29, 12],
      ['exPulldown', 0, 29, 12], ['exArms', 0, 29, 10],
      ['exSquat', 1, 29, 20], ['exRdl', 1, 29, 15], ['exLunges', 1, 29, 12],
      ['exCalves', 1, 29, 8], ['exCore', 1, 29, 10],
      ['exBike', 2, 14, 35, [6]], ['exWalk', 3, 29, 20],
    ],
    exclusion: [[1, 6, 11]], inclusion: [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]],
  },
  // A fortnight of dinners, because a week is too short to show the
  // point: nothing repeats. Every dinner sits in one exclusion group,
  // which is what guarantees exactly one per day, while the long cooks
  // are pinned to weekends and pizza to Fridays — so the generator only
  // ever has weeknight slots left for the quick meals.
  cooking: {
    icon: 'chef-hat', label: 'exampleCooking', days: 14,
    tags: [['tagVegetarian', '#4d7c0f'], ['tagFish', '#1d6fb8'], ['tagMeat', '#9a3412'], ['tagPrep', '#d97706']],
    notes: ['exCookingFixed', 'exCookingTogether', 'exCookingNever'],
    pieces: [
      ['exSalmon', 1, 7, 25], ['exPomodoro', 0, 7, 25], ['exStirFry', 2, 7, 30],
      ['exDahl', 0, 7, 35], ['exOmelette', 0, 7, 15], ['exPrawn', 1, 7, 25],
      ['exRisotto', 0, 7, 40], ['exTacos', 2, 7, 30],
      ['exPizza', 0, 14, 40, [4, 11]], ['exLasagne', 2, 7, 75, [5]],
      ['exRoast', 2, 7, 75, [6]], ['exThaiCurry', 2, 7, 45, [12]],
      ['exBourguignon', 2, 7, 150, [13]],
      ['exShop', 3, 14, 30, [5, 12]], ['exSourdough', 3, 14, 30, [5, 12]],
      ['exLunchPrep', 3, 14, 30, [6, 13]],
    ],
    exclusion: [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]], inclusion: [],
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
  const gen = generateOptimizedRoutine(
    { num_days: ex.days || 7, pieces }, ex.exclusion, ex.inclusion, { balanceBy: 'duration' });
  // The chart's hash colours can collide across four tags; the example
  // owns its palette, and the day dots read from the same map.
  const colors = Object.fromEntries(ex.tags.map(([k, c]) => [t(k), c]));
  gen.tagDistribution.tag_colors = colors;
  return { ...gen, colors };
}

function renderPreview() {
  const ex = EXAMPLES[current];
  const weekdays = dayParts().weekdays; // Sunday first; the week starts Monday
  const week = [1, 2, 3, 4, 5, 6, 0].map((d) => weekdays[d]);
  // Past the first week the names carry their week number, exactly as
  // the app's weekday preset does — a bare second Monday reads as a bug.
  const dayNames = Array.from({ length: ex.days || 7 }, (_, d) =>
    d < 7 ? week[d] : `${week[d % 7]} ${Math.floor(d / 7) + 1}`);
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
  orientTagCharts($('#welcome-chart'));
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
