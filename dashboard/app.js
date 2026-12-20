import {atlasHierarchy} from './hierarchy.js';
import {PAGE_SIZE, escapeHTML as esc, safeURL, selectRows, formatValue, boardFreshness, otherMatches, valueFrontier, spotlightPicks, reconcileSubscriptions, selectSubscriptionModels, formatAllowanceSummary, formatCapToken, resolveProviderPlan, modelPlanEconomics, subscriptionFrontier, subscriptionSpotlightPicks} from './model.js';

const $ = selector => document.querySelector(selector);
const state = {data: null, board: '', page: 0, expanded: null, rawSubs: null, subs: null, subProvider: 'opencode_go', subPlan: {}, subAxis: 'tasks', subExpanded: null};
const friendlyDate = date => date ? new Date(date.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', {day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC'}) : null;
const link = (url, text) => safeURL(url) ? `<a href="${esc(safeURL(url))}" target="_blank" rel="noopener">${esc(text)} ↗</a>` : esc(text);

const DEFAULT_TAGLINE = 'One fair ranking from three independent evaluators, with the price of each task beside it.';
const SUBS_TAGLINE = 'AA cost per task against each plan’s USD quota and Atlas intelligence — how many real tasks your subscription buys.';

function changeBoard(id, keepQuery = true) {
  const isSubs = id === 'subscriptions' && Boolean(state.subs || state.rawSubs);
  if (!isSubs && !state.data?.boards?.[id]) return;
  state.board = id; state.page = 0; state.expanded = null;
  if (!keepQuery && $('#search')) $('#search').value = '';
  const url = new URL(location.href); url.searchParams.set('board', id); history.replaceState({}, '', url);
  renderBoard();
}

function renderTabs() {
  const entries = Object.entries(state.data.boards);
  const buttons = entries.filter(([, b]) => b.derived).map(([id, b]) =>
    `<button type="button" data-board="${esc(id)}" aria-pressed="${id === state.board}">${esc(b.label)} <small>${b.n_scored}</small></button>`);
  if (state.subs?.providers) {
    const providerCount = Object.keys(state.subs.providers).length;
    buttons.push(`<button type="button" data-board="subscriptions" aria-pressed="${state.board === 'subscriptions'}">Subscriptions <small>${providerCount}</small></button>`);
  }
  const options = entries.filter(([, b]) => !b.derived).map(([id, b]) =>
    `<option value="${esc(id)}" ${state.board === id ? 'selected' : ''}>${esc(b.label)}</option>`);
  $('#board-tabs').innerHTML = buttons.join('') + `<label>Original boards <select id="source-choice"><option value="">Select source…</option>${options.join('')}</select></label>`;
  $('#board-tabs').querySelectorAll('button').forEach(button => button.addEventListener('click', () => changeBoard(button.dataset.board)));
  $('#source-choice').addEventListener('change', event => { if (event.target.value) changeBoard(event.target.value); });
}

function renderBoard() {
  const subsSec = $('#subscriptions');
  if (state.board === 'subscriptions' && state.subs) {
    renderTabs();
    $('.ranking-panel').hidden = true;
    $('#board-title').textContent = 'Subscription economics & routing';
    if ($('.tagline')) $('.tagline').textContent = SUBS_TAGLINE;
    if (subsSec) {
      subsSec.hidden = false;
      subsSec.classList.add('is-primary-view');
    }
    return;
  }
  $('.ranking-panel').hidden = false;
  if ($('.tagline')) $('.tagline').textContent = DEFAULT_TAGLINE;
  if (subsSec) subsSec.classList.remove('is-primary-view');
  const board = state.data.boards[state.board];
  $('.ranking-panel').dataset.source = state.board;
  renderTabs();
  $('#board-title').textContent = board.version;
  const sourceURL = safeURL(board.url); $('#source-link').hidden = !sourceURL;
  if (sourceURL) $('#source-link').href = sourceURL;
  const status = boardFreshness(board, state.data.freshness);
  $('#freshness').innerHTML = `<span class="pill ${status !== 'available' ? 'warning' : ''}">${esc(status === 'available' ? 'SNAPSHOT AVAILABLE' : status.toUpperCase())}</span><span>Published <strong>${esc(friendlyDate(board.published_at) || 'not supplied')}</strong></span><span>Observed <strong>${esc(friendlyDate(board.observed_at) || 'not recorded')}</strong></span>${!board.published_at ? '<span class="unknown">Evaluation date unknown</span>' : ''}`;
  const warnings = (board.warnings || []).filter(message => !message.startsWith('Evaluation/publication date'));
  if (status === 'stale' || status === 'expired') warnings.unshift(`This snapshot is ${status}. It is retained for reference, not presented as a current ranking.`);
  if (board.last_fetch?.status === 'failed') warnings.push(`Refresh attempt ${board.last_fetch.attempted_at?.slice(0, 10) || 'date unknown'}: ${board.last_fetch.error}`);
  $('#warnings').innerHTML = warnings.map(message => `<p>${esc(message)}</p>`).join('');
  if (board.derived) {
    $('#freshness').innerHTML = `<span><strong>${board.n_scored}</strong> ranked · at least two evaluators</span>`;
    const alerts = board.availability.filter(item => item.status !== 'available' || item.failed);
    $('#warnings').textContent = [board.n_scored ? '' : 'No entries have current results from two model evaluators.',
      ...alerts.map(item => `${item.label}: ${item.status}${item.failed ? ' · last fetch failed' : ''}`)].filter(Boolean).join(' · ');
  }
  renderSpotlight(board);
  heatKey.hidden = !board.derived;
  heatKey.innerHTML = '<strong>Percentile</strong>' + percentileBands.map(([, label], i) =>
    `<span><i class="heat-${i}" aria-hidden="true"></i>${esc(label)}</span>`).join('');
  const key = state.board === 'terminal_bench' ? 'harness' : 'provider';
  const options = [...new Set(board.rows.map(row => row[key]).filter(Boolean))].sort();
  $('#filter-label').textContent = key === 'harness' ? 'Harness' : 'Creator';
  $('#filter').innerHTML = '<option value="">All entries</option>' + options.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
  if (state.board === 'livebench') {
    $('#filter-label').textContent = 'Weights';
    $('#filter').innerHTML = '<option value="">All entries</option><option value="open">Source-labeled open</option>';
  }
  if (board.derived) {
    $('#filter-label').textContent = 'Evidence';
    $('#filter').innerHTML = '<option value="ranked">Ranked</option><option value="">All observations</option><option value="single">One evaluator only</option>';
  }
  $('#filter').parentElement.hidden = !options.length && state.board !== 'livebench' && !board.derived;
  const sortOptions = [{key:'score', label:'Score', type:'number'}, ...(board.columns || []).filter(c => ['money','number','integer'].includes(c.type))];
  $('#sort').innerHTML = sortOptions.map(c => `<option value="${esc(c.key)}:${c.type === 'money' ? 'asc' : 'desc'}">${esc(c.label)} ${c.type === 'money' ? '↑' : '↓'}</option>`).join('');
  if (board.suites) $('#sort').innerHTML += board.suites.filter(key => !sortOptions.some(c => c.key === key)).map(key => `<option value="${key}:desc">${esc(key.replaceAll('_',' '))} · highest first</option>`).join('');
  $('#table-note').textContent = board.derived
    ? 'Tiles are each evaluator’s percentile among shared models; the Atlas score averages them after a strength offset per evaluator. A dash means no result — never a zero. Full method under Benchmark evidence.'
    : board.qualification;
  if (board.derived) {
    $('#provenance').textContent = board.description + ' ' + board.qualification + ' Terminal-Bench measures model and agent systems and has its own tab.';
  } else renderProvenance(board);
  renderRows();
}

function detailsHTML(row, board, colspan) {
  if (board.derived) {
    const evidence = row.evidence.map(({source, observations}) => {
      const b = state.data.boards[source];
      const original = observations.map(r => {
        let price = '';
        if (source === 'artificial_analysis') price = ` · ${formatValue(r.cost_per_task, 'money', 2)}/task`;
        if (source === 'livebench') price = ` · ${formatValue(r.cost_per_success, 'money', 3)}/successful task`;
        return `${esc(r.model)} · ${esc(r.score)}${esc(price)}`;
      }).join('<br>');
      return `<div data-source="${esc(source)}"><dt>${link(b.url, b.label)} · ${esc(b.version)}</dt><dd>${original}<br>Source percentile ${esc(formatValue(row[source]))}<br>Published ${esc(b.published_at || 'unknown')} · observed ${esc(b.observed_at || 'unknown')}</dd></div>`;
    });
    return `<tr class="detail-row"><td colspan="${colspan}"><dl class="detail-grid">${evidence.join('')}</dl></td></tr>`;
  }
  const cols = [
    ['Configuration', row.model], ['Source', board.label], ['Metric version', board.version],
    ['Published', friendlyDate(board.published_at) || 'Not supplied'],
    ['Observed (retrieval only)', friendlyDate(board.observed_at) || 'Not recorded'],
    ['95% interval', row.ci95 ? formatValue(row.ci95, 'interval', board.decimals) : 'Not supplied — none estimated'],
    ...board.columns.map(c => [c.label, formatValue(row[c.key], c.type, c.decimals ?? board.decimals)]),
    ...(board.suites || []).map(key => [key.replaceAll('_', ' '), formatValue(row[key])]),
  ];
  return `<tr class="detail-row"><td colspan="${colspan}"><dl class="detail-grid">${cols.map(([label,value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>${link(board.source || board.url, 'Verify at the original source')}</td></tr>`;
}

// Common, fixed bands keep the same score the same color across every evaluator and page.
const percentileBands = [[0, '<50'], [50, '50–<75'], [75, '75–<90'], [90, '90–<95'], [95, '95–100']];
// Older cached pages predate the heatmap legend.
const heatKey = $('#heat-key') || document.createElement('div');
if (!heatKey.id) {
  heatKey.id = 'heat-key';
  $('#table-container').before(heatKey);
}
const shortSources = {artificial_analysis: 'AA', arena_text: 'Arena', livebench: 'LiveBench'};
// Older cached pages predate the spotlight band.
const spotlight = $('#spotlight') || document.createElement('section');
if (!spotlight.id) {
  spotlight.id = 'spotlight';
  $('.toolbar').before(spotlight);
}
const money = value => formatValue(value, 'money', 2);

function heatBand(value) {
  let band = -1;
  if (Number.isFinite(value)) {
    const rounded = Number(value.toFixed(1));
    for (let i = 0; i < percentileBands.length && rounded >= percentileBands[i][0]; i++) band = i;
  }
  return band;
}

// Cost (log scale) against Atlas score; the frontier is every model nothing beats on both.
function valueMap(rows) {
  const {priced, frontier} = valueFrontier(rows);
  if (priced.length < 3) return '';
  const W = 560, H = 310, L = 44, R = 16, T = 34, B = 36;
  const costs = priced.map(r => r.cost_per_task), scores = priced.map(r => r.score);
  const lo = Math.log10(Math.min(...costs) / 1.3), hi = Math.log10(Math.max(...costs) * 1.3);
  const yMin = Math.max(0, Math.floor((Math.min(...scores) - 5) / 10) * 10), yMax = Math.min(100, Math.ceil((Math.max(...scores) + 2) / 10) * 10);
  const x = c => L + (Math.log10(c) - lo) / (hi - lo) * (W - L - R);
  const y = s => T + (yMax - Math.min(yMax, s)) / (yMax - yMin) * (H - T - B);
  const ticks = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50].filter(c => Math.log10(c) > lo && Math.log10(c) < hi);
  const grid = [];
  for (let s = yMin; s <= yMax; s += 10) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(s)}" y2="${y(s)}"/><text class="axis" x="${L - 6}" y="${y(s) + 4}" text-anchor="end">${s}</text>`);
  for (const c of ticks) grid.push(`<line x1="${x(c)}" x2="${x(c)}" y1="${T}" y2="${H - B}"/><text class="axis" x="${x(c)}" y="${H - B + 16}" text-anchor="middle">$${c}</text>`);
  const onFrontier = new Set(frontier.map(r => r.id));
  const dots = priced.filter(r => !onFrontier.has(r.id)).map(r =>
    `<circle class="dot" cx="${x(r.cost_per_task)}" cy="${y(r.score)}" r="4.5"><title>${esc(r.model)} · Atlas ${formatValue(r.score)} · ${money(r.cost_per_task)}/task</title></circle>`);
  const line = frontier.map(r => `${x(r.cost_per_task)},${y(r.score)}`).join(' ');
  // Name only the competitive end of the frontier, nudging labels apart so they never overlap.
  // Labels stack upward into the empty region above the frontier (nothing is cheaper and better).
  const named = frontier.filter(r => r.score >= frontier[frontier.length - 1].score - 30);
  let lastY = Infinity;
  const labels = new Map(named.map(r => { lastY = Math.min(y(r.score) - 8, lastY - 18); return [r.id, lastY]; }));
  const best = frontier.map(r => {
    const px = x(r.cost_per_task), py = y(r.score);
    const label = labels.has(r.id) ? `<text x="${px - 10}" y="${labels.get(r.id)}" text-anchor="end">${esc(r.model)} · ${money(r.cost_per_task)}</text>` : '';
    return `<g class="frontier-point"><circle cx="${px}" cy="${py}" r="${labels.has(r.id) ? 6.5 : 4.5}"><title>${esc(r.model)} · Atlas ${formatValue(r.score)} · ${money(r.cost_per_task)}/task</title></circle>${label}</g>`;
  });
  return `<figure class="value-map"><figcaption><strong>Value map</strong> · Atlas score against AA cost per task. <span class="frontier-key">Line</span> = best score at each price.</figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Atlas score against cost per task for ${priced.length} priced models. Best-value frontier: ${esc(frontier.map(r => r.model).join(', '))}.">
    <g class="grid">${grid.join('')}</g><text class="axis-title" x="${W - R}" y="${H - 4}" text-anchor="end">cost per task (log) →</text><text class="axis-title" x="${L}" y="${T - 3}">↑ Atlas</text>
    ${dots.join('')}<polyline class="frontier" points="${line}"/>${best.join('')}</svg></figure>`;
}

function renderSpotlight(board) {
  spotlight.hidden = !board.derived;
  if (!board.derived) { spotlight.replaceChildren(); return; }
  const icons = {top: '🏆', budget: '💸', value: '⚖️'};
  const cards = spotlightPicks(board.rows).map(({key, label, row}) => `<article class="pick pick-${key}">
    <p class="pick-label"><span aria-hidden="true">${icons[key]}</span> ${esc(label)}</p>
    <h3>${esc(row.model)}</h3>
    <p class="pick-stats"><strong>${formatValue(row.score)}</strong><span>Atlas · #${row.rank}</span>${Number.isFinite(row.cost_per_task) ? `<span class="pick-cost">${money(row.cost_per_task)}<small>/task</small></span>` : ''}</p>
    <div class="pick-strip">${board.columns.filter(c => c.type === 'number').map(c => `<i class="heat-${heatBand(row[c.key])}" title="${esc(c.label)} percentile: ${formatValue(row[c.key])}">${esc(shortSources[c.key] || c.label)}</i>`).join('')}</div>
  </article>`);
  spotlight.innerHTML = `<div class="picks">${cards.join('')}</div>${valueMap(board.rows)}`;
}

function metricCell(row, column, board) {
  const value = row[column.key];
  const formatted = esc(formatValue(value, column.type, column.decimals ?? board.decimals));
  if (board.derived && column.type === 'number') {
    const band = heatBand(value);
    return `<td class="heat-cell" data-source="${esc(column.key)}"><span class="heat-tile heat-${band}" title="${esc(column.label)} percentile: ${formatted}"><small>${esc(shortSources[column.key] || column.label)}</small>${formatted}</span></td>`;
  }
  return `<td data-source="${esc(column.key)}" class="${value == null ? 'zero-null' : ''}">${formatted}</td>`;
}

function renderRows() {
  if (!state.data) return;
  const board = state.data.boards[state.board];
  const query = $('#search').value;
  const rows = selectRows(board, {query, filter: $('#filter').value, sort: $('#sort').value});
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pageCount - 1);
  const slice = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
  const columns = board.columns || [];
  const activeMetric = $('#sort').value.split(':')[0];
  const visibleColumns = [...columns];
  $('#table-container').classList.toggle('atlas-table', !!board.derived);
  if (activeMetric !== 'score' && !columns.some(c => c.key === activeMetric)) visibleColumns.push({key: activeMetric, label: activeMetric.replaceAll('_', ' '), type: 'number'});
  $('#table-container').setAttribute('aria-busy', 'false');
  if (!rows.length) {
    $('#table-container').innerHTML = `<p class="empty">${board.rows.length ? board.derived ? 'No entries match. Choose All observations to include models measured by one evaluator.' : 'No entries match these filters. Try another source.' : board.derived ? 'No current comparable observations are available.' : 'No verified snapshot is available for this board. Run a refresh or inspect the source directly.'}</p>`;
  } else {
    $('#table-container').innerHTML = `<table><caption class="sr-only">${esc(board.label)} ${esc(board.version)}. Equal scores share a rank. Select a model to inspect evidence.</caption><thead><tr><th scope="col" aria-label="Rank">#</th><th scope="col">Model / configuration</th><th scope="col">${esc(board.metric)}</th>${visibleColumns.map(c => `<th scope="col" data-source="${esc(c.key)}" class="${board.derived && c.type !== 'money' ? 'component' : ''}">${esc(c.label)}${board.derived ? `<small>${esc(c.subtitle || 'percentile')}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${slice.map((row, index) => `<tr class="model-row"><td class="rank">${board.derived && row.rank != null && row.rank <= 3 ? `<span class="medal medal-${row.rank}">${row.rank}</span>` : row.rank ?? '—'}</td><td class="model-cell"><button type="button" class="model-name" data-index="${index}" aria-expanded="${state.expanded === row.id}">${esc(row.model)}<span aria-hidden="true">${state.expanded === row.id ? '−' : '+'}</span></button>${board.derived ? `<small class="coverage">${row.evidence.length} ${row.evidence.length === 1 ? 'evaluator' : 'evaluators'}</small>` : ''}${row.open_weights === true ? '<span class="entry-tag">OPEN</span>' : ''}</td><td class="score-cell"${board.derived && row.score != null ? ` style="--fill:${Math.max(0, Math.min(100, row.score))}%"` : ''}>${formatValue(row.score, 'number', board.decimals)}${board.unit === 'percent' && row.score != null ? '<small>%</small>' : ''}</td>${visibleColumns.map(c => metricCell(row, c, board)).join('')}</tr>${state.expanded === row.id ? detailsHTML(row, board, visibleColumns.length + 3) : ''}`).join('')}</tbody></table>`;
    $('#table-container').querySelectorAll('button[data-index]').forEach(button => button.addEventListener('click', () => {
      const row = slice[Number(button.dataset.index)]; const index = button.dataset.index;
      state.expanded = state.expanded === row.id ? null : row.id;
      renderRows(); $('#table-container').querySelector(`button[data-index="${index}"]`)?.focus({preventScroll:true});
    }));
  }
  $('#result-count').textContent = rows.length ? `${state.page * PAGE_SIZE + 1}–${Math.min((state.page + 1) * PAGE_SIZE, rows.length)} of ${rows.length} entries · ${board.derived ? 'Atlas' : 'source'} ranks preserved` : '0 matching entries';
  $('#page-number').textContent = `${state.page + 1} / ${pageCount}`;
  $('#previous').disabled = state.page === 0; $('#next').disabled = state.page + 1 >= pageCount;
  const matches = otherMatches(state.data.boards, state.board, query);
  $('#discovery').innerHTML = matches.length ? 'Also found in: ' + matches.map(item => `<button type="button" data-board="${esc(item.id)}">${esc(item.label)} (${item.count}) ↗</button>`).join('') : '';
  $('#discovery').querySelectorAll('button').forEach(button => button.addEventListener('click', () => changeBoard(button.dataset.board)));
}

function renderProvenance(board) {
  $('#provenance').innerHTML = `<p>${esc(board.qualification)}</p><p>${link(board.source || board.url, 'Original data')} · ${link(board.methodology_url, 'Source methodology')}</p><p><strong>Scope:</strong> ${esc(board.scope || 'No valid snapshot')}<br><strong>Collection:</strong> ${esc((board.retrieval_method || 'unknown').replaceAll('_', ' '))}<br><strong>Data fingerprint:</strong> <code>${esc(board.data_hash || '—')}</code><br><strong>Last refresh:</strong> ${esc(board.last_fetch ? `${board.last_fetch.status} · ${board.last_fetch.attempted_at}` : 'No automatic attempt recorded for this snapshot')}</p><p>Source-native scores are never added to their component benchmarks in the composite. Shared ranks reflect equal supplied scores, not proof of equal ability. The source’s roster can include restricted, preview, or historical models.</p>`;
}

// The first load reuses the <link rel=preload> response; Reload always bypasses the cache.
async function load(fresh = false) {
  $('#reload').disabled = true;
  try {
    const response = await fetch('../output/leaderboards.json', fresh ? {cache:'no-store'} : {});
    if (!response.ok) throw new Error(`Could not load leaderboard snapshots (HTTP ${response.status}).`);
    const data = await response.json();
    if (data.schema_version !== 1 || !data.boards || !data.boards[data.default_board]) throw new Error('Unsupported or incomplete leaderboard data. Rebuild with python -m hierarchy boards.');
    state.data = data;
    $('#entry-count').textContent = Object.values(data.boards).reduce((total,b) => total + b.n_scored, 0).toLocaleString('en-US');
    $('#source-count').textContent = Object.keys(data.boards).length;
    $('#source-health').innerHTML = Object.entries(data.boards).map(([id, b]) => {
      const status = boardFreshness(b, data.freshness);
      const health = b.last_fetch?.status;
      return `<article data-source="${esc(id)}"><h3>${link(b.url, b.label)}</h3><p>${esc(b.subtitle)} · ${esc(status)}</p><dl>
        <dt>Published</dt><dd>${esc(friendlyDate(b.published_at) || 'Unknown')}</dd>
        <dt>Observed</dt><dd>${esc(friendlyDate(b.observed_at) || 'Unknown')}</dd>
        <dt>Last fetch</dt><dd>${esc([health, friendlyDate(b.last_fetch?.attempted_at)].filter(Boolean).join(' · ') || 'Unknown')}</dd></dl></article>`;
    }).join('');
    $('#snapshot-date').textContent = friendlyDate(data.generated_at);
    data.boards = {
      atlas: atlasHierarchy(data.boards, data.freshness, false, new Date(), data.aliases || {}),
      effort: atlasHierarchy(data.boards, data.freshness, true, new Date(), data.aliases || {}),
      ...data.boards,
    };
    const requested = state.board || new URLSearchParams(location.search).get('board');
    changeBoard(data.boards[requested] ? requested : 'atlas');
    syncSubscriptions();
  } catch (error) {
    state.data = null;
    syncSubscriptions();
    $('#board-title').textContent = 'Snapshot unavailable';
    heatKey.hidden = true;
    $('#board-tabs').replaceChildren(); $('#warnings').replaceChildren(); $('#freshness').replaceChildren();
    $('#source-link').hidden = true; $('#provenance').replaceChildren(); $('#discovery').replaceChildren();
    $('#table-container').innerHTML = `<p class="empty error">${esc(error.message)}\nNo synthetic or cached rankings have been substituted. Use Reload snapshot to retry.</p>`;
    $('#table-container').setAttribute('aria-busy', 'false');
    $('#result-count').textContent = ''; $('#page-number').textContent = '';
    $('#source-health').replaceChildren(); $('#source-count').textContent = '—'; $('#snapshot-date').textContent = '—';
    $('#entry-count').textContent = '—'; $('#previous').disabled = true; $('#next').disabled = true;
  } finally { $('#reload').disabled = false; }
}

async function loadAudit() {
  try {
    const response = await fetch('../output/leaderboard.json', {cache:'no-store'});
    if (!response.ok) throw new Error('Audit unavailable');
    const composite = await response.json(); const quality = composite.quality;
    if (!quality || composite.demo) throw new Error('No live audit available');
    $('#composite-audit').innerHTML = `<p><strong>Experimental composite: ${esc(quality.status)}.</strong> ${quality.roster_size} models in its evidence roster; ${composite.cohort_size} meet comparable-data requirements before publication gates.</p><ul>${quality.blockers.map(message => `<li>${esc(message)}</li>`).join('')}</ul><p>The legacy composite requires at least five distinct measurements across three pillars, a multi-model comparison cohort, and evidence in every capability domain across that cohort. Split aliases count once. No OpenRouter usage gate, no invented scores for missing tests, no single-model “T1”.</p><p><a href="../output/leaderboard.json">Inspect composite and unranked evidence JSON ↗</a></p>`;
  } catch {
    $('#composite-audit').textContent = 'Composite evidence audit unavailable. Source-native results above remain separate; no universal tier claims are made.';
  }
}

const hermesBadgeLabel = {
  eligible: 'Hermes ready',
  privacy_opt_in: 'Training / region opt-in',
  opencode_only: 'OpenCode CLI only',
  non_agentic: 'Aux · no tools',
  messages_only: '/messages only',
  excluded_metered: 'Metered PAYG',
};

const USD_PROVIDERS = ['opencode_go', 'command_code', 'synthetic', 'ollama_cloud'];

function fmtTasks(n) {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 100) return Math.round(n).toLocaleString('en-US');
  if (n >= 10) return n.toFixed(0);
  return n.toFixed(1);
}

function activePlanId(pid = state.subProvider) {
  const p = state.subs?.providers?.[pid];
  if (!p) return null;
  return resolveProviderPlan(p, state.subPlan[pid]).id;
}

function selectSubProvider(id) {
  if (!state.subs) return;
  if (id !== 'cross' && !state.subs.providers[id]) return;
  state.subProvider = id;
  state.subExpanded = null;
  renderSubTabs();
  renderSubPlanPicker();
  renderSubSpotlight();
  renderSubTable();
  renderSubMatrix();
  renderSubHarnesses();
}

function renderSubPlanPicker() {
  const wrap = $('#sub-plan-wrap');
  const sel = $('#sub-plan');
  if (!wrap || !sel || !state.subs) return;
  if (state.subProvider === 'cross') {
    wrap.hidden = true;
    return;
  }
  const p = state.subs.providers[state.subProvider];
  const plans = (p?.plans || []).filter(pl => pl.api_eligible !== false);
  if (!plans.length) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  const chosen = activePlanId(state.subProvider);
  sel.innerHTML = plans.map(pl => {
    const price = pl.monthly_usd > 0 ? `$${pl.monthly_usd}/mo${pl.per_seat ? ' · seat' : ''}` : '$0 base';
    return `<option value="${esc(pl.id)}" ${pl.id === chosen ? 'selected' : ''}>${esc(pl.label)} · ${esc(price)}</option>`;
  }).join('');
}

function renderSubTabs() {
  const bar = $('#sub-provider-tabs');
  if (!bar || !state.subs) return;
  const primary = USD_PROVIDERS.filter(id => state.subs.providers[id]);
  const secondary = Object.keys(state.subs.providers).filter(id => !USD_PROVIDERS.includes(id));
  const buttons = primary.map(id => {
    const p = state.subs.providers[id];
    const fee = p.entry_api_plan?.monthly_usd;
    return `<button type="button" data-sub-provider="${esc(id)}" aria-pressed="${state.subProvider === id}">${esc(p.label)}${fee != null ? ` <small>$${fee}</small>` : ''}</button>`;
  });
  buttons.push(`<button type="button" data-sub-provider="cross" aria-pressed="${state.subProvider === 'cross'}">Cross-plan frontier <small>${state.subs.cross_provider_models.length}</small></button>`);
  const secOptions = secondary.map(id => {
    const p = state.subs.providers[id];
    return `<option value="${esc(id)}" ${state.subProvider === id ? 'selected' : ''}>${esc(p.label)}</option>`;
  }).join('');
  bar.innerHTML = buttons.join('') + (secondary.length
    ? `<label>Token / metered <select id="sub-other-provider"><option value="">More plans…</option>${secOptions}</select></label>`
    : '');
  bar.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => selectSubProvider(btn.dataset.subProvider)));
  bar.querySelector('#sub-other-provider')?.addEventListener('change', e => { if (e.target.value) selectSubProvider(e.target.value); });
  const filterWrap = $('#sub-filter-wrap');
  if (filterWrap) filterWrap.hidden = state.subProvider === 'cross';
}

function subscriptionMapSVG(econRows, axis, planContextLabel) {
  const {plottable, frontier} = subscriptionFrontier(econRows, axis);
  if (plottable.length < 3) {
    // Name the actual blocker: no current intelligence (every evaluator board is
    // outside its freshness window) is a different fact from vendor-unit quotas.
    const hasIntelligence = econRows.some(r => Number.isFinite(r.intelligence) && r.intelligence > 0);
    const reason = hasIntelligence
      ? 'This provider meters quotas in vendor request/credit units rather than USD caps, so exact tasks-per-dollar-quota cannot be plotted without inventing an exchange rate. Inspect benchmarked intelligence and AA $/task in the table below.'
      : 'No evaluator board is currently inside its freshness window, so the Atlas hierarchy has no current intelligence score to plot. Quota and AA $/task below remain exact; the map returns when at least two evaluator boards republish.';
    return `<figure class="value-map sub-empty-map"><figcaption><strong>Quota vs. intelligence</strong> · ${esc(planContextLabel)}</figcaption>
      <p class="sub-muted sub-map-fallback">${esc(reason)}</p></figure>`;
  }
  const W = 560, H = 304, L = 44, R = 18, T = 32, B = 38;
  const xVal = r => axis === 'cost' ? r.costPerTask : r.tasksPerMonth;
  const xs = plottable.map(xVal);
  const ys = plottable.map(r => r.intelligence);
  const quotas = plottable.map(r => r.quotaUSD || 20);
  const qMin = Math.min(...quotas), qMax = Math.max(...quotas, qMin + 1);
  const radiusOf = r => {
    const q = r.quotaUSD || 20;
    if (qMax <= qMin) return 6;
    return 4.5 + 5.5 * Math.sqrt((q - qMin) / (qMax - qMin));
  };
  const lo = Math.log10(Math.min(...xs) / 1.35), hi = Math.log10(Math.max(...xs) * 1.35);
  const yMin = Math.max(0, Math.floor((Math.min(...ys) - 6) / 10) * 10);
  const yMax = Math.min(100, Math.ceil((Math.max(...ys) + 4) / 10) * 10);
  const x = v => L + (Math.log10(v) - lo) / (hi - lo) * (W - L - R);
  const y = s => T + (yMax - Math.min(yMax, s)) / (yMax - yMin) * (H - T - B);
  const rawTicks = axis === 'cost'
    ? [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20]
    : [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500];
  const ticks = rawTicks.filter(t => Math.log10(t) > lo && Math.log10(t) < hi);
  const grid = [];
  for (let s = yMin; s <= yMax; s += 10) {
    grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(s)}" y2="${y(s)}"/><text class="axis" x="${L - 6}" y="${y(s) + 4}" text-anchor="end">${s}</text>`);
  }
  for (const t of ticks) {
    const lbl = axis === 'cost' ? `$${t}` : (t >= 1000 ? `${t / 1000}k` : String(t));
    grid.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}"/><text class="axis" x="${x(t)}" y="${H - B + 16}" text-anchor="middle">${lbl}</text>`);
  }
  const onFrontier = new Set(frontier.map(r => r.model.id));
  const tipOf = r => {
    const qLabel = r.quotaUSD != null ? `$${r.quotaUSD}${r.isSharedPool ? ' shared' : ''}/mo quota` : 'quota';
    const tLabel = r.tasksPerMonth != null ? `~${fmtTasks(r.tasksPerMonth)} tasks/mo` : '';
    const provTag = r.providerLabel ? ` (${r.providerLabel})` : '';
    return `${r.model.name}${provTag} · Atlas ${formatValue(r.intelligence)} · ${money(r.costPerTask)}/task · ${qLabel}${tLabel ? ` → ${tLabel}` : ''}`;
  };
  const dots = plottable.filter(r => !onFrontier.has(r.model.id)).map(r =>
    `<circle class="dot sub-bubble" cx="${x(xVal(r))}" cy="${y(r.intelligence)}" r="${radiusOf(r).toFixed(1)}"><title>${esc(tipOf(r))}</title></circle>`);
  const line = frontier.map(r => `${x(xVal(r))},${y(r.intelligence)}`).join(' ');
  // Label frontier points cleanly without vertical collision.
  const orderedForLabels = [...frontier].sort((a, b) => b.intelligence - a.intelligence);
  const placedY = [];
  const labelMap = new Map();
  for (const r of orderedForLabels) {
    let targetY = y(r.intelligence) - radiusOf(r) - 5;
    targetY = Math.max(T + 8, Math.min(H - B - 6, targetY));
    if (placedY.some(py => Math.abs(py - targetY) < 13)) continue;
    placedY.push(targetY);
    labelMap.set(r.model.id, targetY);
  }
  const best = frontier.map(r => {
    const px = x(xVal(r)), py = y(r.intelligence), rad = radiusOf(r);
    const anchor = px > W * 0.68 ? 'end' : px < W * 0.28 ? 'start' : 'middle';
    const dx = anchor === 'end' ? -rad - 4 : anchor === 'start' ? rad + 4 : 0;
    const tag = axis === 'cost' ? money(r.costPerTask) : `${fmtTasks(r.tasksPerMonth)}t`;
    const shortName = r.providerShort ? `${r.model.name} (${r.providerShort})` : r.model.name;
    const label = labelMap.has(r.model.id)
      ? `<text x="${px + dx}" y="${labelMap.get(r.model.id)}" text-anchor="${anchor}">${esc(shortName)} · ${esc(tag)}</text>`
      : '';
    return `<g class="frontier-point"><circle cx="${px}" cy="${py}" r="${(rad + 1).toFixed(1)}"><title>${esc(tipOf(r))}</title></circle>${label}</g>`;
  });
  const xAxisTitle = axis === 'cost'
    ? 'AA cost per task ($, log) →'
    : (state.subProvider === 'cross' ? 'tasks per $10/mo subscription spend (log) →' : 'benchmarked tasks in monthly USD quota (Quota $ ÷ AA $/task, log) →');
  return `<figure class="value-map sub-value-map">
    <figcaption class="sub-map-head">
      <span><strong>${axis === 'cost' ? 'Cost vs. quota map' : 'Quota runway map'}</strong> · circle size = USD quota · <span class="frontier-key">line</span> = Pareto frontier</span>
      <span class="sub-axis-toggle" role="group" aria-label="Horizontal axis">
        <button type="button" data-sub-axis="tasks" aria-pressed="${axis === 'tasks'}">Tasks in quota</button>
        <button type="button" data-sub-axis="cost" aria-pressed="${axis === 'cost'}">AA $/task</button>
      </span>
    </figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Atlas intelligence against ${axis === 'cost' ? 'AA cost per task' : 'included monthly tasks'} for ${plottable.length} models.">
      <g class="grid">${grid.join('')}</g>
      <text class="axis-title" x="${W - R}" y="${H - 4}" text-anchor="end">${esc(xAxisTitle)}</text>
      <text class="axis-title" x="${L}" y="${T - 8}">↑ Intelligence (Atlas)</text>
      ${dots.join('')}<polyline class="frontier" points="${line}"/>${best.join('')}
    </svg></figure>`;
}

function buildCrossFrontierRows() {
  const shortProv = {opencode_go: 'Go', command_code: 'CC', synthetic: 'Syn', ollama_cloud: 'Ollama'};
  const out = [];
  for (const item of state.subs.cross_provider_models) {
    let best = null;
    for (const off of item.offerings) {
      const prov = state.subs.providers[off.provider_id];
      if (!prov?.subscription) continue;
      for (const pl of (prov.plans || []).filter(x => x.api_eligible !== false && x.monthly_usd > 0 && x.monthly_usd <= 40)) {
        const fakeModel = {id: `${off.provider_id}:${off.model_id}`, name: item.name, kind: 'chat', allowances: off.allowances, evaluation: item.evaluation};
        const econ = modelPlanEconomics(fakeModel, prov, pl.id);
        if (!econ.tasksPerMonth || econ.isLocked) continue;
        const normTasks = econ.tasksPerMonth * (10 / pl.monthly_usd);
        if (!best || normTasks > best.tasksPerMonth) {
          best = {
            ...econ,
            tasksPerMonth: normTasks,
            rawPlanTasks: econ.tasksPerMonth,
            providerId: off.provider_id,
            providerLabel: `${prov.label} ${pl.label} ($${pl.monthly_usd}/mo)`,
            providerShort: `${shortProv[off.provider_id] || prov.label} ${pl.label}`,
          };
        }
      }
    }
    if (best) out.push(best);
  }
  return out;
}

function renderSubSpotlight() {
  const box = $('#sub-spotlight');
  if (!box || !state.subs) return;
  const icons = {top: '🏆', value: '⚖️', budget: '⚡'};
  if (state.subProvider === 'cross') {
    const crossEcon = buildCrossFrontierRows();
    const picks = subscriptionSpotlightPicks(crossEcon);
    const cards = picks.map(({key, label, item}) => `<article class="pick pick-${key}">
      <p class="pick-label"><span aria-hidden="true">${icons[key]}</span> ${esc(label)} · <span>${esc(item.providerLabel)}</span></p>
      <h3>${esc(item.model.name)}</h3>
      <p class="pick-stats"><strong>${formatValue(item.intelligence)}</strong><span>Atlas · ${money(item.costPerTask)}/task</span><span class="pick-cost">~${esc(fmtTasks(item.tasksPerMonth))}<small> tasks / $10</small></span></p>
    </article>`);
    box.innerHTML = `<div class="picks">${cards.join('')}</div>${subscriptionMapSVG(crossEcon, state.subAxis, 'Best plan per $10/mo')}`;
    box.querySelectorAll('button[data-sub-axis]').forEach(btn => btn.addEventListener('click', () => {
      state.subAxis = btn.dataset.subAxis;
      renderSubSpotlight();
    }));
    return;
  }
  const p = state.subs.providers[state.subProvider];
  if (!p) { box.replaceChildren(); return; }
  const plan = resolveProviderPlan(p, state.subPlan[state.subProvider]);
  const econRows = p.models.map(m => modelPlanEconomics(m, p, plan.id));
  const picks = subscriptionSpotlightPicks(econRows);
  const lockedFrontier = econRows.filter(r => r.isLocked && (r.intelligence ?? 0) >= 70);
  const nextPlan = lockedFrontier.length
    ? (p.plans || []).find(pl => pl.api_eligible !== false && pl.monthly_usd > plan.monthly_usd && lockedFrontier.some(r => typeof r.model.allowances?.[pl.id] === 'number'))
    : null;
  const unlockNote = nextPlan
    ? `<button type="button" class="sub-unlock-banner" data-unlock-plan="${esc(nextPlan.id)}"><strong>${lockedFrontier.length} frontier models locked on ${esc(plan.label)} ($${plan.monthly_usd}/mo)</strong> — preview ${esc(nextPlan.label)} ($${nextPlan.monthly_usd}/mo) for ${esc(lockedFrontier.slice(0, 2).map(r => r.model.name).join(' & '))} →</button>`
    : '';
  const cards = picks.length ? picks.map(({key, label, item}) => {
    const qBadge = item.quotaUSD != null
      ? `$${item.quotaUSD}${item.isSharedPool ? ' shared' : ''}/mo${item.quota5hUSD != null ? ` · $${formatValue(item.quota5hUSD, 'number', item.quota5hUSD % 1 ? 1 : 0)}/5h` : ''}`
      : formatCapToken(item.rawAllowance);
    const runway = item.tasksPerMonth != null
      ? `<span class="pick-cost">~${esc(fmtTasks(item.tasksPerMonth))}<small> tasks/mo</small></span>`
      : '';
    const scoreVal = item.intelligence ?? item.singleAA;
    const scoreKind = item.intelligence != null ? `Atlas · #${item.model.evaluation.atlas_rank}` : 'AA Index';
    return `<article class="pick pick-${key}">
      <p class="pick-label"><span aria-hidden="true">${icons[key]}</span> ${esc(label)}</p>
      <div class="pick-strip"><i class="heat-2">${esc(qBadge)}</i></div>
      <h3>${esc(item.model.name)}</h3>
      <p class="pick-stats"><strong>${scoreVal != null ? formatValue(scoreVal) : '—'}</strong><span>${esc(scoreKind)}${item.costPerTask != null ? ` · ${money(item.costPerTask)}/task` : ''}</span>${runway}</p>
    </article>`;
  }).join('') : `<article class="pick"><p class="pick-label">${esc(p.label)} · ${esc(plan.label)}</p><h3>${esc(plan.headline_cap || p.window_policy)}</h3><p class="pick-stats"><span>Inspect model evaluations and plan terms below.</span></p></article>`;

  box.innerHTML = `<div class="picks">${cards}${unlockNote}</div>${subscriptionMapSVG(econRows, state.subAxis, `${p.label} ${plan.label} ($${plan.monthly_usd}/mo)`)}`;
  box.querySelectorAll('button[data-sub-axis]').forEach(btn => btn.addEventListener('click', () => {
    state.subAxis = btn.dataset.subAxis;
    renderSubSpotlight();
  }));
  box.querySelector('button[data-unlock-plan]')?.addEventListener('click', e => {
    state.subPlan[state.subProvider] = e.currentTarget.dataset.unlockPlan;
    renderSubPlanPicker();
    renderSubSpotlight();
    renderSubTable();
  });
}

function renderSubMatrix() {
  const wrap = $('#sub-provider-matrix');
  if (!wrap || !state.subs) return;
  const rows = Object.entries(state.subs.providers).map(([id, p]) => {
    const entry = p.entry_api_plan || p.plans?.[0] || {};
    const priceText = p.subscription ? `$${entry.monthly_usd}/mo (${entry.label})` : 'PAYG ($0 base)';
    const bestA = p.summary?.best_atlas;
    const bestTB = p.summary?.best_terminal_bench;
    const meterBadge = p.live_usage_api
      ? '<span class="sub-pill sub-pill-ok">live /usage</span>'
      : p.subscription ? '<span class="sub-pill sub-pill-muted">manual meter</span>' : '<span class="sub-pill sub-pill-warn">metered</span>';
    const active = state.subProvider === id;
    return `<tr class="sub-provider-row${active ? ' is-active' : ''}" data-provider="${esc(id)}">
      <td class="sub-left"><button type="button" class="sub-provider-pick" data-provider="${esc(id)}" aria-pressed="${active}">${esc(p.label)}</button><small class="sub-vendor">${link(p.url, p.vendor || 'Pricing')}</small></td>
      <td><strong>${esc(priceText)}</strong></td>
      <td>${esc(formatValue(p.summary?.catalog_total ?? p.models.length, 'integer'))}<small class="sub-vendor">${esc(p.summary?.atlas_ranked_count ?? 0)} Atlas · ${esc(p.summary?.terminal_bench_count ?? 0)} TB</small></td>
      <td class="sub-left sub-window-cell">${meterBadge} <span>${esc(p.window_policy)}</span></td>
      <td>${bestA ? `<strong>${formatValue(bestA.atlas_score)}</strong> <small>#${bestA.atlas_rank} · ${esc(bestA.name)}</small>` : '—'}</td>
      <td>${bestTB ? `<strong>${formatValue(bestTB.score)}%</strong> <small>#${bestTB.rank ?? '—'} · ${esc(bestTB.name)}</small>` : '—'}</td>
      <td class="sub-left"><span class="sub-verdict">${esc(p.autorouter_assessment?.verdict || '—')}</span></td>
    </tr>`;
  }).join('');
  wrap.innerHTML = `<table class="sub-matrix-table"><caption class="sr-only">Head-to-head comparison of coding subscriptions and compatible providers.</caption>
    <thead><tr><th scope="col" class="sub-left">Provider</th><th scope="col">Entry API</th><th scope="col">Catalog</th><th scope="col" class="sub-left">Quota windows &amp; telemetry</th><th scope="col">Peak Atlas</th><th scope="col">Peak Terminal-Bench</th><th scope="col" class="sub-left">AutoRouter fit</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
  wrap.querySelectorAll('button[data-provider]').forEach(btn => btn.addEventListener('click', () => selectSubProvider(btn.dataset.provider)));
}

function renderSubHarnesses() {
  const box = $('#sub-harnesses');
  if (!box || !state.subs) return;
  const ar = state.subs.autorouter || {};
  const providerId = state.subProvider === 'cross' ? 'opencode_go' : state.subProvider;
  const p = state.subs.providers[providerId];
  if (!p) { box.replaceChildren(); return; }
  const assess = p.autorouter_assessment || {};
  const byId = new Map(p.models.map(m => [m.id, m]));
  const slotSummary = slug => {
    if (!slug) return '<em>None (metered PAYG — excluded unless opted in)</em>';
    const m = byId.get(slug);
    if (!m) return `<code>${esc(slug)}</code>`;
    const ev = m.evaluation || {};
    const stats = [
      ev.atlas_score != null ? `Atlas ${formatValue(ev.atlas_score)} (#${ev.atlas_rank})` : null,
      ev.terminal_bench_score != null ? `TB ${formatValue(ev.terminal_bench_score)}%` : null,
      formatAllowanceSummary(m, p.plans),
    ].filter(Boolean).join(' · ');
    return `<code>${esc(m.id)}</code> <span>(${esc(m.name)} — ${esc(stats)})</span>`;
  };
  const meterChip = assess.hermes_status === 'native_bridge'
    ? '<span class="sub-pill sub-pill-ok">Native bridge + live /usage</span>'
    : assess.hermes_confirm_allowance
      ? '<span class="sub-pill sub-pill-muted">Requires --confirm-allowance</span>'
      : '<span class="sub-pill sub-pill-warn">Excluded by subscription-only policy</span>';
  const ladderEntries = Object.entries(assess.gate_router_ladder || {});
  const ladderHTML = ladderEntries.length
    ? `<dl class="sub-ladder">${ladderEntries.map(([tier, slugs]) => {
      const items = (slugs || []).map(slug => {
        const m = byId.get(slug);
        const ev = m?.evaluation;
        const tag = ev?.atlas_score != null ? `Atlas ${formatValue(ev.atlas_score)}` : ev?.terminal_bench_score != null ? `TB ${formatValue(ev.terminal_bench_score)}%` : '';
        const cap = m ? formatAllowanceSummary(m, p.plans.slice(0, 1)) : '';
        return `<span class="sub-ladder-chip"><code>${esc(slug)}</code>${cap || tag ? ` <small>${esc([cap, tag].filter(Boolean).join(' · '))}</small>` : ''}</span>`;
      }).join(' ');
      return `<div><dt>${esc(tier)}</dt><dd>${items}</dd></div>`;
    }).join('')}</dl>`
    : '<p class="sub-muted">No included subscription ladder — Chutes.ai is metered per token and serves only as an optional PAYG/TEE overflow route.</p>';

  const migrations = providerId === 'opencode_go' && Array.isArray(ar.opencode_catalog_migrations)
    ? `<details class="sub-migrations"><summary>Catalog &amp; allowance updates vs earlier opencode.jsonc examples (${ar.opencode_catalog_migrations.length})</summary><ul>${ar.opencode_catalog_migrations.map(item =>
      `<li>${item.old_id ? `<code>${esc(item.old_id)}</code> → ` : '<strong>New:</strong> '}<code>${esc(item.new_id)}</code>${item.new_id_extra ? `, <code>${esc(item.new_id_extra)}</code>` : ''} — ${esc(item.change)}</li>`).join('')}</ul></details>`
    : '';

  box.innerHTML = `<article class="sub-card">
      <div class="sub-card-head">
        <h3>${link(ar.harnesses?.hermes_autorouter?.url || ar.repo, 'Hermes AutoRouter')} · ${esc(p.label)}</h3>
        ${meterChip}
      </div>
      <p class="sub-card-meta"><strong>${esc(p.summary?.hermes_eligible_count ?? 0)}</strong> of ${esc(p.models.length)} listed models eligible (${esc(p.summary?.hermes_no_training_count ?? 0)} no-training default · ${esc(p.summary?.hermes_zdr_count ?? 0)} strict 0d ZDR)</p>
      <dl class="sub-pair">
        <div><dt>Routine</dt><dd>${slotSummary(assess.hermes_recommended_routine)}${assess.hermes_alt_routine && assess.hermes_alt_routine !== assess.hermes_recommended_routine ? `<br><small class="sub-alt">Alt: ${slotSummary(assess.hermes_alt_routine)}</small>` : ''}</dd></div>
        <div><dt>Specialist</dt><dd>${slotSummary(assess.hermes_recommended_specialist)}${assess.hermes_alt_specialist && assess.hermes_alt_specialist !== assess.hermes_recommended_specialist ? `<br><small class="sub-alt">Alt: ${slotSummary(assess.hermes_alt_specialist)}</small>` : ''}</dd></div>
      </dl>
      <ul class="sub-bullets">
        ${(assess.strengths || []).map(s => `<li class="sub-pro">+ ${esc(s)}</li>`).join('')}
        ${(assess.caveats || []).map(c => `<li class="sub-con">! ${esc(c)}</li>`).join('')}
      </ul>
    </article>
    <article class="sub-card">
      <div class="sub-card-head">
        <h3>${link(ar.harnesses?.opencode_gate_router?.url || ar.repo, 'OpenCode gate-router')} · T0–T5 ladder</h3>
        <span class="sub-pill sub-pill-muted">${esc(p.protocol_translation ? 'Unified /openai/v1' : 'Native per-vendor endpoints')}</span>
      </div>
      <p class="sub-card-meta">Capability × allowance escalation ladder for <strong>${esc(p.label)}</strong></p>
      ${ladderHTML}
      ${migrations}
    </article>`;
}

function jumpToBoardModel(modelName, ev) {
  let target = 'atlas';
  if (ev?.atlas_score == null) {
    if (ev?.terminal_bench_score != null && state.data.boards.terminal_bench) target = 'terminal_bench';
    else if (ev?.aa_score != null && state.data.boards.artificial_analysis) target = 'artificial_analysis';
    else if (ev?.livebench_score != null && state.data.boards.livebench) target = 'livebench';
    else if (ev?.arena_elo != null && state.data.boards.arena_text) target = 'arena_text';
  }
  changeBoard(target, false);
  if (target === 'atlas' && ev?.atlas_score == null && $('#filter')) $('#filter').value = '';
  $('#search').value = modelName;
  state.page = 0;
  renderRows();
  $('#leaderboard')?.scrollIntoView?.({behavior: 'smooth', block: 'start'});
}

function subModelDetailHTML(m, p, econ, colspan) {
  const ev = m.evaluation || {};
  const cross = state.subs.cross_provider_models.find(item => item.canonical_key === m.canonical_key);
  const peers = (cross?.offerings || []).filter(o => o.provider_id !== state.subProvider);
  const planCaps = (p.plans || []).filter(pl => pl.api_eligible !== false).map(pl =>
    `${pl.label} ($${pl.monthly_usd}/mo): ${formatCapToken(m.allowances?.[pl.id])}`).join(' · ');
  const price = m.pricing || {};
  const tokenRate = price.input_per_m != null
    ? `$${price.input_per_m} in / $${price.output_per_m ?? 0} out${price.cache_read_per_m != null ? ` / $${price.cache_read_per_m} cache` : ''} per 1M`
    : 'Not published';
  const flags = [
    m.zdr ? '0d ZDR' : 'Standard retention',
    m.open_weights ? 'Open weights' : 'Proprietary',
    m.training ? 'Prompts may train upstream' : 'No prompt training',
    m.context_limit ? `${Math.round(m.context_limit / 1000).toLocaleString('en-US')}K context` : null,
    m.gate_tier ? `gate-router ${m.gate_tier}` : null,
    `Hermes: ${hermesBadgeLabel[m.hermes_status] || m.hermes_status}`,
  ].filter(Boolean).join(' · ');
  const econDetail = econ.tasksPerMonth != null
    ? `~${fmtTasks(econ.tasksPerMonth)} tasks/mo${econ.tasksPer5h != null ? ` (~${fmtTasks(econ.tasksPer5h)} per 5h window)` : ''}${econ.effectiveCostPerTask != null ? ` · effective ${money(econ.effectiveCostPerTask)}/task at full runway` : ''}`
    : 'AA cost/task or USD cap unavailable — task count not estimated';
  const peerText = peers.length
    ? peers.map(o => {
      const prov = state.subs.providers[o.provider_id];
      return `${o.provider_label}: ${formatAllowanceSummary({allowances: o.allowances}, prov?.plans || [])}`;
    }).join(' · ')
    : 'Unique to this plan among tracked subscriptions';
  const hasAnyScore = ev.atlas_evaluators > 0 || ev.terminal_bench_score != null;
  return `<tr class="sub-detail-row"><td colspan="${colspan}"><dl class="detail-grid">
    <div><dt>API slug &amp; protocol</dt><dd><code>${esc(m.id)}</code> · <code>${esc(m.recommended_api || 'chat-completions')}</code>${m.chat_completions_translated ? ' (/openai/v1 ready)' : ' (native endpoint only)'}</dd></div>
    <div><dt>Task economics (${esc(econ.plan.label)})</dt><dd>${esc(econDetail)}</dd></div>
    <div><dt>All tier allowances</dt><dd>${esc(planCaps || '—')}${m.est_requests_5h_go ? ` · ~${m.est_requests_5h_go.toLocaleString('en-US')} est. req / 5h (Go)` : ''}</dd></div>
    <div><dt>List token rates</dt><dd>${esc(tokenRate)}</dd></div>
    <div><dt>Privacy &amp; AutoRouter</dt><dd>${esc(flags)}</dd></div>
    <div><dt>Also available on</dt><dd>${esc(peerText)}</dd></div>
    ${m.notes ? `<div><dt>Notes</dt><dd>${esc(m.notes)}</dd></div>` : ''}
  </dl>${hasAnyScore ? `<button type="button" class="sub-jump-btn" data-jump-model="${esc(m.name)}">Inspect in main rankings ↑</button>` : ''}</td></tr>`;
}

function renderCrossProviderTable() {
  const wrap = $('#sub-table-container');
  const q = ($('#sub-search')?.value || '').trim().toLocaleLowerCase();
  const [sortKey, sortDir] = ($('#sub-sort')?.value || 'smart:desc').split(':');
  const cols = [
    ['opencode_go', 'OpenCode Go ($10)'],
    ['command_code', 'Command Code ($10/$20)'],
    ['synthetic', 'Synthetic ($9)'],
    ['ollama_cloud', 'Ollama ($20)'],
  ];
  const cellEcon = (item, pid) => {
    const off = item.offerings.find(o => o.provider_id === pid);
    const prov = state.subs.providers[pid];
    if (!off || !prov) return null;
    // Prefer entry API plan; if locked on GOAT ($10), surface Pro ($20) labeled clearly.
    const entryPlan = prov.entry_api_plan || prov.plans?.[0];
    let econ = modelPlanEconomics({id: off.model_id, name: item.name, kind: 'chat', allowances: off.allowances, evaluation: item.evaluation}, prov, entryPlan.id);
    if (econ.isLocked) {
      const unlockedPlan = (prov.plans || []).find(pl => pl.api_eligible !== false && typeof off.allowances?.[pl.id] === 'number');
      if (unlockedPlan) econ = modelPlanEconomics({id: off.model_id, name: item.name, kind: 'chat', allowances: off.allowances, evaluation: item.evaluation}, prov, unlockedPlan.id);
    }
    return econ;
  };
  const items = state.subs.cross_provider_models.filter(item => {
    if (!q) return true;
    const hay = [item.name, item.canonical_key, ...item.offerings.map(o => `${o.provider_label} ${o.model_id}`)].join(' ').toLocaleLowerCase();
    return hay.includes(q);
  }).sort((a, b) => {
    const bestTasks = x => {
      const vals = cols.map(([pid]) => cellEcon(x, pid)?.tasksPerMonth).filter(Number.isFinite);
      return vals.length ? Math.max(...vals) : null;
    };
    const pick = x => {
      if (sortKey === 'tasks_per_mo') return bestTasks(x);
      if (sortKey === 'terminal_bench_score') return x.evaluation.terminal_bench_score;
      if (sortKey === 'aa_cost_per_task') return x.evaluation.aa_cost_per_task;
      if (sortKey === 'quota_usd') {
        const vals = cols.map(([pid]) => cellEcon(x, pid)?.quotaUSD).filter(Number.isFinite);
        return vals.length ? Math.max(...vals) : null;
      }
      if (sortKey === 'smart') {
        const intel = x.evaluation.atlas_score ?? x.evaluation.aa_score;
        const t = bestTasks(x);
        if (intel != null && t != null) return intel * Math.log10(t + 2);
        return intel;
      }
      return x.evaluation.atlas_score;
    };
    const av = pick(a), bv = pick(b);
    if (av == null || bv == null) return av == null ? (bv == null ? a.name.localeCompare(b.name) : 1) : -1;
    const delta = av - bv;
    return (sortDir === 'asc' ? delta : -delta) || a.name.localeCompare(b.name);
  });
  if (!items.length) {
    wrap.innerHTML = '<p class="empty">No cross-provider models match this search.</p>';
    $('#sub-result-count').textContent = '0 matching models';
    return;
  }
  const rowsHTML = items.map(item => {
    const ev = item.evaluation;
    const cells = cols.map(([pid]) => {
      const econ = cellEcon(item, pid);
      if (!econ) return '<td class="zero-null">—</td>';
      if (econ.isLocked) return '<td class="zero-null"><small>Locked</small></td>';
      if (econ.isUnlimited) return '<td><strong>∞</strong> <small>free</small></td>';
      if (econ.tasksPerMonth != null) {
        const tierNote = econ.plan.id !== state.subs.providers[pid]?.entry_api_plan?.id ? ` · ${econ.plan.label}` : '';
        return `<td><strong>~${esc(fmtTasks(econ.tasksPerMonth))}</strong> <small>tasks ($${econ.quotaUSD}${econ.isSharedPool ? ' pool' : ''}${esc(tierNote)})</small></td>`;
      }
      if (econ.quotaUSD != null) return `<td>$${econ.quotaUSD}<small>${econ.isSharedPool ? ' pool' : '/mo'}</small></td>`;
      return `<td><small>${esc(formatCapToken(econ.rawAllowance))}</small></td>`;
    }).join('');
    const subMetric = [
      ev.terminal_bench_score != null ? `TB ${formatValue(ev.terminal_bench_score)}%` : null,
      ev.atlas_score == null && ev.aa_score != null ? `AA ${formatValue(ev.aa_score)}` : null,
    ].filter(Boolean).join(' · ');
    return `<tr class="sub-row">
      <td class="sub-left"><strong>${esc(item.name)}</strong>${subMetric ? `<small class="sub-submetric">${esc(subMetric)}</small>` : ''}</td>
      <td class="score-cell sub-intel-cell" style="--fill:${Math.max(0, Math.min(100, ev.atlas_score ?? 0))}%">${ev.atlas_score != null ? `${formatValue(ev.atlas_score)}` : '<span class="zero-null">—</span>'}</td>
      <td>${ev.aa_cost_per_task != null ? money(ev.aa_cost_per_task) : '<span class="zero-null">—</span>'}</td>
      ${cells}
    </tr>`;
  }).join('');
  wrap.innerHTML = `<table class="sub-table"><caption class="sr-only">Cross-provider included tasks per month and USD quota comparison joined to Model Atlas intelligence and AA cost per task.</caption>
    <thead><tr><th scope="col" class="sub-left">Model</th><th scope="col">Atlas</th><th scope="col">AA $/task</th>${cols.map(([, label]) => `<th scope="col">${esc(label)}<small>tasks ($ quota)</small></th>`).join('')}</tr></thead>
    <tbody>${rowsHTML}</tbody></table>`;
  $('#sub-result-count').textContent = `${items.length} chat models across USD coding plans · cells show included tasks/month = Plan USD quota ÷ AA $/task`;
}

function renderSubTable() {
  const wrap = $('#sub-table-container');
  if (!wrap || !state.subs) return;
  if (state.subProvider === 'cross') { renderCrossProviderTable(); return; }
  const p = state.subs.providers[state.subProvider];
  if (!p) return;
  const plan = resolveProviderPlan(p, state.subPlan[state.subProvider]);
  const rows = selectSubscriptionModels(p.models, {
    query: $('#sub-search')?.value || '',
    filter: $('#sub-filter')?.value || '',
    sort: $('#sub-sort')?.value || 'smart:desc',
    provider: p,
    planId: plan.id,
  });
  if (!rows.length) {
    wrap.innerHTML = '<p class="empty">No models in this subscription match the active search or filter.</p>';
    $('#sub-result-count').textContent = `0 of ${p.models.length} listed models`;
    return;
  }
  const allEcon = rows.map(m => modelPlanEconomics(m, p, plan.id));
  const maxTasks = Math.max(10, ...allEcon.map(e => e.tasksPerMonth || 0));
  const logMax = Math.log10(maxTasks + 1);
  const colspan = 6;

  const body = rows.map((m, idx) => {
    const ev = m.evaluation || {};
    const econ = allEcon[idx];
    const subMeta = [
      m.zdr ? '0d ZDR' : null,
      m.training ? 'trains' : null,
      m.kind !== 'chat' ? m.kind : null,
    ].filter(Boolean).join(' · ');

    // Intelligence column: primary Atlas score + secondary TB / single-board context.
    const subScores = [
      ev.terminal_bench_score != null ? `TB ${formatValue(ev.terminal_bench_score)}%` : null,
      ev.atlas_score == null && ev.aa_score != null ? `AA ${formatValue(ev.aa_score)}` : null,
      ev.atlas_score == null && ev.aa_score == null && ev.arena_elo != null ? `Arena ${Math.round(ev.arena_elo)}` : null,
      ev.atlas_score == null && ev.livebench_score != null ? `LB ${formatValue(ev.livebench_score)}` : null,
    ].filter(Boolean).join(' · ');
    const intelHTML = ev.atlas_score != null
      ? `<strong>${formatValue(ev.atlas_score)}</strong> <small class="sub-rank">#${ev.atlas_rank}</small>${subScores ? `<small class="sub-submetric">${esc(subScores)}</small>` : ''}`
      : `<span class="zero-null">—</span>${subScores ? `<small class="sub-submetric">${esc(subScores)}</small>` : ''}`;

    // Plan USD Quota column.
    let quotaHTML = '<span class="zero-null">—</span>';
    if (econ.isLocked) {
      quotaHTML = `<span class="sub-locked-label">Locked on ${esc(plan.label)}</span>`;
    } else if (econ.isUnlimited) {
      quotaHTML = '<strong>Unlimited</strong><small class="sub-submetric">Zero quota burn</small>';
    } else if (econ.quotaUSD != null) {
      const subParts = [];
      if (econ.quota5hUSD != null) subParts.push(`$${formatValue(econ.quota5hUSD, 'number', econ.quota5hUSD % 1 ? 1 : 0)} / 5h`);
      if (econ.isSharedPool) subParts.push('shared pool');
      else if (econ.quotaMultiple != null && econ.quotaMultiple >= 1) subParts.push(`${formatValue(econ.quotaMultiple, 'number', econ.quotaMultiple % 1 ? 1 : 0)}× fee`);
      quotaHTML = `<strong>$${formatValue(econ.quotaUSD, 'number', econ.quotaUSD % 1 ? 2 : 0)}</strong><small class="sub-submetric">${esc(subParts.join(' · ') || '/mo cap')}</small>`;
    } else if (econ.rawAllowance != null) {
      quotaHTML = `<span>${esc(formatCapToken(econ.rawAllowance))}</span>`;
    }

    // Benchmarked Tasks in Quota column (Quota USD / AA $/task) with visual log runway bar.
    let runwayHTML = '<span class="zero-null">—</span>';
    if (econ.isLocked) {
      runwayHTML = '<span class="zero-null">—</span>';
    } else if (econ.isUnlimited && m.kind === 'chat') {
      runwayHTML = '<div class="runway-wrap"><div class="runway-bar runway-ok" style="--runway:100%"></div><strong>∞</strong> <small>tasks</small></div>';
    } else if (econ.tasksPerMonth != null) {
      const pct = Math.min(100, Math.max(6, Math.round(100 * Math.log10(econ.tasksPerMonth + 1) / logMax)));
      const tone = econ.tasksPerMonth < 10 ? 'runway-scarce' : econ.tasksPerMonth < 65 ? 'runway-mid' : 'runway-ok';
      const sub5h = econ.tasksPer5h != null ? `~${fmtTasks(econ.tasksPer5h)} / 5h` : (econ.effectiveCostPerTask != null ? `eff. ${money(econ.effectiveCostPerTask)}/task` : '');
      runwayHTML = `<div class="runway-wrap"><div class="runway-bar ${tone}" style="--runway:${pct}%"></div><div class="runway-nums"><strong>~${esc(fmtTasks(econ.tasksPerMonth))}</strong> <small>tasks/mo</small>${sub5h ? `<small class="sub-submetric">${esc(sub5h)}</small>` : ''}</div></div>`;
    } else if (m.est_requests_5h_go != null && plan.id === 'go') {
      runwayHTML = `<small class="sub-submetric">~${m.est_requests_5h_go.toLocaleString('en-US')} req / 5h</small>`;
    }

    const roleClass = econ.roleTone === 'ok' ? 'sub-pill-ok' : econ.roleTone === 'warn' ? 'sub-pill-warn' : 'sub-pill-muted';
    return `<tr class="sub-row${econ.isLocked ? ' is-locked' : ''}" data-model-id="${esc(m.id)}">
      <td class="sub-left sub-model-cell">
        <button type="button" class="sub-model-btn" data-sub-idx="${idx}" aria-expanded="${state.subExpanded === m.id}">${esc(m.name)}<span aria-hidden="true">${state.subExpanded === m.id ? '−' : '+'}</span></button>
        ${subMeta ? `<small class="sub-submetric">${esc(subMeta)}</small>` : ''}
      </td>
      <td class="score-cell sub-intel-cell" style="--fill:${Math.max(0, Math.min(100, ev.atlas_score ?? 0))}%">${intelHTML}</td>
      <td class="sub-cost-cell">${ev.aa_cost_per_task != null ? money(ev.aa_cost_per_task) : '<span class="zero-null">—</span>'}</td>
      <td class="sub-quota-cell">${quotaHTML}</td>
      <td class="sub-runway-cell">${runwayHTML}</td>
      <td class="sub-left"><span class="sub-pill ${roleClass}">${esc(econ.roleLabel)}</span></td>
    </tr>${state.subExpanded === m.id ? subModelDetailHTML(m, p, econ, colspan) : ''}`;
  }).join('');

  wrap.innerHTML = `<table class="sub-table"><caption class="sr-only">${esc(p.label)} (${esc(plan.label)}) cost per task vs USD quota vs intelligence.</caption>
    <thead><tr>
      <th scope="col" class="sub-left">Model</th>
      <th scope="col">Intelligence<small>Atlas · coding</small></th>
      <th scope="col">Cost / task<small>AA benchmark</small></th>
      <th scope="col">${esc(plan.label)} quota<small>USD ($${plan.monthly_usd}/mo)</small></th>
      <th scope="col">Tasks in quota<small>Quota $ ÷ $/task</small></th>
      <th scope="col" class="sub-left">Routing role</th>
    </tr></thead>
    <tbody>${body}</tbody></table>`;
  wrap.querySelectorAll('button[data-sub-idx]').forEach(btn => btn.addEventListener('click', () => {
    const row = rows[Number(btn.dataset.subIdx)];
    const idx = btn.dataset.subIdx;
    state.subExpanded = state.subExpanded === row.id ? null : row.id;
    renderSubTable();
    wrap.querySelector(`button[data-sub-idx="${idx}"]`)?.focus({preventScroll: true});
  }));
  wrap.querySelectorAll('button[data-jump-model]').forEach(btn => btn.addEventListener('click', () => {
    const model = rows.find(r => r.name === btn.dataset.jumpModel);
    jumpToBoardModel(btn.dataset.jumpModel, model?.evaluation);
  }));
  $('#sub-result-count').textContent = `${rows.length} of ${p.models.length} listed models on ${p.label} ${plan.label} ($${plan.monthly_usd}/mo) · tasks in quota = monthly USD allowance ÷ AA benchmark cost per task`;
}

function ensureSubscriptionsSection() {
  let section = $('#subscriptions');
  if (section) return section;
  section = document.createElement('section');
  section.id = 'subscriptions';
  section.className = 'subscriptions-section';
  section.setAttribute('aria-labelledby', 'subscriptions-heading');
  section.hidden = true;
  section.innerHTML = `<div class="section-heading sub-heading-bar">
      <div><h2 id="subscriptions-heading">Subscription economics &amp; routing</h2><p id="sub-qualification" class="sub-intro"></p></div>
      <div class="sub-links">Observed <strong id="sub-observed">—</strong> · <a href="../output/subscriptions.json" download>JSON ↓</a> · <a href="../output/subscriptions.csv" download>CSV ↓</a> · <a id="autorouter-link" href="https://github.com/Nan0pk/Autorouter" target="_blank" rel="noopener">Autorouter ↗</a></div>
    </div>
    <div class="sub-control-bar">
      <div id="sub-provider-tabs" class="lens-switch sub-tabs" role="group" aria-label="Subscription provider"></div>
      <label class="filter-label" id="sub-plan-wrap"><span>Plan tier</span><select id="sub-plan"></select></label>
    </div>
    <section id="sub-spotlight" class="sub-spotlight" aria-label="Subscription quota and intelligence highlights"></section>
    <div class="toolbar sub-toolbar">
      <label class="search-box"><span aria-hidden="true">⌕</span><input id="sub-search" type="search" placeholder="Search models…" aria-label="Search subscription models"></label>
      <label class="filter-label" id="sub-filter-wrap"><span>Show</span><select id="sub-filter">
        <option value="">All listed models</option><option value="priced">With AA $/task &amp; quota</option><option value="chat">Unlocked chat + tools</option><option value="hermes_eligible">Hermes AutoRouter eligible</option><option value="hermes_no_training">No-training default</option><option value="hermes_zdr">Strict 0d ZDR</option><option value="routine_high">Routine workhorses</option><option value="specialist">Frontier specialists</option><option value="auxiliary">Decision &amp; embedding</option>
      </select></label>
      <label class="filter-label"><span>Sort by</span><select id="sub-sort">
        <option value="smart:desc">Quota × Intelligence ↓</option><option value="tasks_per_mo:desc">Tasks in quota ↓</option><option value="atlas_score:desc">Intelligence (Atlas) ↓</option><option value="aa_cost_per_task:asc">AA cost / task ↑</option><option value="quota_usd:desc">Plan USD quota ↓</option><option value="terminal_bench_score:desc">Terminal-Bench % ↓</option><option value="est_requests_5h_go:desc">5h est. requests ↓</option><option value="output_per_m:asc">Output $/1M ↑</option>
      </select></label>
    </div>
    <div id="sub-table-container" class="table-container sub-table-wrap" aria-live="polite"></div>
    <div class="sub-footnote"><span id="sub-result-count"></span></div>
    <details class="source-details sub-drawer"><summary>All 8 coding subscriptions &amp; inference plans compared</summary><div id="sub-provider-matrix" class="table-container sub-matrix-wrap"></div></details>
    <details class="source-details sub-drawer"><summary>AutoRouter configuration (Hermes 2-slot &amp; OpenCode gate-router ladder)</summary><div id="sub-harnesses" class="sub-harnesses"></div></details>`;
  ($('#sources') || $('#leaderboard'))?.before?.(section);
  if (!section.isConnected) $('main')?.appendChild(section);
  section.querySelector('#sub-plan')?.addEventListener('change', e => {
    state.subPlan[state.subProvider] = e.target.value;
    renderSubSpotlight();
    renderSubTable();
  });
  section.querySelector('#sub-search')?.addEventListener('input', () => renderSubTable());
  section.querySelector('#sub-filter')?.addEventListener('change', () => renderSubTable());
  section.querySelector('#sub-sort')?.addEventListener('change', () => renderSubTable());
  return section;
}

function syncSubscriptions() {
  const section = ensureSubscriptionsSection();
  if (!state.rawSubs || !state.data?.boards?.atlas) {
    state.subs = null;
    section.hidden = true;
    if (state.board === 'subscriptions' && state.data?.boards?.atlas) changeBoard('atlas');
    else if (state.data?.boards) renderTabs();
    return;
  }
  state.subs = reconcileSubscriptions(state.rawSubs, state.data, state.data.boards.atlas, new Date());
  section.hidden = false;
  $('#sub-observed').textContent = friendlyDate(state.subs.observed_at) || state.subs.observed_at || '—';
  $('#sub-qualification').textContent = state.subs.qualification || '';
  const arURL = safeURL(state.subs.autorouter?.repo);
  if ($('#autorouter-link') && arURL) $('#autorouter-link').href = arURL;
  renderSubTabs();
  renderSubPlanPicker();
  renderSubSpotlight();
  renderSubTable();
  renderSubMatrix();
  renderSubHarnesses();
  const requested = new URLSearchParams(location.search).get('board');
  if (requested === 'subscriptions' || location.hash === '#subscriptions') {
    changeBoard('subscriptions');
  } else {
    renderTabs();
  }
}

async function loadSubscriptions(fresh = false) {
  try {
    const response = await fetch('../output/subscriptions.json', fresh ? {cache: 'no-store'} : {});
    if (!response.ok) throw new Error('Subscriptions unavailable');
    const payload = await response.json();
    if (payload?.schema_version !== 1 || !payload?.providers) throw new Error('Invalid subscription schema');
    state.rawSubs = payload;
    syncSubscriptions();
  } catch {
    state.rawSubs = null;
    syncSubscriptions();
  }
}

$('header nav a[href="#subscriptions"]')?.addEventListener('click', event => {
  if (state.subs) {
    event.preventDefault();
    changeBoard('subscriptions');
  }
});
$('#sub-plan')?.addEventListener('change', e => {
  state.subPlan[state.subProvider] = e.target.value;
  renderSubSpotlight();
  renderSubTable();
});
$('#sub-search')?.addEventListener('input', () => renderSubTable());
$('#sub-filter')?.addEventListener('change', () => renderSubTable());
$('#sub-sort')?.addEventListener('change', () => renderSubTable());
$('#search').addEventListener('input', () => { state.page = 0; renderRows(); });
for (const selector of ['#filter', '#sort']) $(selector).addEventListener('change', () => { state.page = 0; renderRows(); });
$('#previous').addEventListener('click', () => { state.page--; renderRows(); });
$('#next').addEventListener('click', () => { state.page++; renderRows(); });
$('#reload').addEventListener('click', () => { load(true); loadAudit(); loadSubscriptions(true); });
load(); loadAudit(); loadSubscriptions();
