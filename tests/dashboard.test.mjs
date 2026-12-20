import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {atlasHierarchy} from '../dashboard/hierarchy.js';
import * as helpers from '../dashboard/model.js';
import {atlasExport, atlasCSV} from '../dashboard/export.mjs';

const {selectRows, formatValue, boardFreshness, escapeHTML, safeURL, otherMatches, valueFrontier, spotlightPicks} = helpers;
const baseBoard = {
  label: 'Test evaluator', version: 'Test v1', subtitle: 'Test only', metric: 'Score', unit: 'points',
  decimals: 1, published_at: null, observed_at: '2026-11-03', status: 'available',
  url: 'https://example.test/board', source: 'https://example.test/board', methodology_url: 'https://example.test/method',
  qualification: 'Fixture; not real model evaluations.', warnings: [], n_scored: 3,
  columns: [{key:'provider',label:'Creator',type:'text'}, {key:'cost_per_task',label:'$/task',type:'money'}],
  rows: [{id:'a-high',model:'Model A (high)',rank:1,score:50,provider:'Lab A',cost_per_task:null},
         {id:'a-max',model:'Model A (max)',rank:1,score:50,provider:'Lab A',cost_per_task:2},
         {id:'b',model:'Model B',rank:3,score:0,provider:'Lab B',cost_per_task:0},
         {id:'c',model:'Model C',rank:null,score:null,provider:'Lab C',cost_per_task:null}],
};
const fixture = () => ({schema_version:1, generated_at:'2026-11-03T12:00:00Z', default_board:'artificial_analysis',
  freshness:{warn_after_days:14,expire_after_days:90},
  boards:{artificial_analysis:structuredClone(baseBoard), terminal_bench:{...structuredClone(baseBoard),label:'Systems',
    columns:[{key:'harness',label:'Agent harness',type:'text'}],n_scored:1,
    rows:[{id:'a-agent',model:'Model A (max)',harness:'Agent X',rank:1,score:42}]}},
});

test('source ranks, effort settings, ties and absent data survive filtering', () => {
  const rows = selectRows(baseBoard, {query:'Model A'});
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => r.rank), [1,1]);
  assert.equal(selectRows(baseBoard, {query:'model b'})[0].rank, 3);
  assert.equal(selectRows(baseBoard, {filter:'Lab B'})[0].score, 0);
  assert.equal(baseBoard.rows.length, 4);
});

test('cost sorting never turns missing cost into free', () => {
  const rows = selectRows(baseBoard, {sort:'cost_per_task:asc'});
  assert.equal(rows[0].model, 'Model B');
  assert.equal(rows[1].model, 'Model A (max)');
  assert.equal(rows.at(-1).cost_per_task, null);
  assert.equal(formatValue(null, 'money'), '—');
  assert.equal(formatValue(0, 'number'), '0.0');
});

test('age progresses on the client even without rebuilding the static JSON', () => {
  const policy = {warn_after_days:14,expire_after_days:90};
  assert.equal(boardFreshness(baseBoard, policy, new Date('2026-11-03T23:00:00Z')), 'available');
  assert.equal(boardFreshness(baseBoard, policy, new Date('2026-11-18T00:00:00Z')), 'stale');
  assert.equal(boardFreshness(baseBoard, policy, new Date('2027-03-01T00:00:00Z')), 'expired');
  assert.equal(boardFreshness({...baseBoard, published_at:'2025-01-01'}, policy, new Date('2026-11-03')), 'expired');
  assert.equal(boardFreshness({...baseBoard, observed_at:'garbage'}, policy), 'invalid');
});

test('unsafe source links and names cannot create HTML', () => {
  assert.equal(safeURL('javascript:alert(1)'), null);
  assert.equal(safeURL('https://example.test/'), 'https://example.test/');
  assert.equal(escapeHTML('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});

test('cross-source discovery is independent of benchmark eligibility', () => {
  const data = fixture();
  assert.equal(otherMatches(data.boards, 'artificial_analysis', 'model a')[0].count, 1);
  assert.deepEqual(otherMatches(data.boards, 'artificial_analysis', ''), []);
});

async function page(data = fixture(), failing = false, query = '?board=artificial_analysis', setupWindow = () => {}) {
  const html = await readFile(new URL('../dashboard/index.html', import.meta.url), 'utf8');
  const source = await readFile(new URL('../dashboard/app.js', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {url:'https://atlas.test/dashboard/' + query, runScripts:'outside-only'});
  const win = dom.window;
  setupWindow(win);
  Object.assign(win, helpers, {esc:helpers.escapeHTML, atlasHierarchy});
  win.fetch = async url => {
    if (failing) return {ok:false,status:503};
    return {ok:true, json:async () => url.endsWith('leaderboards.json') ? structuredClone(data) : {
      quality:{status:'withheld',roster_size:8,blockers:['Math evidence is absent.']},cohort_size:3,
    }};
  };
  win.eval(source.replace(/^import .*;$/gm, ''));
  await new Promise(resolve => setImmediate(resolve));
  return {dom, win, doc:win.document};
}

test('dashboard renders native ranks and explicit unknown dates, not synthetic fallback', async () => {
  const {win, doc} = await page();
  assert.equal(doc.querySelectorAll('.model-row').length, 4);
  assert.match(doc.querySelector('#freshness').textContent, /Evaluation date unknown/);
  assert.match(doc.querySelector('#composite-audit').textContent, /withheld/);
  assert.equal(doc.querySelector('#entry-count').textContent, '4');
  win.close();
});

test('source switching, searching and expanding evidence work', async () => {
  const {win, doc} = await page();
  const input = doc.querySelector('#search'); input.value = 'Model B';
  input.dispatchEvent(new win.Event('input'));
  assert.equal(doc.querySelectorAll('.model-row').length, 1);
  assert.equal(doc.querySelector('.rank').textContent, '3');
  input.value = ''; input.dispatchEvent(new win.Event('input'));
  doc.querySelector('.model-name').click();
  assert.match(doc.querySelector('.detail-row').textContent, /Not supplied — none estimated/);
  doc.querySelector('#source-choice').value = 'terminal_bench';
  doc.querySelector('#source-choice').dispatchEvent(new win.Event('change'));
  assert.equal(doc.querySelectorAll('.model-row').length, 1);
  assert.match(doc.querySelector('#table-container').textContent, /Agent X/);
  assert.match(win.location.search, /board=terminal_bench/);
  assert.equal(doc.querySelector('#filter-label').textContent, 'Harness');
  win.close();
});

test('empty search state does not masquerade as no live data', async () => {
  const {win, doc} = await page();
  const search = doc.querySelector('#search'); search.value = 'no-such-model';
  search.dispatchEvent(new win.Event('input'));
  assert.match(doc.querySelector('#table-container').textContent, /No entries match/);
  assert.equal(doc.querySelector('#next').disabled, true);
  win.close();
});

test('pagination works without re-numbering score ranks', async () => {
  const data = fixture();
  data.boards.artificial_analysis.rows = Array.from({length:31}, (_,i) => ({id:String(i),model:`Model ${i}`,rank:i+1,score:100-i}));
  data.boards.artificial_analysis.n_scored = 31;
  const {win, doc} = await page(data);
  assert.equal(doc.querySelectorAll('.model-row').length, 25);
  doc.querySelector('#next').click();
  assert.equal(doc.querySelectorAll('.model-row').length, 6);
  assert.equal(doc.querySelector('.rank').textContent, '26');
  assert.equal(doc.querySelector('#next').disabled, true);
  doc.querySelector('#previous').click();
  assert.equal(doc.querySelector('.rank').textContent, '1');
  win.close();
});

test('untrusted model markup is rendered as text', async () => {
  const data = fixture(); data.boards.artificial_analysis.rows[0].model = '<img src=x onerror="alert(1)">';
  const {win, doc} = await page(data);
  assert.equal(doc.querySelector('#table-container img'), null);
  assert.match(doc.querySelector('#table-container').textContent, /<img src=x/);
  win.close();
});

test('HTTP failure has a recoverable error and no substitute rankings', async () => {
  const {win, doc} = await page(fixture(), true);
  assert.match(doc.querySelector('.error').textContent, /HTTP 503/);
  assert.equal(doc.querySelectorAll('.model-row').length, 0);
  assert.equal(doc.querySelector('#reload').disabled, false);
  win.close();
});

test('Atlas computes tie-aware percentiles, aggregates settings once and isolates systems', () => {
  const data = fixture();
  data.boards.arena_text = structuredClone(baseBoard);
  data.boards.arena_text.rows[1].model = 'Model A (max)';
  data.boards.arena_text.rows[0].score = 100;
  data.boards.arena_text.rows.push({id:'a-fb', model:'Model A (max, Default Fallback)', rank:2, score:50, provider:'Lab A'});
  const now = new Date('2026-11-04');
  const models = atlasHierarchy(data.boards, data.freshness, false, now);
  assert.equal(models.n_scored, 2);
  assert.deepEqual(models.rows.find(r => r.model === 'Model A').evidence.map(e => e.observations.length), [2, 3]);
  assert.equal(models.rows.find(r => r.model === 'Model B').score, 0);
  const effort = atlasHierarchy(data.boards, data.freshness, true, now);
  assert.equal(effort.n_scored, 2);
  const high = effort.rows.find(r => r.model === 'Model A (high)');
  // Tied on AA (50 each side of a tie), separated on Arena: 100 beats 50.
  assert.deepEqual([high.rank, high.artificial_analysis, high.arena_text, high.score], [1, 50, 100, 75]);
  assert.equal(effort.rows.find(r => r.model === 'Model A (max)').score, 25);
  // AA's default-fallback label is the same setting, not a separate configuration.
  assert.equal(effort.rows.find(r => r.model === 'Model A (max)').evidence[1].observations.length, 2);
  data.boards.arena_text.published_at = '2020-01-01';
  assert.equal(atlasHierarchy(data.boards, data.freshness, true, now).n_scored, 0);
});

test('Atlas joins evaluators by canonical name and reviewed aliases, never by loose matching', () => {
  const data = fixture();
  const now = new Date('2026-11-04');
  const rows = names => names.map(([model, score], i) => ({id: `r${i}`, model, rank: null, score, provider: 'Lab'}));
  data.boards.artificial_analysis.rows = rows([['MiniMax-M3.1-Flash', 10], ['Command R', 5], ['Qwen3.8-Max', 8], ['Foo-Bar (High)', 3]]);
  data.boards.arena_text = {...structuredClone(baseBoard),
    rows: rows([['MiniMax M3.1 Flash', 20], ['Command R+', 7], ['Qwen 3.8 Max', 9], ['Foo Bar (high)', 4]])};
  const aliases = {'qwen 3.8 max': 'qwen3.8 max'};
  const atlas = atlasHierarchy(data.boards, data.freshness, false, now, aliases);
  const sources = model => atlas.rows.filter(r => r.model === model).map(r => r.evidence.length);
  assert.deepEqual(sources('MiniMax-M3.1-Flash'), [2]);
  assert.deepEqual(sources('Qwen3.8-Max'), [2]);
  assert.deepEqual([sources('Command R'), sources('Command R+')], [[1], [1]]);
  assert.equal(atlasHierarchy(data.boards, data.freshness, false, now).rows.filter(r => /qwen/i.test(r.model)).length, 2);
  const effort = atlasHierarchy(data.boards, data.freshness, true, now, aliases);
  assert.deepEqual(effort.rows.map(r => r.evidence.length), [2]);
});

test('single-evaluator padding cannot move the percentiles of shared models', () => {
  const data = fixture();
  const now = new Date('2026-11-04');
  data.boards.arena_text = structuredClone(baseBoard);
  data.boards.arena_text.rows[0].score = 100;
  const before = atlasHierarchy(data.boards, data.freshness, false, now);
  for (let i = 0; i < 100; i++) data.boards.arena_text.rows.push({id: `old${i}`, model: `Old ${i}`, rank: null, score: -i, provider: 'Lab'});
  const after = atlasHierarchy(data.boards, data.freshness, false, now);
  const view = h => h.rows.filter(r => r.rank).map(r => [r.model, r.arena_text, r.score]);
  assert.deepEqual(view(after), view(before));
  // Placed against the shared field (A at 75, B at 0): ties B, so half a step above the bottom.
  assert.equal(after.rows.find(r => r.model === 'Old 0').arena_text, 25);
});

test('field offsets stop a model gaining from a stronger board it skipped', () => {
  const data = fixture();
  const now = new Date('2026-11-04');
  const board = models => ({...structuredClone(baseBoard),
    rows: models.map((m, i) => ({id: m, model: m, rank: null, score: 10 - i, provider: 'Lab'}))});
  data.boards.artificial_analysis = board(['M1', 'M2', 'M3', 'M4', 'M5']);
  data.boards.arena_text = board(['M1', 'M2', 'M3', 'M4', 'M5']);
  data.boards.livebench = board(['M1', 'M2', 'M3']);  // only the strong models: a harder field
  const atlas = atlasHierarchy(data.boards, data.freshness, false, now);
  const row = model => atlas.rows.find(r => r.model === model);
  assert.ok(atlas.offsets.livebench < 0);
  assert.ok(Math.abs(Object.values(atlas.offsets).reduce((a, b) => a + b, 0)) < 1e-9);
  assert.equal(row('M1').score, 100);  // scored everywhere: the plain mean
  assert.equal(row('M3').score, 33.3);
  // M4 sits at the 25th percentile of the two weaker fields; without the offset it would score 25.
  assert.ok(row('M4').score < 25);
  assert.deepEqual(atlas.rows.filter(r => r.rank).sort((a, b) => a.rank - b.rank).map(r => r.model), ['M1', 'M2', 'M3', 'M4', 'M5']);
});

test('default dashboard shows the Atlas ranking and exact effort evidence', async () => {
  const data = fixture();
  data.boards.livebench = structuredClone(baseBoard);
  for (const board of Object.values(data.boards)) board.observed_at = new Date().toISOString().slice(0, 10);
  const {win, doc} = await page(data, false, '');
  assert.equal(doc.querySelector('#board-title').textContent, 'Model hierarchy');
  assert.equal(doc.querySelector('.model-name').textContent, 'Model A+');
  doc.querySelector('[data-board="effort"]').click();
  assert.equal(doc.querySelectorAll('.model-row').length, 2);
  assert.deepEqual([...doc.querySelectorAll('.rank')].map(td => td.textContent), ['1', '1']);
  doc.querySelector('.model-name').click();
  assert.match(doc.querySelector('.detail-row').textContent, /Model A .* · 50/);
  win.close();
});

test('ranking coverage, one-source filter, and fetch health stay distinct', async () => {
  const data = fixture();
  data.boards.arena_text = structuredClone(baseBoard);
  data.boards.arena_text.rows = data.boards.arena_text.rows.filter(r => r.model !== 'Model B');
  data.boards.arena_text.rows.push({id:'other', model:'Model D', score:20});
  // Percentiles need a shared field of at least two models.
  for (const b of [data.boards.artificial_analysis, data.boards.arena_text]) b.rows.push({id:'e', model:'Model E', score:60});
  for (const b of Object.values(data.boards)) b.observed_at = new Date().toISOString().slice(0, 10);
  data.boards.arena_text.last_fetch = {status:'failed', attempted_at:new Date().toISOString()};
  const {win, doc} = await page(data, false, '');
  assert.equal(doc.querySelectorAll('.model-row').length, 2);
  assert.equal(doc.querySelector('.coverage').textContent, '2 evaluators');
  assert.equal(doc.querySelectorAll('.heat-tile').length, 4);
  assert.match(doc.querySelector('#warnings').textContent, /available · last fetch failed/);
  assert.match(doc.querySelector('#source-health').textContent, /PublishedUnknown/);
  const filter = doc.querySelector('#filter');
  filter.value = 'single';
  filter.dispatchEvent(new win.Event('change'));
  assert.equal(doc.querySelectorAll('.model-row').length, 2);
  assert.equal(doc.querySelector('.rank').textContent, '—');
  assert.equal(doc.querySelectorAll('.heat--1').length, 2);
  assert.equal(doc.querySelectorAll('.heat-tile.heat-0').length, 2);
  assert.match(doc.querySelector('.heat-tile.heat-0').textContent, /0\.0/);
  win.close();
});

test('Atlas shows task prices, sorts missing prices last and keeps success costs separate', async () => {
  const data = fixture();
  const aa = data.boards.artificial_analysis;
  aa.rows[0].cost_per_task = 1;
  aa.rows[2].cost_per_task = null;
  data.boards.livebench = structuredClone(aa);
  data.boards.livebench.rows[0].cost_per_success = 2.345;
  for (const b of Object.values(data.boards)) b.observed_at = new Date().toISOString().slice(0, 10);
  const {win, doc} = await page(data, false, '');
  const cells = () => [...doc.querySelectorAll('td[data-source="cost_per_task"]')].map(c => c.textContent);
  assert.deepEqual(cells(), ['$1.50', '—']);
  doc.querySelector('.model-name').click();
  assert.match(doc.querySelector('.detail-row').textContent, /\$1\.00\/task/);
  assert.match(doc.querySelector('.detail-row').textContent, /\$2\.345\/successful task/);
  doc.querySelector('[data-board="effort"]').click();
  const sort = doc.querySelector('#sort');
  sort.value = 'cost_per_task:asc';
  sort.dispatchEvent(new win.Event('change'));
  assert.deepEqual(cells(), ['$1.00', '$2.00']);
  win.close();
});

test('cached pre-heatmap markup works on browsers without findLastIndex', async () => {
  const data = fixture();
  data.boards.arena_text = structuredClone(baseBoard);
  for (const b of Object.values(data.boards)) b.observed_at = new Date().toISOString().slice(0, 10);
  const {doc, win} = await page(data, false, '', browser => {
    browser.document.querySelector('#heat-key').remove();
    browser.Array.prototype.findLastIndex = undefined;
  });
  assert.ok(doc.querySelector('.model-row'));
  assert.equal(doc.querySelectorAll('#heat-key').length, 1);
  assert.ok(doc.querySelector('.heat-4'));
  doc.querySelector('[data-board="effort"]').click();
  assert.ok(doc.querySelector('.heat-tile'));
  win.close();
});

test('the Atlas export publishes the same ranking the dashboard shows', () => {
  const data = fixture();
  data.boards.arena_text = structuredClone(baseBoard);
  data.boards.arena_text.rows[0].model = 'Model, "A" (high)';
  const now = new Date('2026-11-04');
  const report = atlasExport(data, now);
  const page = atlasHierarchy(data.boards, data.freshness, false, now);
  assert.deepEqual(report.models.rows.map(r => [r.model, r.atlas_score]),
    page.rows.filter(r => r.rank).sort((a, b) => a.rank - b.rank).map(r => [r.model, r.score]));
  const csv = atlasCSV(report).trim().split('\n');
  assert.match(csv[0], /^view,rank,model,atlas_score,evaluators,/);
  assert.equal(csv.length, 1 + report.models.n_ranked + report.effort_levels.n_ranked);
});

test('atlas CSV survives an empty Atlas view without a misaligned header', () => {
  const data = fixture();
  data.boards.arena_text = structuredClone(baseBoard);
  data.boards.arena_text.published_at = '2020-01-01';  // expires the shared two-evaluator field
  const report = atlasExport(data, new Date('2026-11-04'));
  assert.equal(report.models.n_ranked, 0);
  const lines = atlasCSV(report).trim().split('\n');
  assert.equal(lines[0], 'view,rank');  // a valid header even with zero ranked rows anywhere
  for (const line of lines.slice(1)) assert.equal(line.split(',').length, lines[0].split(',').length);
});

test('value frontier keeps only models nothing beats on both score and price', () => {
  const row = (id, rank, score, cost) => ({id, model: id, rank, score, cost_per_task: cost});
  const rows = [row('top', 1, 95, 3), row('pricey', 2, 90, 9), row('mid', 3, 80, 1.5), row('cheap', 4, 70, 0.5),
    row('free', 5, 60, 0), row('unpriced', 6, 65, null), row('unranked', null, 99, 0.1), row('tie', 7, 70, 0.5)];
  const {priced, frontier} = valueFrontier(rows);
  assert.deepEqual(frontier.map(r => r.id), ['cheap', 'mid', 'top']);  // 'tie' adds nothing; $0 cannot be plotted on a log axis
  assert.equal(priced.length, 5);
  assert.deepEqual(spotlightPicks(rows).map(p => [p.key, p.row.id]), [['top', 'top'], ['budget', 'cheap'], ['value', 'free']]);
  // The leader is also the cheapest of the top 10: it is shown once.
  rows[0].cost_per_task = 0.2;
  assert.deepEqual(spotlightPicks(rows).map(p => p.key), ['top', 'value']);
});

test('spotlight shows on Atlas views only and never invents a price', async () => {
  const data = fixture();
  data.boards.arena_text = structuredClone(baseBoard);
  for (const b of Object.values(data.boards)) b.observed_at = new Date().toISOString().slice(0, 10);
  const {win, doc} = await page(data, false, '');
  assert.equal(doc.querySelector('#spotlight').hidden, false);
  assert.equal(doc.querySelector('.pick-top h3').textContent, 'Model A');
  assert.equal(doc.querySelectorAll('.medal').length, 2);
  assert.ok(!doc.querySelector('.value-map'));  // fewer than three priced models: no chart
  doc.querySelector('#source-choice').value = 'arena_text';
  doc.querySelector('#source-choice').dispatchEvent(new win.Event('change'));
  assert.equal(doc.querySelector('#spotlight').hidden, true);
  win.close();
});

test('index.html version stamps match the shipped CSS and JS, so returning visitors get new code', async () => {
  const {createHash} = await import('node:crypto');
  const html = await readFile(new URL('../dashboard/index.html', import.meta.url), 'utf8');
  for (const file of ['styles.css', 'app.js']) {
    const body = await readFile(new URL(`../dashboard/${file}`, import.meta.url));
    const stamp = createHash('sha256').update(body).digest('hex').slice(0, 10);
    assert.match(html, new RegExp(`${file.replace('.', '\\.')}\\?v=${stamp}`), `bump ${file}?v= to ${stamp}`);
  }
});

test('per-board freshness windows match each publisher cadence', () => {
  const policy = {warn_after_days: 14, expire_after_days: 90};
  const now = new Date('2026-11-26T00:00:00Z');
  const board = {...baseBoard, published_at: '2026-11-11',
    freshness: {warn_after_days: 28, expire_after_days: 90}};
  assert.equal(boardFreshness(board, policy, now), 'available');
  assert.equal(boardFreshness({...board, freshness: undefined}, policy, now), 'stale');
  assert.equal(boardFreshness({...board, freshness: {warn_after_days: 3, expire_after_days: 10}}, policy, now), 'expired');
});

test('published subscriptions.json matches live client reconcileSubscriptions and clears expired boards', async () => {
  const leaderboards = JSON.parse(await readFile(new URL('../output/leaderboards.json', import.meta.url), 'utf8'));
  const published = JSON.parse(await readFile(new URL('../output/subscriptions.json', import.meta.url), 'utf8'));
  const now = new Date(leaderboards.generated_at || Date.now());
  const atlas = atlasHierarchy(leaderboards.boards, leaderboards.freshness, false, now, leaderboards.aliases || {});
  const live = helpers.reconcileSubscriptions(published, leaderboards, atlas, now);
  for (const [pid, p] of Object.entries(published.providers)) {
    const liveModels = live.providers[pid].models;
    assert.equal(liveModels.length, p.models.length);
    for (let i = 0; i < p.models.length; i++) {
      const a = p.models[i].evaluation, b = liveModels[i].evaluation;
      assert.deepEqual(
        [b.atlas_rank, b.atlas_score, b.aa_score, b.aa_cost_per_task, b.arena_elo, b.livebench_score, b.terminal_bench_score],
        [a.atlas_rank, a.atlas_score, a.aa_score, a.aa_cost_per_task, a.arena_elo, a.livebench_score, a.terminal_bench_score],
        `mismatch for ${pid}:${p.models[i].id}`,
      );
    }
  }
  // When snapshots expire in the future without a rebuild, subscription scores clear rather than staying frozen.
  const future = new Date(now.getTime() + 365 * 86400_000);
  const expiredAtlas = atlasHierarchy(leaderboards.boards, leaderboards.freshness, false, future, leaderboards.aliases || {});
  const expiredLive = helpers.reconcileSubscriptions(published, leaderboards, expiredAtlas, future);
  for (const p of Object.values(expiredLive.providers)) {
    for (const m of p.models) {
      assert.equal(m.evaluation.atlas_score, null);
      assert.equal(m.evaluation.aa_score, null);
      assert.equal(m.evaluation.arena_elo, null);
      assert.equal(m.evaluation.livebench_score, null);
      assert.equal(m.evaluation.terminal_bench_score, null);
    }
  }
});

test('subscription model filtering and sorting never turn missing scores or costs into zero', async () => {
  const published = JSON.parse(await readFile(new URL('../output/subscriptions.json', import.meta.url), 'utf8'));
  const goModels = published.providers.opencode_go.models;
  assert.equal(goModels.length, 37);
  assert.equal(helpers.selectSubscriptionModels(goModels, {filter: 'hermes_eligible'}).length, 29);
  assert.equal(helpers.selectSubscriptionModels(goModels, {filter: 'hermes_no_training'}).length, 27);
  assert.equal(helpers.selectSubscriptionModels(goModels, {filter: 'hermes_zdr'}).length, 22);
  assert.equal(helpers.selectSubscriptionModels(goModels, {filter: 'auxiliary'}).length, 6);
  const byCost = helpers.selectSubscriptionModels(goModels, {sort: 'aa_cost_per_task:asc'});
  const priced = byCost.filter(m => m.evaluation.aa_cost_per_task != null);
  for (let i = 1; i < priced.length; i++) {
    assert.ok(priced[i - 1].evaluation.aa_cost_per_task <= priced[i].evaluation.aa_cost_per_task);
  }
  assert.equal(byCost.at(-1).evaluation.aa_cost_per_task, null);
});

test('modelPlanEconomics, subscriptionFrontier, and spotlight picks compute exact USD quota ÷ $/task math without inventing values', () => {
  const provider = {
    plans: [
      {id: 'go', label: 'Go', monthly_usd: 10, api_eligible: true, window_5h_fraction: 0.2},
      {id: 'plus', label: 'Go Plus', monthly_usd: 40, api_eligible: true, window_5h_fraction: 0.2},
    ],
  };
  const ceiling = {id: 'ceil', name: 'Ceiling', kind: 'chat', allowances: {go: 15, plus: 60}, evaluation: {atlas_score: 86, atlas_rank: 1, aa_cost_per_task: 7.5}};
  const sweet = {id: 'sweet', name: 'Sweet', kind: 'chat', allowances: {go: 60, plus: 240}, evaluation: {atlas_score: 70, atlas_rank: 5, aa_cost_per_task: 3.0}};
  const dominated = {id: 'dom', name: 'Dominated', kind: 'chat', allowances: {go: 30, plus: 120}, evaluation: {atlas_score: 62, atlas_rank: 9, aa_cost_per_task: 3.0}};
  const workhorse = {id: 'work', name: 'Workhorse', kind: 'chat', allowances: {go: 100, plus: 400}, evaluation: {atlas_score: 48, atlas_rank: 14, aa_cost_per_task: 0.5}};
  const locked = {id: 'lock', name: 'Locked', kind: 'chat', allowances: {go: null, plus: 45}, evaluation: {atlas_score: 90, atlas_rank: 1, aa_cost_per_task: 5.0}};
  const unpriced = {id: 'unp', name: 'Unpriced', kind: 'chat', allowances: {go: 60, plus: 240}, evaluation: {atlas_score: 55, atlas_rank: 12, aa_cost_per_task: null}};

  const econGo = helpers.modelPlanEconomics(sweet, provider, 'go');
  assert.equal(econGo.quotaUSD, 60);
  assert.equal(econGo.quota5hUSD, 12);
  assert.equal(econGo.tasksPerMonth, 20);
  assert.equal(econGo.tasksPer5h, 4);
  assert.equal(econGo.effectiveCostPerTask, 0.5);
  assert.equal(econGo.quotaMultiple, 6);

  const econPlus = helpers.modelPlanEconomics(sweet, provider, 'plus');
  assert.equal(econPlus.quotaUSD, 240);
  assert.equal(econPlus.tasksPerMonth, 80);

  const econLocked = helpers.modelPlanEconomics(locked, provider, 'go');
  assert.equal(econLocked.isLocked, true);
  assert.equal(econLocked.tasksPerMonth, null);
  assert.equal(helpers.modelPlanEconomics(locked, provider, 'plus').tasksPerMonth, 9);
  assert.equal(helpers.modelPlanEconomics(unpriced, provider, 'go').tasksPerMonth, null);

  const rows = [ceiling, sweet, dominated, workhorse, locked, unpriced].map(m => helpers.modelPlanEconomics(m, provider, 'go'));
  const {frontier} = helpers.subscriptionFrontier(rows, 'tasks');
  assert.deepEqual(frontier.map(r => r.model.id), ['ceil', 'sweet', 'work']);

  const {frontier: costFrontier} = helpers.subscriptionFrontier(rows, 'cost');
  assert.deepEqual(costFrontier.map(r => r.model.id), ['work', 'sweet', 'ceil']);

  const picks = helpers.subscriptionSpotlightPicks(rows);
  assert.deepEqual(picks.map(p => [p.key, p.item.model.id]), [['top', 'ceil'], ['value', 'sweet'], ['budget', 'work']]);

  // Shared pool USD plans compute tasks against pool_usd_monthly.
  const poolProvider = {plans: [{id: 'pro', label: 'Pro', monthly_usd: 20, api_eligible: true, shared_pool: true, pool_usd_monthly: 60}]};
  const poolEcon = helpers.modelPlanEconomics({id: 'm', name: 'M', kind: 'chat', allowances: {pro: 'pool'}, evaluation: {atlas_score: 60, aa_cost_per_task: 1.5}}, poolProvider, 'pro');
  assert.equal(poolEcon.isSharedPool, true);
  assert.equal(poolEcon.quotaUSD, 60);
  assert.equal(poolEcon.tasksPerMonth, 40);
});

test('dashboard renders interactive Subscription economics section, plan-tier switcher, quota SVG map, and escapes markup', async () => {
  const leaderboards = JSON.parse(await readFile(new URL('../output/leaderboards.json', import.meta.url), 'utf8'));
  const subs = JSON.parse(await readFile(new URL('../output/subscriptions.json', import.meta.url), 'utf8'));
  const targetModel = subs.providers.opencode_go.models.find(m => m.id === 'kimi-k3.1-pro') || subs.providers.opencode_go.models[0];
  targetModel.notes = '<img src=x onerror="alert(1)">';
  const html = await readFile(new URL('../dashboard/index.html', import.meta.url), 'utf8');
  const source = await readFile(new URL('../dashboard/app.js', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {url: 'https://atlas.test/dashboard/', runScripts: 'outside-only'});
  const win = dom.window;
  const RealDate = Date;
  const refNow = leaderboards.generated_at || '2026-12-04T12:00:00Z';
  win.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [refNow])); }
    static UTC(...args) { return RealDate.UTC(...args); }
    static parse(...args) { return RealDate.parse(...args); }
  };
  Object.assign(win, helpers, {esc: helpers.escapeHTML, atlasHierarchy});
  win.fetch = async url => ({
    ok: true,
    json: async () => url.endsWith('leaderboards.json')
      ? structuredClone(leaderboards)
      : url.endsWith('subscriptions.json')
        ? structuredClone(subs)
        : {quality: {status: 'withheld', roster_size: 8, blockers: ['Math evidence is absent.']}, cohort_size: 3},
  });
  win.eval(source.replace(/^import .*;$/gm, ''));
  await new Promise(resolve => setImmediate(resolve));
  const doc = win.document;

  assert.equal(doc.querySelector('#subscriptions').hidden, false);
  assert.ok(doc.querySelector('#board-tabs [data-board="subscriptions"]'));
  assert.equal(doc.querySelectorAll('.sub-provider-row').length, 8);
  assert.equal(doc.querySelectorAll('#sub-table-container .sub-row').length, 37);
  // Published data is not always healthy: when fewer than two evaluator boards are
  // inside their freshness window the Atlas has no current intelligence to plot, and
  // the spotlight must render its designed withheld-map fallback instead of going blank.
  const spotlightMap = doc.querySelector('#sub-spotlight svg');
  if (spotlightMap) {
    assert.ok(doc.querySelectorAll('#sub-spotlight .pick').length >= 2);
  } else {
    assert.ok(doc.querySelector('#sub-spotlight .sub-empty-map'));
    const fallback = doc.querySelector('#sub-spotlight .sub-map-fallback');
    assert.ok(fallback && fallback.textContent.trim().length > 0);
    assert.ok(doc.querySelectorAll('#sub-spotlight .pick').length >= 1);
  }
  assert.match(doc.querySelector('#sub-harnesses').textContent, /Hermes AutoRouter/);
  assert.match(doc.querySelector('#sub-harnesses').textContent, /OpenCode gate-router/);

  // Primary above-the-fold Subscriptions tab brings #subscriptions directly under #board-tabs.
  doc.querySelector('#board-tabs [data-board="subscriptions"]').click();
  assert.equal(doc.querySelector('.ranking-panel').hidden, true);
  assert.equal(doc.querySelector('#board-title').textContent, 'Subscription economics & routing');

  // Toggle spotlight chart horizontal axis from Tasks in quota -> AA $/task.
  if (spotlightMap) {
    doc.querySelector('[data-sub-axis="cost"]').click();
    assert.match(doc.querySelector('#sub-spotlight figcaption').textContent, /Cost vs\. quota map/);
  }

  // Switch OpenCode Go plan tier from Go ($10) -> Go Plus ($40) and verify table header updates.
  const planSelect = doc.querySelector('#sub-plan');
  planSelect.value = 'go_plus';
  planSelect.dispatchEvent(new win.Event('change'));
  assert.match(doc.querySelector('#sub-table-container thead').textContent, /Go Plus quota/);

  // Expand target row and ensure untrusted notes markup is escaped as plain text.
  const targetBtn = [...doc.querySelectorAll('.sub-model-btn')].find(b => b.textContent.includes(targetModel.name)) || doc.querySelector('.sub-model-btn');
  targetBtn.click();
  assert.equal(doc.querySelector('#subscriptions img'), null);
  assert.ok(doc.querySelector('.sub-detail-row'));

  // Switch to Command Code (GOAT $10 shows 1-click unlock banner for Pro $20) and click unlock.
  doc.querySelector('[data-sub-provider="command_code"]').click();
  assert.match(doc.querySelector('#sub-harnesses').textContent, /Command Code/);
  const unlockBtn = doc.querySelector('[data-unlock-plan]');
  if (unlockBtn) {
    unlockBtn.click();
    assert.equal(doc.querySelector('#sub-plan').value, 'pro');
  }

  // Switch to Cross-plan frontier.
  doc.querySelector('[data-sub-provider="cross"]').click();
  assert.equal(doc.querySelector('#sub-filter-wrap').hidden, true);
  assert.equal(doc.querySelector('#sub-plan-wrap').hidden, true);
  assert.ok(doc.querySelectorAll('#sub-table-container .sub-row').length >= 25);

  doc.querySelector('#board-tabs [data-board="atlas"]').click();
  assert.equal(doc.querySelector('.ranking-panel').hidden, false);
  win.close();
});
