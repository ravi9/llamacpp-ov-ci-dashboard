// Dashboard view: reads data/upstream.json written by scripts/0-ov-ci-dashboard/fetch_upstream.py.
// Loaded before app.js; its helpers ($, esc, icon, badge, KINDS, ...) are used only at call time.
const UP_DAYS = 90;                          // days in the daily charts
const UP_COMMIT_DAYS = 2;                    // days in the commit grid
const UP_FAILS = 15;                         // rows in the failed runs table
const UP_WINDOWS = [7, 30, 90];              // days, rows of the summary tables
const UP_STACK = ['fail', 'cancel', 'pass']; // bottom to top in a daily column
const UP_STALE_HOURS = 36;                   // the collector runs daily

// Set by init: { generated_at, runs }, runs newest first, each with t (ms) and kind.
let upstream = null;

const upRunUrl = (r) => `https://github.com/${UPSTREAM}/actions/runs/${r.id}`;
const upJobUrl = (r, j) => `${upRunUrl(r)}/job/${j.id}`;
const upActionsUrl = (w, query) => `https://github.com/${UPSTREAM}/actions/workflows/${w.file}?query=${encodeURIComponent(query)}`;

// action_required: a pull request run that waits for a maintainer to approve it. No job ran.
function upKind(conclusion, status) {
  if (status && status !== 'completed') return 'running';
  if (conclusion === 'action_required') return 'wait';
  return kindOf(conclusion);
}

function upPrepare(data) {
  if (!data || !Array.isArray(data.runs)) return null;
  for (const r of data.runs) {
    r.t = Date.parse(r.created_at);
    r.kind = upKind(r.conclusion, r.status);
  }
  data.runs.sort((a, b) => b.t - a.t);
  return data;
}

// "Dec 13 - Dec 15" in Pacific time. The year is added only when the range crosses a new year.
function upRangeText(since, until) {
  const year = new Date(since).getUTCFullYear() !== new Date(until).getUTCFullYear() ? { year: 'numeric' } : {};
  const fmt = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year, timeZone: TZ });
  return `${fmt(since)} - ${fmt(until)}`;
}
// Every "last N days" window ends when the data was read, not when the page is opened.
const upNow = () => Date.parse(upstream.generated_at);
function upWindow(days) {
  const until = upNow();
  const since = until - days * 86400000;
  return { since, until, days, text: upRangeText(since, until) };
}

function upCounts(kinds) {
  const c = { pass: 0, fail: 0, cancel: 0, skip: 0, wait: 0, running: 0, none: 0 };
  for (const k of kinds) c[k]++;
  return c;
}
// Pass rate over runs that gave a result: cancelled, skipped and waiting runs are left out.
const upRate = (c) => (c.pass + c.fail ? `${Math.round((c.pass / (c.pass + c.fail)) * 100)}%` : '-');
const upDot = (k) => `<span class="inline-block w-2 h-2 rounded-full shrink-0 ${KINDS[k].dot}"></span>`;

function upLegend(kinds) {
  return `<div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
    ${kinds.map((k) => `<span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded-sm ${KINDS[k].dot}"></span>${KINDS[k].label}</span>`).join('')}
  </div>`;
}

// Rows: last 7 / 30 / 90 days. Columns: run counts per result and the pass rate.
function upWindowTable(runs, withWait) {
  const cols = ['pass', 'fail', 'cancel'].concat(withWait ? ['wait'] : []);
  const rows = UP_WINDOWS.map((d) => {
    const win = upWindow(d);
    const c = upCounts(runs.filter((r) => r.t >= win.since).map((r) => r.kind));
    return `<tr class="border-t border-slate-100 dark:border-slate-700">
      <th scope="row" class="py-1.5 pr-3 text-left font-normal whitespace-nowrap"><span class="text-slate-700 dark:text-slate-200">Last ${d} days</span> <span class="ml-1 text-xs text-slate-500 dark:text-slate-400">${win.text}</span></th>
      ${cols.map((k) => `<td class="py-1.5 px-3 text-right">${c[k]}</td>`).join('')}
      <td class="py-1.5 pl-3 text-right font-semibold text-slate-800 dark:text-slate-100">${upRate(c)}</td>
    </tr>`;
  }).join('');
  return `<div class="overflow-x-auto"><table class="text-sm">
    <thead><tr class="text-xs text-slate-500 dark:text-slate-400">
      <th class="py-1.5 pr-3"></th>
      ${cols.map((k) => `<th scope="col" class="py-1.5 px-3 text-right font-medium whitespace-nowrap">${upDot(k)} ${KINDS[k].label}</th>`).join('')}
      <th scope="col" class="py-1.5 pl-3 text-right font-medium whitespace-nowrap">pass rate</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

// Last n calendar days (Pacific time), oldest first, with the result counts of the items on each day.
function upDays(items, n = UP_DAYS) {
  const byDay = new Map();
  for (const it of items) {
    const k = dayKey(it.t);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(it.kind);
  }
  const days = [];
  const now = upNow();
  for (let i = n - 1; i >= 0; i--) {
    const key = dayKey(now - i * 86400000);
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    days.push({
      key,
      label: date.toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }),
      month: date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
      counts: upCounts(byDay.get(key) || []),
    });
  }
  return days;
}
const upTotal = (c) => UP_STACK.reduce((s, k) => s + c[k], 0);

// One column per day, split by the share of failed / cancelled / passed runs. Month labels below.
function upDailyChart(days) {
  const cols = days.map((d) => {
    const total = upTotal(d.counts);
    const tip = total
      ? `${d.label}\n${total} run${total === 1 ? '' : 's'}, ${upRate(d.counts)} pass\n${UP_STACK.filter((k) => d.counts[k]).map((k) => `${d.counts[k]} ${KINDS[k].label}`).join(', ')}`
      : `${d.label}\nno runs`;
    const segs = total
      ? UP_STACK.filter((k) => d.counts[k]).map((k) => `<span class="w-full min-h-[2px] ${KINDS[k].dot}" style="flex: ${d.counts[k]} 1 0"></span>`).join('')
      : `<span class="w-full h-0.5 bg-slate-200 dark:bg-slate-700"></span>`;
    return `<div class="h-10 flex flex-col-reverse gap-0.5 rounded-sm overflow-hidden hover:opacity-70" data-tip="${esc(tip)}">${segs}</div>`;
  }).join('');
  const months = [];
  for (const d of days) {
    const last = months[months.length - 1];
    if (last && last.month === d.month) last.n++;
    else months.push({ month: d.month, n: 1 });
  }
  const labels = months.map((m, i) => `<div class="mt-1 text-[10px] leading-4 text-slate-500 dark:text-slate-400 whitespace-nowrap overflow-hidden ${i ? 'border-l border-slate-200 dark:border-slate-600 pl-1' : ''}" style="grid-column: span ${m.n}">${m.n >= 7 ? m.month : ''}</div>`).join('');
  return `<div class="overflow-x-auto"><div class="grid gap-x-0.5 min-w-[640px]" style="grid-template-columns: repeat(${days.length}, minmax(0, 1fr))">${cols}${labels}</div></div>`;
}

// Same numbers as the chart, for keyboard and screen reader users. Days without runs are left out.
function upDailyTable(days) {
  const rows = days.filter((d) => upTotal(d.counts)).reverse().map((d) => `<tr class="border-t border-slate-100 dark:border-slate-700">
    <th scope="row" class="py-1 pr-4 text-left font-normal whitespace-nowrap">${d.label}</th>
    ${['pass', 'fail', 'cancel'].map((k) => `<td class="py-1 px-3 text-right">${d.counts[k]}</td>`).join('')}
    <td class="py-1 pl-3 text-right">${upRate(d.counts)}</td>
  </tr>`).join('');
  return `<details class="mt-1 text-xs text-slate-600 dark:text-slate-300">
    <summary class="cursor-pointer text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400">Table view</summary>
    <div class="mt-2 max-h-64 overflow-y-auto"><table>
      <thead><tr class="text-slate-500 dark:text-slate-400"><th scope="col" class="py-1 pr-4 text-left font-medium">Day</th>
        ${['pass', 'fail', 'cancel'].map((k) => `<th scope="col" class="py-1 px-3 text-right font-medium">${KINDS[k].label}</th>`).join('')}
        <th scope="col" class="py-1 pl-3 text-right font-medium">pass rate</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </details>`;
}

// Title line, daily chart and table view for one series of { t, kind } items.
function upDailyBlock(title, hint, items) {
  const days = upDays(items);
  const c = upCounts([]);
  for (const d of days) for (const k of UP_STACK) c[k] += d.counts[k];
  const total = upTotal(c);
  return `<div class="mt-4">
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 mb-1.5">
      <div class="text-sm font-medium text-slate-700 dark:text-slate-200" title="${esc(hint)}">${esc(title)}</div>
      <div class="text-xs text-slate-500 dark:text-slate-400">${total ? `${upRate(c)} pass, ${total} runs in ${UP_DAYS} days` : `no runs in ${UP_DAYS} days`}</div>
    </div>
    ${upDailyChart(days)}
    ${upDailyTable(days)}
  </div>`;
}

// Newest unbroken series of passed or failed runs. Cancelled and skipped runs do not break it.
function upStreak(done) {
  const sig = done.filter((r) => r.kind === 'pass' || r.kind === 'fail');
  if (!sig.length) return null;
  let n = 1;
  while (n < sig.length && sig[n].kind === sig[0].kind) n++;
  return { kind: sig[0].kind, n, since: sig[n - 1], all: n === sig.length };
}

function upCommitLink(sha) {
  return `<a class="${LINK} font-mono" target="_blank" rel="noopener" href="https://github.com/${UPSTREAM}/commit/${esc(sha)}">${esc(sha.slice(0, 7))}</a>`;
}

// master: current state, streak, summary table and one daily chart per job.
function upMasterCard(w, runs) {
  const done = runs.filter((r) => r.status === 'completed');
  const running = runs.length - done.length;
  const latest = done[0];
  const streak = upStreak(done);
  let streakText = '';
  if (streak) {
    const verb = streak.kind === 'pass' ? 'Passing' : 'Failing';
    const span = streak.all ? `all ${streak.n} runs on record` : `the last ${streak.n} run${streak.n === 1 ? '' : 's'}`;
    streakText = `<span class="font-medium ${KINDS[streak.kind].text}">${verb}</span> for ${span}, since ${fmtDate(streak.since.created_at)} (commit ${upCommitLink(streak.since.sha)})`;
  }

  // One chart per job. Runs whose jobs are not fetched yet are left out and counted in a note.
  // Jobs that are not in the newest run were removed from the workflow: they get no chart.
  const current = ((done.find((r) => r.jobs) || {}).jobs || []).map((j) => j.name);
  const byJob = new Map();
  let noJobs = 0;
  for (const r of done) {
    if (!r.jobs) { noJobs++; continue; }
    for (const j of r.jobs) {
      if (!byJob.has(j.name)) byJob.set(j.name, []);
      byJob.get(j.name).push({ t: r.t, kind: upKind(j.conclusion) });
    }
  }
  const charts = [...byJob].filter(([name, items]) => current.includes(name) && items.some((it) => UP_STACK.includes(it.kind)))
    .map(([name, items]) => upDailyBlock(name, `${w.name} / ${name}`, items)).join('');

  const border = latest ? { pass: 'border-l-emerald-500', fail: 'border-l-red-500', cancel: 'border-l-amber-500', skip: 'border-l-slate-400' }[latest.kind] : 'border-l-slate-300 dark:border-l-slate-600';
  return $(`<div class="${CARD} border-l-4 ${border} p-4 sm:p-5">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <a class="${LINK} font-semibold" target="_blank" rel="noopener" href="${upActionsUrl(w, 'branch:master')}">${esc(w.name)}</a>
        <div class="text-xs text-slate-500 dark:text-slate-400">${w.file}${running ? ` - ${running} run${running === 1 ? '' : 's'} in progress` : ''}</div>
      </div>
      ${latest ? `<a class="hover:opacity-80 shrink-0" target="_blank" rel="noopener" title="Latest finished upstream master run" href="${upRunUrl(latest)}">${badge(latest.conclusion)}</a>` : badge(null)}
    </div>
    ${streakText ? `<p class="mt-2 text-sm text-slate-600 dark:text-slate-300">${streakText}</p>` : ''}
    ${runs.length ? `<div class="mt-3">${upWindowTable(done, false)}</div>${charts}` : `<p class="mt-3 text-sm text-slate-400">No upstream master runs recorded yet.</p>`}
    ${noJobs ? `<p class="mt-3 text-xs text-slate-500 dark:text-slate-400">${noJobs} run${noJobs === 1 ? ' has' : 's have'} no job results yet; the daily charts leave them out.</p>` : ''}
  </div>`);
}

const UP_CHIP = 'ml-1 align-middle whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset bg-indigo-50 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-500/30';

// Result of one job in one run: display kind, where a click goes, and the job when its results are known.
function upJobCell(run, jobName) {
  if (!run) return { kind: 'none' };
  if (run.status !== 'completed') return { kind: 'running', url: upRunUrl(run) };
  if (!run.jobs) return { kind: run.kind, url: upRunUrl(run) };
  const j = run.jobs.find((x) => x.name === jobName);
  return j ? { kind: upKind(j.conclusion), url: upJobUrl(run, j), job: j } : { kind: 'none' };
}

// 45s, 32m 13s, 9h 9m
function upDur(secs) {
  if (secs == null) return '-';
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
}
const upAvg = (values) => (values.length ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : null);
const upRunnerText = (j) => (j.runner ? `${j.runner}${j.labels && j.labels.length ? ` (${j.labels.join(', ')})` : ''}` : '');

// Grid: one row per job, one column per master commit, newest on the right. Day labels on top.
// Below it, one line per job: the machine it runs on and the average run and queue time of its passed jobs.
function upCommitStrip(master, win) {
  const wrap = $(`<div class="${CARD} p-4 sm:p-5"></div>`);
  const groups = new Map();
  for (const r of master) {
    if (!groups.has(r.sha)) groups.set(r.sha, { sha: r.sha, title: r.title, t: r.t, runs: {} });
    const g = groups.get(r.sha);
    g.runs[r.wf] ??= r; // newest run of each workflow on this commit
  }
  const commits = [...groups.values()].filter((g) => g.t >= win.since).reverse();
  if (!commits.length) {
    wrap.append($(`<p class="text-sm text-slate-400">No upstream master runs in the last ${win.days} days (${win.text}).</p>`));
    return wrap;
  }

  // Jobs seen in the shown commits; a workflow without fetched jobs gets one row for the whole run.
  const rows = [];
  for (const w of WORKFLOWS) {
    const names = [];
    for (const c of commits) for (const j of (c.runs[w.file] && c.runs[w.file].jobs) || []) if (!names.includes(j.name)) names.push(j.name);
    if (names.length) for (const name of names) rows.push({ w, name, label: name });
    else if (commits.some((c) => c.runs[w.file])) rows.push({ w, name: null, label: w.short });
  }

  const STICKY = 'sticky left-0 z-10 bg-white dark:bg-slate-800';
  const dayOf = (c) => new Date(c.t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ });
  const spans = [];
  for (const c of commits) {
    const last = spans[spans.length - 1];
    if (last && last.day === dayOf(c)) last.n++;
    else spans.push({ day: dayOf(c), n: 1 });
  }
  let html = `<div class="${STICKY} self-stretch"></div>`;
  html += spans.map((s, i) => `<div class="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap overflow-hidden ${i ? 'border-l border-slate-200 dark:border-slate-600 pl-1' : ''}" style="grid-column: span ${s.n}">${s.n >= 4 ? s.day : ''}</div>`).join('');
  for (const row of rows) {
    html += `<div class="${STICKY} self-stretch flex items-center text-sm truncate pr-3 text-slate-700 dark:text-slate-200" title="${esc(`${row.w.name} / ${row.label}`)}">${esc(row.label)}</div>`;
    row.jobs = []; // passed jobs of this row, for the averages
    row.failed = 0;
    html += commits.map((c) => {
      const run = c.runs[row.w.file];
      const cell = upJobCell(run, row.name);
      let tip = `${c.sha.slice(0, 7)} ${c.title}\n${fmtDate(c.t)}\n${row.label}: ${run ? KINDS[cell.kind].label : 'not run on this commit'}`;
      if (cell.kind === 'fail') row.failed++;
      const j = cell.job;
      if (j && j.secs != null) {
        tip += `\nRun time: ${upDur(j.secs)}, after ${upDur(j.wait)} in the queue`;
        if (j.runner) tip += `\nRunner: ${upRunnerText(j)}`;
        if (cell.kind === 'pass') row.jobs.push(j);
      }
      const cls = `block w-full h-6 rounded-sm ${KINDS[cell.kind].cell}`;
      return cell.url
        ? `<a class="${cls}" target="_blank" rel="noopener" data-tip="${esc(tip)}" aria-label="${esc(tip)}" href="${cell.url}"></a>`
        : `<span class="${cls}" data-tip="${esc(tip)}"></span>`;
    }).join('');
  }
  wrap.append($(`<div class="mb-3">${upLegend(['pass', 'fail', 'cancel', 'skip', 'running', 'none'])}</div>`));
  // Cells shrink down to 8px to fit the card; past that the grid scrolls.
  const scroller = $(`<div class="overflow-x-auto"><div class="grid items-center gap-x-0.5 gap-y-1" style="grid-template-columns: 10.5rem repeat(${commits.length}, minmax(8px, 13px))">${html}</div></div>`);
  wrap.append(scroller);

  const tr = rows.map((row) => {
    const runners = [...new Set(row.jobs.map((j) => j.runner).filter(Boolean))];
    const labels = [...new Set(row.jobs.flatMap((j) => j.labels || []))];
    return `<tr class="border-t border-slate-100 dark:border-slate-700 align-top">
      <th scope="row" class="py-1.5 pr-4 text-left font-normal text-slate-700 dark:text-slate-200 whitespace-nowrap">${esc(row.label)}</th>
      <td class="py-1.5 px-4">${runners.length ? esc(runners.join(', ')) : '-'}</td>
      <td class="py-1.5 px-4">${labels.length ? esc(labels.join(', ')) : '-'}</td>
      <td class="py-1.5 px-4 text-right font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">${upDur(upAvg(row.jobs.map((j) => j.secs)))}</td>
      <td class="py-1.5 px-4 text-right whitespace-nowrap">${upDur(upAvg(row.jobs.filter((j) => j.wait != null).map((j) => j.wait)))}</td>
      <td class="py-1.5 px-4 text-right">${row.jobs.length}</td>
      <td class="py-1.5 pl-4 text-right">${row.failed}</td>
    </tr>`;
  }).join('');
  wrap.append($(`<div class="mt-5 border-t border-slate-100 dark:border-slate-700 pt-4">
    <div class="mb-1 text-sm font-semibold text-slate-800 dark:text-slate-100">Run time and job counts <span class="${UP_CHIP}">last ${win.days} days</span></div>
    <div class="mb-2 text-xs text-slate-500 dark:text-slate-400">${win.text}, upstream master only. Averages are over the passed jobs (green cells above).</div>
    <div class="overflow-x-auto"><table class="text-sm text-slate-600 dark:text-slate-300">
      <thead><tr class="text-xs text-slate-500 dark:text-slate-400 align-bottom">
        <th scope="col" class="py-1.5 pr-4 text-left font-medium">Job</th>
        <th scope="col" class="py-1.5 px-4 text-left font-medium">CI machine (runner)</th>
        <th scope="col" class="py-1.5 px-4 text-left font-medium">Runner labels</th>
        <th scope="col" class="py-1.5 px-4 text-right font-medium whitespace-nowrap" title="Average time on the runner, over the passed jobs of the last ${win.days} days">Avg run time<br>(passed jobs) (${win.days} days)</th>
        <th scope="col" class="py-1.5 px-4 text-right font-medium whitespace-nowrap" title="Average time between a passed job being created and a runner starting it, last ${win.days} days">Avg queue time<br>(passed jobs) (${win.days} days)</th>
        <th scope="col" class="py-1.5 px-4 text-right font-medium whitespace-nowrap" title="Green cells in the grid above">Passed jobs<br>(${win.days} days)</th>
        <th scope="col" class="py-1.5 pl-4 text-right font-medium whitespace-nowrap" title="Red cells in the grid above">Failed jobs<br>(${win.days} days)</th>
      </tr></thead>
      <tbody>${tr}</tbody>
    </table></div>
  </div>`));
  // Start scrolled to the newest commit when the grid is wider than the screen.
  requestAnimationFrame(() => { scroller.scrollLeft = scroller.scrollWidth; });
  return wrap;
}

function upFailTable(master) {
  const fails = master.filter((r) => r.kind === 'fail').slice(0, UP_FAILS);
  if (!fails.length) return $(`<div class="${CARD} p-5 text-sm text-slate-500 dark:text-slate-400">No failed upstream master runs in the last ${UP_DAYS} days.</div>`);
  const tr = fails.map((r) => {
    const w = WORKFLOWS.find((x) => x.file === r.wf);
    const failed = (r.jobs || []).filter((j) => upKind(j.conclusion) === 'fail');
    const jobs = failed.length
      ? failed.map((j) => jobBadge({ name: j.name, conclusion: j.conclusion, html_url: upJobUrl(r, j) })).join('')
      : badge(r.conclusion);
    return `<tr class="border-t border-slate-100 dark:border-slate-700 align-top">
      <td class="py-2.5 pl-4 pr-3 whitespace-nowrap text-slate-600 dark:text-slate-300">${fmtDate(r.created_at)}</td>
      <td class="py-2.5 px-3 whitespace-nowrap">${esc(w.short)}</td>
      <td class="py-2.5 px-3"><div class="flex flex-wrap gap-1 whitespace-nowrap">${jobs}</div></td>
      <td class="py-2.5 px-3">${upCommitLink(r.sha)} <span class="text-slate-600 dark:text-slate-300">${esc(r.title)}</span></td>
      <td class="py-2.5 pl-3 pr-4 text-xs leading-6"><a class="${LINK} whitespace-nowrap" target="_blank" rel="noopener" href="${upRunUrl(r)}">view run ${icon('external', 'w-3 h-3')}</a></td>
    </tr>`;
  }).join('');
  return $(`<details class="${CARD}">
    <summary class="cursor-pointer px-4 py-3 text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300">Last ${fails.length} failed upstream master run${fails.length === 1 ? '' : 's'}: ${upRangeText(fails[fails.length - 1].t, fails[0].t)}</summary>
    <div class="overflow-x-auto border-t border-slate-100 dark:border-slate-700"><table class="w-full min-w-[760px] text-sm">
      <thead><tr class="text-xs uppercase tracking-wide text-slate-400 text-left">
        <th class="py-2.5 pl-4 pr-3">Date</th><th class="py-2.5 px-3">Workflow</th><th class="py-2.5 px-3">Failed jobs</th><th class="py-2.5 px-3">Commit</th><th class="py-2.5 pl-3 pr-4">CI Logs</th>
      </tr></thead>
      <tbody>${tr}</tbody>
    </table></div>
  </details>`);
}

// Pull requests and other branches: run-level summary only.
function upOtherCard(w, runs) {
  const done = runs.filter((r) => r.status === 'completed');
  return $(`<div class="${CARD} p-4 sm:p-5">
    <a class="${LINK} font-semibold" target="_blank" rel="noopener" href="${upActionsUrl(w, 'event:pull_request')}">${esc(w.name)}</a>
    <div class="text-xs text-slate-500 dark:text-slate-400">${w.file}</div>
    ${runs.length
      ? `<div class="mt-3">${upWindowTable(done, true)}</div>${upDailyBlock('All jobs, per run', `${w.name}: result of the whole run`, done)}`
      : `<p class="mt-3 text-sm text-slate-400">No runs recorded yet.</p>`}
  </div>`);
}

function upBanner() {
  const at = upstream.generated_at;
  const stale = Date.now() - Date.parse(at) > UP_STALE_HOURS * 3600000;
  return $(`<div class="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 px-4 py-2 text-sm">
    <span class="inline-block w-2 h-2 rounded-full ${stale ? 'bg-amber-500' : 'bg-emerald-500'}"></span>
    Upstream data read: <span class="font-semibold text-slate-800 dark:text-slate-100">${fmtDate(at)}</span>
    <span class="text-slate-400">- ${stale ? 'Older than expected, the daily update may have failed' : 'Updated daily at 5 AM PST'}</span>
  </div>`);
}

function renderUpstream(panel) {
  const wfLink = (w) => `<a class="${LINK}" target="_blank" rel="noopener" href="https://github.com/${UPSTREAM}/actions/workflows/${w.file}">${w.file}</a>`;
  const intro = $(`<div class="mb-4">
    <p class="text-slate-500 dark:text-slate-300 mb-1">
      Results of the OpenVINO CI workflows (${WORKFLOWS.map(wfLink).join(', ')}) that
      <a class="${LINK}" target="_blank" rel="noopener" href="https://github.com/${UPSTREAM}/actions">${UPSTREAM}</a> runs on master and on pull requests, read from the GitHub API.
    </p>
    <p class="text-xs text-slate-500 dark:text-slate-400">Tip: Hard-refresh (Ctrl/Cmd+Shift+R) if data looks stale.</p>
  </div>`);
  if (!upstream) {
    panel.append(intro, $(`<div class="${CARD} p-5 text-sm text-slate-500 dark:text-slate-400">No upstream data recorded yet.</div>`));
    return;
  }
  const sep = '<span class="text-slate-300 dark:text-slate-600" aria-hidden="true">|</span>';
  const link = 'inline-flex items-center gap-1.5 font-medium text-indigo-500 dark:text-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:underline';
  const nav = $(`<nav aria-label="Sections" class="mb-6 flex flex-wrap justify-center items-center gap-x-2 gap-y-1 rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-2 text-sm w-full">
    <a class="${link}" href="#commits">${icon('grid', 'w-4 h-4')} master: Last ${UP_COMMIT_DAYS} Days</a>
    ${sep}
    <a class="${link}" href="#master">${icon('activity', 'w-4 h-4')} master: Last ${UP_DAYS} Days</a>
    ${sep}
    <a class="${link}" href="#failures">${icon('list', 'w-4 h-4')} master: Failed Runs</a>
    ${sep}
    <a class="${link}" href="#others">${icon('branch', 'w-4 h-4')} Pull Requests</a>
  </nav>`);
  panel.append(upBanner(), intro, nav);

  const master = upstream.runs.filter((r) => r.master);
  const others = upstream.runs.filter((r) => !r.master);
  const stack = (cards) => { const d = $(`<div class="grid grid-cols-1 gap-3 sm:gap-4"></div>`); d.append(...cards); return d; };
  const rule = 'Pass rate = passed / (passed + failed).';

  // "master" is always the master branch of the upstream repository.
  const up = `<a class="${LINK}" target="_blank" rel="noopener" href="https://github.com/${UPSTREAM}/commits/master">${UPSTREAM} master</a>`;
  const win = upWindow(UP_COMMIT_DAYS);
  const all = upWindow(UP_DAYS);
  const lead = (w) => `<span class="font-semibold text-slate-700 dark:text-slate-200">Last ${w.days} days: ${w.text}.</span>`;
  panel.append(section('grid', `Recent Upstream master Commits <span class="${UP_CHIP}">last ${win.days} days</span>`,
    `${lead(win)} Every commit on ${up} with an OpenVINO CI run, newest on the right. Hover a cell for run time and runner, click it to open the job log.`, 'commits'), upCommitStrip(master, win));

  panel.append(section('activity', `Upstream master: Daily Results <span class="${UP_CHIP}">last ${UP_DAYS} days</span>`,
    `${lead(all)} OpenVINO CI runs on pushes to ${up}. One column per day, split by the share of failed, cancelled and passed runs. ${rule}`, 'master'));
  panel.append($(`<div class="mb-3">${upLegend(UP_STACK)}</div>`));
  panel.append(stack(WORKFLOWS.map((w) => upMasterCard(w, master.filter((r) => r.wf === w.file)))));

  panel.append(section('list', `Upstream master: Failed Runs <span class="${UP_CHIP}">newest ${UP_FAILS} in ${UP_DAYS} days</span>`,
    `${lead(all)} The newest ${UP_FAILS} failed OpenVINO CI runs on ${up}, with the failing jobs. Click the line below to open the table.`, 'failures'), upFailTable(master));

  panel.append(section('branch', `Upstream Pull Requests and Other Branches <span class="${UP_CHIP}">last ${UP_DAYS} days</span>`,
    `${lead(all)} Every OpenVINO CI run in ${UPSTREAM} that is not a push to master. Runs that wait for a maintainer to approve them did not start and are not in the charts. ${rule}`, 'others'));
  panel.append($(`<div class="mb-3">${upLegend(UP_STACK)}</div>`));
  panel.append(stack(WORKFLOWS.map((w) => upOtherCard(w, others.filter((r) => r.wf === w.file)))));
}

// One shared tooltip for every [data-tip] element, on hover and on keyboard focus.
function upTooltipInit() {
  const tip = $(`<div role="tooltip" class="pointer-events-none fixed z-50 hidden max-w-xs whitespace-pre-line rounded-md bg-slate-900 dark:bg-slate-100 px-2.5 py-1.5 text-xs text-white dark:text-slate-900 shadow-lg"></div>`);
  document.body.append(tip);
  const hide = () => tip.classList.add('hidden');
  const show = (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el) return hide();
    tip.textContent = el.dataset.tip;
    tip.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.left + r.width / 2 - tip.offsetWidth / 2, window.innerWidth - tip.offsetWidth - 8));
    const above = r.top - tip.offsetHeight - 6;
    tip.style.left = `${x}px`;
    tip.style.top = `${above < 8 ? r.bottom + 6 : above}px`;
  };
  document.addEventListener('mouseover', show);
  document.addEventListener('focusin', show);
  document.addEventListener('focusout', hide);
  document.addEventListener('scroll', hide, true);
}
