// Static dashboard: shared helpers and the page shell. The view itself is in upstream.js,
// which reads data/upstream.json written by scripts/0-ov-ci-dashboard/fetch_upstream.py.
const UPSTREAM = 'ggml-org/llama.cpp';

const WORKFLOWS = [
  { name: 'CI (openvino)', short: 'CI (openvino)', file: 'build-openvino.yml' },
  { name: 'CI (self-hosted OpenVINO backend)', short: 'CI (self-hosted)', file: 'ci-self-hosted-openvino.yml' },
];

// Conclusion -> display kind. Unknown conclusions fall back to 'fail' so nothing broken looks green.
const KIND_OF = {
  success: 'pass',
  failure: 'fail', timed_out: 'fail', startup_failure: 'fail', action_required: 'fail',
  cancelled: 'cancel',
  skipped: 'skip', neutral: 'skip',
};
const KINDS = {
  pass:   { label: 'pass',      dot: 'bg-emerald-500', cell: 'bg-emerald-500 hover:bg-emerald-400', text: 'text-emerald-600 dark:text-emerald-400',
            badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-500/30' },
  fail:   { label: 'fail',      dot: 'bg-red-500',     cell: 'bg-red-500 hover:bg-red-400',         text: 'text-red-600 dark:text-red-400',
            badge: 'bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-400 dark:ring-red-500/30' },
  cancel: { label: 'cancelled', dot: 'bg-amber-500',   cell: 'bg-amber-500 hover:bg-amber-400',     text: 'text-amber-600 dark:text-amber-400',
            badge: 'bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-400 dark:ring-amber-500/30' },
  skip:   { label: 'skipped',   dot: 'bg-slate-400',   cell: 'bg-slate-400 hover:bg-slate-300',     text: 'text-slate-500 dark:text-slate-400',
            badge: 'bg-slate-100 text-slate-600 ring-slate-500/20 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-500/30' },
  none:   { label: 'no data',   dot: 'bg-slate-300 dark:bg-slate-600', cell: 'bg-slate-200 dark:bg-slate-700', text: 'text-slate-400',
            badge: 'bg-slate-100 text-slate-500 ring-slate-500/20 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-600/40' },
  running: { label: 'in progress', dot: 'bg-sky-500', cell: 'bg-sky-500 hover:bg-sky-400', text: 'text-sky-600 dark:text-sky-400',
            badge: 'bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-500/10 dark:text-sky-400 dark:ring-sky-500/30' },
  wait:   { label: 'awaiting approval', dot: 'bg-slate-400', cell: 'bg-slate-400 hover:bg-slate-300', text: 'text-slate-500 dark:text-slate-400',
            badge: 'bg-slate-100 text-slate-600 ring-slate-500/20 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-500/30' },
};
const kindOf = (conclusion) => (conclusion == null ? 'none' : KIND_OF[conclusion] || 'fail');

const LINK = 'text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:underline';
const CARD = 'rounded-xl bg-white dark:bg-slate-800 shadow-sm border border-slate-100 dark:border-slate-700';

// Lucide-style inline SVG icons, currentColor stroke.
const ICON_PATHS = {
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  branch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
};
const icon = (name, cls = 'w-5 h-5') => `<svg class="${cls} inline-block shrink-0 -mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;

const $ = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstChild; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loadJSON(path, fallback) {
  try {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) return fallback;
    return await res.json();
  } catch (e) {
    return fallback;
  }
}

const TZ = 'America/Los_Angeles';
// YYYY-MM-DD of a timestamp in Pacific time, matching the dates shown elsewhere on the page.
const dayKey = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });

function fmtDate(iso, withTime = true) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '-';
  const opts = { year: 'numeric', month: 'short', day: 'numeric', timeZone: TZ };
  if (withTime) Object.assign(opts, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return d.toLocaleString('en-US', opts);
}

function badge(conclusion, text) {
  const k = KINDS[kindOf(conclusion)];
  return `<span class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${k.badge}">
    <span class="w-1.5 h-1.5 rounded-full ${k.dot}"></span>${esc(text || k.label)}</span>`;
}

// Per-job badge; links to the job log when there is a URL.
function jobBadge(job) {
  const b = badge(job.conclusion, job.name);
  const title = `${job.name}: ${job.conclusion || job.status || 'unknown'}`;
  return job.html_url
    ? `<a class="hover:opacity-80" target="_blank" rel="noopener" title="${esc(title)}" href="${esc(job.html_url)}">${b}</a>`
    : `<span title="${esc(title)}">${b}</span>`;
}

function section(iconName, title, hint, id) {
  return $(`<div class="mb-3 mt-10 scroll-mt-6" id="${id}">
    <h2 class="text-lg font-bold text-slate-800 dark:text-slate-100">${icon(iconName)} <span class="align-middle">${title}</span></h2>
    ${hint ? `<p class="text-sm text-slate-500 dark:text-slate-400">${hint}</p>` : ''}
  </div>`);
}

function themeToggle() {
  const btn = $(`<button type="button" class="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-600 dark:text-slate-200 hover:border-indigo-300 dark:hover:border-indigo-400"></button>`);
  const paint = () => {
    const dark = document.documentElement.classList.contains('dark');
    btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    btn.innerHTML = dark ? `${icon('sun', 'w-4 h-4')} <span>Light</span>` : `${icon('moon', 'w-4 h-4')} <span>Dark</span>`;
  };
  btn.onclick = () => {
    const dark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch (e) {}
    paint();
  };
  paint();
  return btn;
}

function render() {
  const app = document.getElementById('app');
  app.innerHTML = '';
  const titleRow = $(`<div class="flex items-start justify-between gap-3 mb-2"></div>`);
  titleRow.append(
    $(`<h1 class="text-3xl sm:text-4xl font-bold text-slate-800 dark:text-slate-100">llama.cpp OpenVINO Backend CI Status Dashboard</h1>`),
    themeToggle(),
  );
  app.append(titleRow);
  renderUpstream(app);
}

(async function init() {
  upstream = upPrepare(await loadJSON('data/upstream.json', null));
  upTooltipInit();
  render();
})();
