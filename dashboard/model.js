// Pure data helpers, shared by the dashboard and regression tests.
export const PAGE_SIZE = 25;
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function safeURL(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; }
  catch { return null; }
}
export function selectRows(board, {query = '', filter = '', sort = 'score:desc'} = {}) {
  const q = query.trim().toLocaleLowerCase();
  const [key, direction] = sort.split(':');
  return (board.rows || []).filter(row => {
    const haystack = [row.model, row.provider, row.harness].filter(Boolean).join(' ').toLocaleLowerCase();
    if (board.derived && filter === 'ranked') return row.rank != null && haystack.includes(q);
    if (board.derived && filter === 'single') return row.evidence.length === 1 && haystack.includes(q);
    const matches = !filter || (filter === 'open' ? row.open_weights === true : [row.provider, row.harness].includes(filter));
    return matches && haystack.includes(q);
  }).sort((a, b) => {
    // A missing cost/suite/score is never treated as a free/zero result.
    if (a[key] == null || b[key] == null) return a[key] == null ? (b[key] == null ? a.model.localeCompare(b.model) : 1) : -1;
    const delta = typeof a[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]));
    return (direction === 'asc' ? delta : -delta) || a.model.localeCompare(b.model);
  });
}
export function formatValue(value, type = 'number', decimals = type === 'money' ? 2 : 1) {
  if (value == null) return '—';
  if (type === 'interval') return value.map(v => Number(v).toFixed(decimals)).join('–');
  if (type === 'text') return String(value);
  if (type === 'integer') return Number(value).toLocaleString('en-US');
  if (type === 'money') return '$' + Number(value).toFixed(decimals);
  return Number(value).toLocaleString('en-US', {maximumFractionDigits: decimals, minimumFractionDigits: decimals});
}
export function boardFreshness(board, policy, now = new Date()) {
  // A board may carry its own cadence-aware window (per-board freshness in the registry).
  policy = board.freshness || policy;
  const stamp = board.published_at || board.observed_at;
  if (!stamp) return 'missing';
  const age = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.parse(stamp + 'T00:00:00Z')) / 86400000);
  if (!Number.isFinite(age) || age < 0) return 'invalid';
  if (age > policy.expire_after_days) return 'expired';
  if (age > policy.warn_after_days) return 'stale';
  return board.status === 'missing' ? 'missing' : 'available';
}
export function otherMatches(boards, selected, query) {
  if (!query.trim()) return [];
  return Object.entries(boards).filter(([id]) => id !== selected).map(([id, board]) => ({id, label: board.label, count: selectRows(board, {query}).length})).filter(item => item.count > 0);
}
// Ranked, priced rows that no other row beats on both score and cost, cheapest first.
export function valueFrontier(rows) {
  const priced = rows.filter(r => r.rank != null && Number.isFinite(r.score) && Number.isFinite(r.cost_per_task) && r.cost_per_task > 0)
    .sort((a, b) => a.cost_per_task - b.cost_per_task || b.score - a.score);
  const frontier = [];
  for (const row of priced) if (!frontier.length || row.score > frontier[frontier.length - 1].score) frontier.push(row);
  return {priced, frontier};
}
// Up to three headline picks; a model appears once, under the first pick it wins.
export function spotlightPicks(rows) {
  const ranked = rows.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank);
  const priced = ranked.filter(r => Number.isFinite(r.cost_per_task));
  const picks = [
    {key: 'top', label: 'Top of the hierarchy', row: ranked[0]},
    {key: 'budget', label: 'Best under $1 per task', row: priced.find(r => r.cost_per_task < 1)},
    {key: 'value', label: 'Cheapest in the top 10', row: [...priced.filter(r => r.rank <= 10)].sort((a, b) => a.cost_per_task - b.cost_per_task)[0]},
  ];
  const seen = new Set();
  return picks.filter(p => p.row && !seen.has(p.row.id) && seen.add(p.row.id));
}

const subEffortPattern = /^(none|minimal|low|medium|high|xhigh|max|reasoning|non-reasoning|thinking|non-thinking)$/i;
function subBaseModel(label) {
  const match = /^(.*?)\s+\(([^()]+)\)$/.exec(label);
  if (!match) {
    const trailing = /^(.*?)\s+(xhigh)$/i.exec(label);
    return trailing ? trailing[1] : label;
  }
  const [effort, ...qualifiers] = match[2].split(',').map(part => part.trim());
  if (!subEffortPattern.test(effort)) return label;
  const retained = qualifiers.filter(q => !/^default fallback$/i.test(q));
  return retained.length ? `${match[1]} (${retained.join(', ')})` : match[1];
}
export function subCanonicalKey(name, aliases = {}) {
  const key = subBaseModel(String(name ?? '')).toLowerCase().replace(/[\s\-_]+/g, ' ').trim();
  return aliases[key] ?? key;
}
export function subCandidateKeys(modelSpec, aliases = {}) {
  const raw = [];
  if (modelSpec.canonical_id) raw.push(String(modelSpec.canonical_id).split('/').pop());
  if (modelSpec.name) raw.push(modelSpec.name);
  for (const extra of modelSpec.match_keys || []) raw.push(extra);
  const seen = new Set();
  return raw.map(item => subCanonicalKey(item, aliases)).filter(k => k && !seen.has(k) && seen.add(k));
}
function subMedian(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}

// Re-join subscription offerings against live client-checked Atlas & native boards so
// expired snapshots never stay frozen inside pre-built subscription JSON.
export function reconcileSubscriptions(subs, data, atlasBoard, now = new Date()) {
  if (!subs?.providers || !data?.boards || !atlasBoard?.rows) return subs;
  const aliases = data.aliases || {};
  const atlasByKey = new Map(atlasBoard.rows.map(r => [r.id, r]));
  const boardGroups = {};
  for (const id of ['artificial_analysis', 'arena_text', 'livebench', 'terminal_bench']) {
    const b = data.boards[id];
    if (!b || boardFreshness(b, data.freshness, now) !== 'available') continue;
    const map = new Map();
    for (const row of b.rows || []) {
      if (!Number.isFinite(row.score)) continue;
      const key = subCanonicalKey(row.model, aliases);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    }
    boardGroups[id] = map;
  }
  const summarize = (keys, id, mode = 'median') => {
    const map = boardGroups[id];
    if (!map) return null;
    const seen = new Set(), rows = [];
    for (const k of keys) for (const r of map.get(k) || []) {
      const rid = String(r.id ?? r.model);
      if (!seen.has(rid)) { seen.add(rid); rows.push(r); }
    }
    if (!rows.length) return null;
    const best = rows.reduce((a, b) => b.score > a.score ? b : a, rows[0]);
    const val = mode === 'max' ? best.score : subMedian(rows.map(r => r.score));
    const costs = rows.map(r => r.cost_per_task).filter(Number.isFinite);
    const ranked = rows.map(r => r.rank).filter(Number.isFinite);
    return {
      score: Number(val.toFixed(1)),
      best_rank: ranked.length ? Math.min(...ranked) : null,
      harness: best.harness ?? null,
      cost_per_task: costs.length ? Number(subMedian(costs).toFixed(4)) : null,
    };
  };
  const providers = {};
  const crossMap = new Map();
  for (const [pid, p] of Object.entries(subs.providers)) {
    const models = (p.models || []).map(m => {
      const keys = subCandidateKeys(m, aliases);
      const rankedAtlas = keys.map(k => atlasByKey.get(k)).find(r => r?.score != null);
      const anyAtlas = rankedAtlas || keys.map(k => atlasByKey.get(k)).find(Boolean) || null;
      const aa = summarize(keys, 'artificial_analysis', 'median');
      const arena = summarize(keys, 'arena_text', 'median');
      const lb = summarize(keys, 'livebench', 'median');
      const tb = summarize(keys, 'terminal_bench', 'max');
      const evalCount = rankedAtlas ? rankedAtlas.evidence.length : [aa, arena, lb].filter(Boolean).length;
      const aaCost = Number.isFinite(anyAtlas?.cost_per_task) ? Number(anyAtlas.cost_per_task.toFixed(4)) : (aa?.cost_per_task ?? null);
      const evaluation = {
        ...(m.evaluation || {}),
        atlas_rank: rankedAtlas?.rank ?? null,
        atlas_score: rankedAtlas?.score ?? null,
        atlas_evaluators: evalCount,
        aa_score: aa?.score ?? null,
        aa_rank: aa?.best_rank ?? null,
        aa_cost_per_task: aaCost,
        arena_elo: arena?.score ?? null,
        arena_rank: arena?.best_rank ?? null,
        livebench_score: lb?.score ?? null,
        livebench_rank: lb?.best_rank ?? null,
        terminal_bench_score: tb?.score ?? null,
        terminal_bench_rank: tb?.best_rank ?? null,
        terminal_bench_harness: tb?.harness ?? null,
      };
      const apiPlans = (p.plans || []).filter(pl => pl.api_eligible !== false);
      const entryPlan = apiPlans.reduce((best, pl) => (!best || pl.monthly_usd < best.monthly_usd) ? pl : best, null) || p.plans?.[0] || {};
      const rawEntry = m.allowances?.[entryPlan.id];
      const entryQuotaUSD = typeof rawEntry === 'number' && Number.isFinite(rawEntry)
        ? rawEntry
        : (rawEntry != null && Number.isFinite(entryPlan.pool_usd_monthly) ? entryPlan.pool_usd_monthly : null);
      const estTasksEntry = (entryQuotaUSD > 0 && aaCost > 0) ? Number((entryQuotaUSD / aaCost).toFixed(1)) : null;
      const enriched = {
        ...m,
        canonical_key: keys[0] || subCanonicalKey(m.name, aliases),
        matched_keys: keys,
        entry_quota_usd: entryQuotaUSD,
        est_tasks_entry_plan: estTasksEntry,
        evaluation,
      };
      if (enriched.kind === 'chat') {
        if (!crossMap.has(enriched.canonical_key)) {
          crossMap.set(enriched.canonical_key, {canonical_key: enriched.canonical_key, name: enriched.name, evaluation, offerings: []});
        }
        crossMap.get(enriched.canonical_key).offerings.push({
          provider_id: pid, provider_label: p.label, subscription: p.subscription,
          entry_plan_usd: entryPlan.monthly_usd ?? null, model_id: enriched.id,
          allowances: enriched.allowances, entry_cap_usd: enriched.entry_cap_usd ?? null,
          entry_quota_usd: entryQuotaUSD, est_tasks_entry_plan: estTasksEntry,
          input_per_m: enriched.pricing?.input_per_m ?? null, output_per_m: enriched.pricing?.output_per_m ?? null,
          zdr: enriched.zdr, hermes_status: enriched.hermes_status, hermes_role: enriched.hermes_role, gate_tier: enriched.gate_tier ?? null,
        });
      }
      return enriched;
    });
    const atlasRanked = models.filter(m => m.evaluation.atlas_score != null);
    const tbScored = models.filter(m => m.evaluation.terminal_bench_score != null);
    const bestAtlas = [...atlasRanked].sort((a, b) => b.evaluation.atlas_score - a.evaluation.atlas_score)[0] || null;
    const bestTB = [...tbScored].sort((a, b) => b.evaluation.terminal_bench_score - a.evaluation.terminal_bench_score)[0] || null;
    providers[pid] = {
      ...p,
      summary: {
        ...p.summary,
        atlas_ranked_count: atlasRanked.length,
        terminal_bench_count: tbScored.length,
        best_atlas: bestAtlas ? {id: bestAtlas.id, name: bestAtlas.name, atlas_score: bestAtlas.evaluation.atlas_score, atlas_rank: bestAtlas.evaluation.atlas_rank} : null,
        best_terminal_bench: bestTB ? {id: bestTB.id, name: bestTB.name, score: bestTB.evaluation.terminal_bench_score, rank: bestTB.evaluation.terminal_bench_rank, harness: bestTB.evaluation.terminal_bench_harness} : null,
      },
      models,
    };
  }
  const cross_provider_models = [...crossMap.values()].sort((a, b) => {
    const as = a.evaluation.atlas_score, bs = b.evaluation.atlas_score;
    if ((as == null) !== (bs == null)) return as == null ? 1 : -1;
    if (as != null && bs != null && as !== bs) return bs - as;
    const at = a.evaluation.terminal_bench_score, bt = b.evaluation.terminal_bench_score;
    if ((at == null) !== (bt == null)) return at == null ? 1 : -1;
    if (at != null && bt != null && at !== bt) return bt - at;
    return a.name.localeCompare(b.name);
  });
  return {...subs, providers, cross_provider_models};
}

const ALLOWANCE_LABELS = {
  unlimited: 'Free / ∞',
  shared_weekly: 'Weekly regen pool',
  infinite_eligible: 'Infinite (0 burn)',
  '90k_req_mo': '90k req/mo',
  metered: 'Metered PAYG',
  '1.5x_glm53_pool': '1.5× pool',
  base_pool: '1× pool',
  '3x_glm53_pool': '3× pool',
  weekly_pool: 'Weekly pool',
  '3x_weekly': '3× wk pool',
  '7.5x_weekly': '7.5× wk pool',
  '5h_and_weekly': '5h + wk pool',
  '3x_pool': '3× pool',
  '7.5x_pool': '7.5× pool',
};
export function formatCapToken(val) {
  if (val == null) return '—';
  if (typeof val === 'number') return Number.isFinite(val) ? `$${val}` : '—';
  return ALLOWANCE_LABELS[val] || String(val);
}
export function formatAllowanceSummary(model, plans = []) {
  const apiPlans = plans.filter(pl => pl.api_eligible !== false);
  const parts = apiPlans.slice(0, 2).map(pl => {
    const v = model.allowances?.[pl.id];
    if (v == null) return null;
    return typeof v === 'number' ? `$${v} ${pl.label}` : `${formatCapToken(v)}${apiPlans.length > 1 ? ` (${pl.label})` : ''}`;
  }).filter(Boolean);
  if (parts.length) return parts.join(' · ');
  const fallback = Object.entries(model.allowances || {}).find(([, v]) => v != null);
  return fallback ? `${formatCapToken(fallback[1])} (${fallback[0]})` : '—';
}

export function resolveProviderPlan(provider, planId) {
  const apiPlans = (provider?.plans || []).filter(p => p.api_eligible !== false);
  return apiPlans.find(p => p.id === planId)
    || provider?.plans?.find(p => p.id === planId)
    || provider?.entry_api_plan
    || apiPlans[0]
    || provider?.plans?.[0]
    || {id: 'default', label: 'Default', monthly_usd: 0};
}

// Compute exact USD quota, benchmarked task capacity (Quota $ / AA $/task), and
// effective subscription task cost for a model on a specific plan tier.
export function modelPlanEconomics(model, provider, planId) {
  const plan = resolveProviderPlan(provider, planId);
  const raw = model?.allowances?.[plan.id];
  const ev = model?.evaluation || {};
  const isLocked = raw === null || (raw === undefined && Object.keys(model?.allowances || {}).length > 0);
  const isUnlimited = raw === 'unlimited' || raw === 'infinite_eligible';
  let quotaUSD = null;
  let isSharedPool = Boolean(plan.shared_pool);
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    quotaUSD = raw;
  } else if (!isLocked && !isUnlimited && Number.isFinite(plan.pool_usd_monthly) && plan.pool_usd_monthly > 0) {
    quotaUSD = plan.pool_usd_monthly;
    isSharedPool = true;
  }
  let quota5hUSD = null;
  if (quotaUSD != null) {
    if (Number.isFinite(plan.window_5h_fraction) && plan.window_5h_fraction > 0) {
      quota5hUSD = quotaUSD * plan.window_5h_fraction;
    } else if (Number.isFinite(plan.window_5h_cap_usd) && plan.window_5h_cap_usd > 0) {
      quota5hUSD = Math.min(quotaUSD, plan.window_5h_cap_usd);
    }
  }
  const costPerTask = Number.isFinite(ev.aa_cost_per_task) && ev.aa_cost_per_task > 0 ? ev.aa_cost_per_task : null;
  const tasksPerMonth = (quotaUSD != null && costPerTask != null) ? quotaUSD / costPerTask : null;
  const tasksPer5h = (quota5hUSD != null && costPerTask != null) ? quota5hUSD / costPerTask : null;
  const effectiveCostPerTask = (tasksPerMonth != null && tasksPerMonth > 0 && Number.isFinite(plan.monthly_usd) && plan.monthly_usd > 0)
    ? plan.monthly_usd / tasksPerMonth
    : (isUnlimited ? 0 : null);
  const quotaMultiple = (quotaUSD != null && Number.isFinite(plan.monthly_usd) && plan.monthly_usd > 0)
    ? quotaUSD / plan.monthly_usd
    : null;
  const intelligence = Number.isFinite(ev.atlas_score) ? ev.atlas_score : null;
  const singleAA = intelligence == null && Number.isFinite(ev.aa_score) ? ev.aa_score : null;

  let roleLabel = 'Chat';
  let roleTone = 'muted';
  if (model?.kind !== 'chat') { roleLabel = 'Auxiliary'; roleTone = 'aux'; }
  else if (isLocked) { roleLabel = 'Higher tier only'; roleTone = 'warn'; }
  else if (model?.hermes_status === 'opencode_only') { roleLabel = 'Free · CLI only'; roleTone = 'muted'; }
  else if (isUnlimited) { roleLabel = 'Zero-burn ∞'; roleTone = 'ok'; }
  else if (raw === 'metered') { roleLabel = 'Metered PAYG'; roleTone = 'warn'; }
  else if (tasksPerMonth != null && tasksPerMonth < 10 && ((intelligence ?? 0) >= 55 || (ev.terminal_bench_score ?? 0) >= 50)) {
    roleLabel = 'Scarce ceiling'; roleTone = 'warn';
  } else if (tasksPerMonth != null && tasksPerMonth >= 10 && tasksPerMonth < 65 && ((intelligence ?? 0) >= 55 || (ev.terminal_bench_score ?? 0) >= 50)) {
    roleLabel = 'Coding specialist'; roleTone = 'ok';
  } else if (tasksPerMonth != null && tasksPerMonth >= 65 && ((intelligence ?? 0) >= 35 || (singleAA ?? 0) >= 27)) {
    roleLabel = 'Daily workhorse'; roleTone = 'ok';
  } else if (tasksPerMonth != null && tasksPerMonth >= 150) {
    roleLabel = 'High-volume fast'; roleTone = 'ok';
  } else if ((intelligence ?? 0) >= 65 || (ev.terminal_bench_score ?? 0) >= 50) {
    roleLabel = 'Specialist'; roleTone = 'ok';
  }

  return {
    model,
    plan,
    rawAllowance: raw,
    isLocked,
    isUnlimited,
    isSharedPool,
    quotaUSD,
    quota5hUSD,
    costPerTask,
    tasksPerMonth,
    tasksPer5h,
    effectiveCostPerTask,
    quotaMultiple,
    intelligence,
    singleAA,
    roleLabel,
    roleTone,
  };
}

// Pareto frontier across (tasksPerMonth, intelligence) or (costPerTask, intelligence).
export function subscriptionFrontier(econRows, axis = 'tasks') {
  const plottable = (econRows || []).filter(r =>
    !r.isLocked && r.model?.kind === 'chat' && Number.isFinite(r.intelligence) && r.intelligence > 0
    && (axis === 'cost' ? (Number.isFinite(r.costPerTask) && r.costPerTask > 0) : (Number.isFinite(r.tasksPerMonth) && r.tasksPerMonth > 0)),
  );
  if (axis === 'cost') {
    const frontier = plottable
      .filter(r => !plottable.some(o => o !== r && o.costPerTask <= r.costPerTask && o.intelligence >= r.intelligence && (o.costPerTask < r.costPerTask || o.intelligence > r.intelligence)))
      .sort((a, b) => a.costPerTask - b.costPerTask || a.intelligence - b.intelligence);
    return {plottable, frontier};
  }
  // For tasks axis: higher tasksPerMonth AND higher intelligence dominate.
  const frontier = plottable
    .filter(r => !plottable.some(o => o !== r && o.tasksPerMonth >= r.tasksPerMonth && o.intelligence >= r.intelligence && (o.tasksPerMonth > r.tasksPerMonth || o.intelligence > r.intelligence)))
    .sort((a, b) => a.tasksPerMonth - b.tasksPerMonth || b.intelligence - a.intelligence);
  return {plottable, frontier};
}

export function subscriptionSpotlightPicks(econRows) {
  const unlocked = (econRows || []).filter(r => !r.isLocked && r.model?.kind === 'chat');
  const picks = [];
  const withAtlas = unlocked.filter(r => Number.isFinite(r.intelligence) && r.intelligence > 0)
    .sort((a, b) => b.intelligence - a.intelligence || (b.tasksPerMonth ?? 0) - (a.tasksPerMonth ?? 0));
  if (withAtlas.length) picks.push({key: 'top', label: 'Ceiling intelligence', item: withAtlas[0]});

  const topItem = picks[0]?.item;
  const topIntel = topItem?.intelligence ?? 80;
  const topTasks = topItem?.tasksPerMonth ?? 0;
  const minSweetIntel = Math.max(52, topIntel - 24);
  const nonDominated = unlocked.filter(r =>
    Number.isFinite(r.intelligence) && r.intelligence > 0
    && Number.isFinite(r.tasksPerMonth) && r.tasksPerMonth > topTasks && r.model.id !== topItem?.model.id,
  );
  const sweetTiered = nonDominated.filter(r => r.intelligence >= minSweetIntel);
  const sweetPool = sweetTiered.length ? sweetTiered : nonDominated;
  sweetPool.sort((a, b) => (b.intelligence * Math.log10(b.tasksPerMonth + 1)) - (a.intelligence * Math.log10(a.tasksPerMonth + 1)));
  if (sweetPool.length) picks.push({key: 'value', label: 'Best quota × intelligence', item: sweetPool[0]});

  const usedIds = new Set(picks.map(p => p.item.model.id));
  const minWorkTasks = Math.max(...picks.map(p => p.item.tasksPerMonth || 0), 0);
  const atlasWorkhorses = unlocked.filter(r =>
    Number.isFinite(r.tasksPerMonth) && r.tasksPerMonth > minWorkTasks && (r.intelligence ?? 0) >= 35 && !usedIds.has(r.model.id),
  ).sort((a, b) => b.tasksPerMonth - a.tasksPerMonth || (b.intelligence ?? 0) - (a.intelligence ?? 0));
  const fallbackWorkhorses = unlocked.filter(r =>
    Number.isFinite(r.tasksPerMonth) && r.tasksPerMonth > minWorkTasks && ((r.intelligence ?? 0) >= 34 || (r.singleAA ?? 0) >= 24) && !usedIds.has(r.model.id),
  ).sort((a, b) => b.tasksPerMonth - a.tasksPerMonth || (b.intelligence ?? 0) - (a.intelligence ?? 0));
  const chosenWorkhorse = atlasWorkhorses[0] || fallbackWorkhorses[0];
  if (chosenWorkhorse) picks.push({key: 'budget', label: 'Quota workhorse', item: chosenWorkhorse});
  return picks;
}

export function selectSubscriptionModels(models, {query = '', filter = '', sort = 'atlas_score:desc', provider = null, planId = null} = {}) {
  const q = query.trim().toLocaleLowerCase();
  const [key, dir] = sort.split(':');
  const econCache = new Map();
  const econOf = m => {
    if (!provider) return null;
    if (!econCache.has(m)) econCache.set(m, modelPlanEconomics(m, provider, planId));
    return econCache.get(m);
  };
  const metricOf = m => {
    const ev = m.evaluation || {};
    const econ = econOf(m);
    if (key === 'tasks_per_mo') return econ ? econ.tasksPerMonth : m.est_tasks_entry_plan ?? null;
    if (key === 'quota_usd') return econ ? econ.quotaUSD : (m.entry_quota_usd ?? m.entry_cap_usd ?? null);
    if (key === 'smart') {
      if (m.kind !== 'chat') return null;
      if (econ?.isLocked) return -1;
      const intel = ev.atlas_score ?? (ev.aa_score != null ? ev.aa_score * 0.85 : null);
      const tasks = econ ? econ.tasksPerMonth : m.est_tasks_entry_plan;
      if (intel != null && tasks != null && tasks > 0) return intel * Math.log10(tasks + 2);
      if (intel != null) return intel;
      if (ev.terminal_bench_score != null) return ev.terminal_bench_score * 0.7;
      return null;
    }
    if (key === 'atlas_score') return ev.atlas_score;
    if (key === 'terminal_bench_score') return ev.terminal_bench_score;
    if (key === 'aa_cost_per_task') return ev.aa_cost_per_task;
    if (key === 'entry_cap_usd') return m.entry_cap_usd;
    if (key === 'est_requests_5h_go') return m.est_requests_5h_go;
    if (key === 'output_per_m') return m.pricing?.output_per_m ?? null;
    return ev.atlas_score;
  };
  return (models || []).filter(m => {
    const hay = [m.id, m.name, m.canonical_id, m.gate_tier, m.hermes_role, m.hermes_status, m.notes]
      .filter(Boolean).join(' ').toLocaleLowerCase();
    if (q && !hay.includes(q)) return false;
    if (!filter) return true;
    const econ = econOf(m);
    if (filter === 'chat') return m.kind === 'chat' && m.tools === true && !econ?.isLocked;
    if (filter === 'priced') return m.kind === 'chat' && !econ?.isLocked && m.evaluation?.aa_cost_per_task != null;
    if (filter === 'hermes_eligible') return m.hermes_status === 'eligible' || m.hermes_status === 'privacy_opt_in';
    if (filter === 'hermes_no_training') return m.hermes_status === 'eligible' && !m.training;
    if (filter === 'hermes_zdr') return m.hermes_status === 'eligible' && m.zdr === true && !m.training;
    if (filter === 'routine_high') return ['T0', 'T1', 'T2'].includes(m.gate_tier) || m.hermes_role === 'routine';
    if (filter === 'specialist') return ['T4', 'T5'].includes(m.gate_tier) || m.hermes_role === 'specialist';
    if (filter === 'auxiliary') return m.kind !== 'chat';
    return true;
  }).sort((a, b) => {
    const av = metricOf(a), bv = metricOf(b);
    if (av == null || bv == null) {
      if (av == null && bv == null) {
        if (a.kind !== b.kind) return a.kind === 'chat' ? -1 : 1;
        const tbA = a.evaluation?.terminal_bench_score, tbB = b.evaluation?.terminal_bench_score;
        if (tbA != null || tbB != null) return tbA == null ? 1 : tbB == null ? -1 : tbB - tbA;
        return a.name.localeCompare(b.name);
      }
      return av == null ? 1 : -1;
    }
    const delta = av - bv;
    if (delta !== 0) return dir === 'asc' ? delta : -delta;
    const capDelta = (b.entry_cap_usd ?? -1) - (a.entry_cap_usd ?? -1);
    return capDelta || a.name.localeCompare(b.name);
  });
}

