// Token Radar dashboard (radar-4, evidence-first). Reads window.RADAR from data.js, written
// beside this page by main.ts, and renders: the full 758-protocol accounting, held-out model
// validation and cross-validated token odds on the cover, a ranked board of pre-token protocols
// with costed farm/watch/skip verdicts, token odds and rank ranges, a Live view, a detail
// drawer, and a sandbox that recomputes
// every row with scoreOf, the same arithmetic as lib/model.ts. No network: all bytes are local.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });
  var state = {
    q: '', category: 'all', chain: 'all', verdict: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null,
    model: Object.assign({}, DATA.model)
  };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // The radar-3 model, identical to adjustment/impliedWith in lib/model.ts: a bounded adj from
  // capped growth (falls weigh double), square-root maturity, capped chains and generic category
  // words, times a Huber-fitted power law 10^(a + b*log10(TVL)) fitted live on token-record rows.
  function categoryFactor(category, m) {
    var c = (category || '').toLowerCase();
    if (/lend|dex|cdp|derivative|perpetual|options|prediction|yield/.test(c)) return m.category_core;
    if (/bridge|staking|restak|wrapper|anchor/.test(c)) return m.category_wrapper;
    return 1;
  }
  function scoreOf(row, m) {
    var pct = Math.min(m.growth_cap, Math.max(-m.growth_cap, row.change_7d || 0));
    var growthMult = 1 + (pct / 100) * (pct >= 0 ? m.growth_weight_up : m.growth_weight_down);
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var maturity = m.maturity_floor + Math.sqrt(Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) * m.maturity_range;
    var chains = 1 + Math.min(Math.max((row.chains || []).length - 1, 0), m.chain_max_extra) * m.chain_step;
    var cat = categoryFactor(row.category, m);
    var adj = Math.min(1.6, Math.max(0.5, growthMult * maturity * chains * cat));
    var power = Math.pow(10, m.intercept_a + m.slope_b * Math.log10(Math.max(row.tvl_usd, 1)));
    return { implied: Math.max(1, Math.round(adj * power)), adj: adj, power: power,
      growthPct: pct, growthMult: growthMult, maturity: maturity, chains: chains, cat: cat };
  }
  function isDefaultModel() {
    return Object.keys(DATA.model).every(function (k) { return state.model[k] === DATA.model[k]; });
  }
  function shownImplied(row) { return isDefaultModel() ? row.implied_value_usd : scoreOf(row, state.model).implied; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan mirrors farmSteps in lib/model.ts exactly: category picks the qualifying action,
  // TVL picks the position size, age picks the hold, and the chain list picks where to act.
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 500;
    if (p.tvl_usd >= 1e9) return 300;
    if (p.tvl_usd >= 1e8) return 150;
    if (p.tvl_usd >= 25e6) return 75;
    return 40;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 180) return 75;
    if (age < 365) return 60;
    if (age < 730) return 45;
    return 30;
  }
  function qualifyingAction(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ', borrow a small amount against it once, and leave both legs open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0 || c.indexOf('liquidity') >= 0) return 'Add $' + capital + ' of liquidity to ' + name + "'s deepest pool on " + chain + ', stake the LP position if it offers staking, and keep it in place.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC through ' + name + ' to ' + chain + ', then make one onward transaction in its app so both legs of the route are recorded.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's native asset through " + name + ' on ' + chain + ' and hold the receipt token in the same wallet.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('options') >= 0 || c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small delta-neutral hedge, then leave the margin in place.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' on ' + name + ' and take one small position in a liquid market, sized so a total loss would not matter.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('indexes') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the vault shares in the farming wallet.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + ' and hold it rather than swapping out.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + ' of ' + name + "'s yield-bearing asset on " + chain + ' and hold it through at least one yield distribution.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active for its full term.';
    if (c.indexOf('launchpad') >= 0) return 'Register the farming wallet on ' + name + ', complete its identity checks if it asks, and take part in one small sale.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' through its own app and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Keep the position open and re-check the protocol weekly.';
    return s;
  }
  function farmSteps(p) {
    var chain = p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var multi = p.chains && p.chains.length > 1;
    return [
      { text: 'Create a fresh wallet used only for ' + p.name + ', fund it with $' + capital + ' plus gas, and write the seed phrase on paper stored offline.', cost: 'under $3 of gas for the first transaction', time: '10 minutes' },
      { text: qualifyingAction(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Verify the contract address you interacted with against the one ' + p.name + ' publishes on its own site, and revoke any unlimited token approval you granted.', cost: 'about $1 of gas for the revoke', time: '5 minutes' },
      multi
        ? { text: 'Repeat a small qualifying action on a second chain ' + p.name + ' runs on, such as ' + p.chains[1] + ', so the wallet is recorded on more than one deployment.', cost: 'about $2 of gas a week', time: '10 minutes a week' }
        : { text: 'Make one qualifying action every week on ' + chain + ', such as a deposit, a borrow, a swap or a vote, so the wallet stays active between snapshots.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days without withdrawing, so the activity is counted in more than one snapshot and survives a single bad week.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Check ' + p.name + "'s own points or rewards page weekly and claim only through links it publishes itself; a real claim never asks you to pay or to reveal a seed phrase.", cost: 'no fee to check, and never pay to claim', time: '10 minutes a week' },
      { text: 'Log the wallet, dates, amounts and transaction hashes in a farm log, and note the exit route (which pool or vault to withdraw from) before you ever need it.', cost: 'nothing but the log', time: '5 minutes' },
      { text: 'Verdict ' + p.verdict.toUpperCase() + ': break-even airdrop is $' + p.break_even_usd + ' (' + p.break_even_pct + '% of implied value) counting $' + p.gas_usd + ' gas, a T-bill hurdle at 4.5%/yr on $' + capital + ' for ' + hold + ' days, and ' + p.hours + ' hours of your time at $15/hour. ' + p.verdict_reason + '.',
        cost: '$' + p.break_even_usd + ' all-in break-even', time: p.hours + ' hours over ' + hold + ' days' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('verdict')) state.verdict = params.get('verdict');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'rank') { av = a.rank; bv = b.rank; }
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else { av = shownImplied(a); bv = shownImplied(b); }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function evidenceStrip() {
    var a = DATA.evidence.accounting, f = DATA.evidence.fit, o = DATA.evidence.odds;
    function cell(title, body) {
      return el('div', { class: 'evidence-cell' }, el('b', { text: title }), el('span', { text: body }));
    }
    return el('div', { class: 'evidence', 'aria-label': 'Evidence: accounting, validation and calibration' },
      cell('All ' + a.total + ' protocols accounted for',
        a.token_record + ' token-record (' + a.token_record_with_mcap + ' with mcap>0, ' + a.token_record_mcap_null +
        ' mcap null, ' + a.token_record_mcap_nonpositive + ' mcap\u22640) + ' + a.pre_token + ' pre-token. Excluded: ' +
        a.excl_cex + ' CEX, ' + a.excl_versioned + ' versioned, ' + a.excl_exchange_named + ' exchange-named, ' +
        a.excl_wrapped_staked_bridge + ' wrapped/staked/bridge. Rankable ' + a.rankable + '; board ' + a.board_rows +
        ' = ' + a.board_watchlist + ' watchlist + ' + a.board_early + ' early; ' + a.rankable_above_floor_not_watchlist +
        ' above-floor rankable not on the house watchlist set aside (parent record is not a snapshot field). ' +
        'Nulls: listed_at ' + a.null_listed_at + ', change_7d ' + a.null_change_7d + ', category ' + a.null_category + '.'),
      cell('Fitted, then tested on later listings',
        'log10(mcap/adj) = ' + f.intercept_a.toFixed(3) + ' + ' + f.slope_b.toFixed(3) + '\u00D7log10(TVL), Huber fit on ' +
        f.final_n + ' token-record protocols. Time split at ' + f.cut_date + ' (train ' + f.train_n + ', test ' + f.test_n +
        '): radar-3 median |log10 error| ' + f.radar3_test.median_abs_log10 + ', ' + f.radar3_test.within_2x_pct +
        '% within 2\u00D7, ' + f.radar3_test.within_5x_pct + '% within 5\u00D7 \u2014 vs retired radar-2 ' +
        f.radar2_test.median_abs_log10 + ' / ' + f.radar2_test.within_2x_pct + '% / ' + f.radar2_test.within_5x_pct + '%.'),
      cell('Token odds, cross-validated three ways',
        'Logistic \u201Crecords a token\u201D model on generic features only (log TVL, age, chains, growth, category words; never a name). ' +
        '5-fold CV over all ' + o.n + ': AUC ' + o.cv_auc + ' (folds ' + o.fold_aucs.join('/') + '), Brier ' + o.cv_brier +
        ' vs base-rate ' + o.base_brier + ', log-loss ' + o.cv_logloss + '. Walk-forward over listing dates (n=' + o.walk_n +
        '): AUC ' + o.walk_auc + ', Brier ' + o.walk_brier + ' vs ' + o.walk_base_brier + '. Ablations: no category words AUC ' +
        o.ablation_no_category_auc + ', no age AUC ' + o.ablation_no_age_auc + '; label-shuffled placebos AUC ' +
        o.placebo_auc_mean + ' (chance). Odds sit beside implied value and never move the ranking: value is conditional on a token existing.'));
  }

  function masthead() {
    var counts = { farm: 0, watch: 0, skip: 0 };
    DATA.rows.forEach(function (r) { counts[r.verdict]++; });
    return el('header', { class: 'masthead' },
      el('div', { class: 'mast-row' },
        el('div', { class: 'brand' }, el('span', { class: 'dot' }), 'Token Radar'),
        el('div', { class: 'mast-meta' },
          el('span', { text: 'Snapshot ' + DATA.as_of }),
          el('span', { text: 'DefiLlama protocol index' }),
          el('span', { text: 'Model ' + DATA.model_version + ' \u00B7 evidence-first' })
        )
      ),
      el('h1', { text: 'What a token would be worth today, fitted and tested in the open' }),
      el('p', { class: 'lede', text: 'All ' + DATA.watchlist_size + ' watchlist protocols (record no token, \u2265$' +
        Math.round(DATA.floor_usd / 1e6) + 'M TVL) plus every rankable early protocol below that floor: ' + DATA.board_size +
        ' rows, each with cross-validated token odds, a costed farm/watch/skip verdict and a rank range. Implied value is conditional on a token existing; odds say how token-like the record looks. Neither is a promise.' }),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('span', { text: 'watchlist covered' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.board_size) }), el('span', { text: 'board rows (' + DATA.early_size + ' early)' })),
        el('div', { class: 'stat' }, el('b', { text: counts.farm + ' farm \u00B7 ' + counts.watch + ' watch \u00B7 ' + counts.skip + ' skip' }), el('span', { text: 'costed verdicts' })),
        el('div', { class: 'stat' }, el('b', { text: DATA.evidence.fit.radar3_test.median_abs_log10 + ' median |log10 err|' }), el('span', { text: 'held-out, later listings' })),
        el('div', { class: 'stat' }, el('b', { text: 'AUC ' + DATA.evidence.odds.cv_auc + ' \u00B7 Brier ' + DATA.evidence.odds.cv_brier }), el('span', { text: 'token odds, 5-fold CV (base ' + DATA.evidence.odds.base_brier + ')' }))
      ),
      evidenceStrip()
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var verdictSel = el('select', { id: 'verdict', 'aria-label': 'Filter by farm verdict' },
      el('option', { value: 'all', text: 'All verdicts' }),
      ['farm', 'watch', 'skip'].map(function (v) {
        return el('option', { value: v, text: v.toUpperCase(), selected: v === state.verdict ? 'selected' : null });
      })
    );
    verdictSel.addEventListener('change', function () { state.verdict = verdictSel.value; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token board', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Verdict' }), verdictSel),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? filteredRows().length + ' of ' + DATA.board_size + ' rows' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    var active = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': active ? (state.dir < 0 ? 'descending' : 'ascending') : null },
      el('button', { type: 'button', onclick: function () { if (active) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'rank' ? 1 : -1; } render(); } },
        label,
        active ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25BC' : ' \u25B2' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(filteredRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches those filters' }),
        el('p', { text: 'Clear the search, category or chain filter to see the full board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(shownImplied).concat([1]));
    var tbody = el('tbody');
    list.forEach(function (r) {
      var implied = shownImplied(r);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank' + (r.rank <= 3 ? ' top3' : '') },
          el('div', { text: String(r.rank) }),
          el('div', { class: 'sub', text: r.rank_lo === r.rank_hi ? 'stable' : '#' + r.rank_lo + '\u2013' + r.rank_hi })),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' \u00B7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'chain unnamed') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((implied / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(implied) })
        )),
        el('td', null,
          el('div', { class: 'num', text: Math.round(r.token_odds * 100) + '% ' + r.odds_band }),
          el('div', { class: 'sub', text: 'odds-weighted ' + fmtUsd(r.odds_weighted_value_usd) })),
        el('td', null,
          el('span', { class: 'verdict ' + r.verdict, text: r.verdict.toUpperCase() }),
          el('div', { class: 'sub', text: (WATCH[r.slug] ? 'watchlist' : 'early') + ' \u00B7 break-even $' + r.break_even_usd }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Pre-token protocols ranked by implied value' + (isDefaultModel() ? '' : ' under your sandbox settings') + '. Select any row for its model breakdown and farm plan. Click a column heading to sort.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d change'),
            sortHeader('age', 'Age, no token'),
            sortHeader('implied', 'Implied value'),
            sortHeader('odds', 'Token odds'),
            el('th', { scope: 'col', text: 'Verdict' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'rank', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' \u00B7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') : 'chain unnamed') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'chip live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Token live: these protocols already trade, so the market cap shown is a recorded fact, not a model output. They are deliberately kept off the pre-token ranking.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }),
            el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d change' }),
            el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function slider(label, key, min, max, step) {
    var out = el('output', { text: String(state.model[key]) });
    var input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(state.model[key]), 'aria-label': label });
    input.addEventListener('input', function () {
      state.model[key] = Number(input.value);
      out.textContent = input.value;
      render();
    });
    return el('div', { class: 'row' }, el('label', null, label, input), out);
  }

  function modelPanel() {
    var m = DATA.model, f = DATA.evidence.fit, o = DATA.evidence.odds;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value and token odds are computed (radar-4)' }),
      el('p', { class: 'sub', text: 'Fitted on the snapshot\u2019s own token-record protocols, validated on later listings, refitted on all ' + f.final_n + '. No name is special-cased; scoreOf recomputes each row and checks it against board.json.' }),
      el('div', { class: 'formula' },
        'adj = clamp(growth \u00D7 maturity \u00D7 chains \u00D7 category, 0.50, 1.60)' + '\n' +
        'log10(mcap/adj) = ' + f.intercept_a.toFixed(4) + ' + ' + f.slope_b.toFixed(4) + ' \u00D7 log10(TVL)   (Huber IRLS)' + '\n' +
        'implied = round(adj \u00D7 10^(' + f.intercept_a.toFixed(3) + ' + ' + f.slope_b.toFixed(3) + ' \u00D7 log10(tvl)))' + '\n' +
        'growth = 1 + clamp(change_7d, -' + m.growth_cap + ', ' + m.growth_cap + ')/100 \u00D7 (' + m.growth_weight_up + ' up, ' + m.growth_weight_down + ' down)' + '\n' +
        'maturity = ' + m.maturity_floor + ' + ' + m.maturity_range + ' \u00D7 sqrt(min(age,' + m.maturity_days + ')/' + m.maturity_days + ')   chains = 1 + ' + m.chain_step + ' \u00D7 min(chains-1,' + m.chain_max_extra + ')' + '\n' +
        'token odds = logistic(log TVL, age, chains, growth, category words, chain flags)   5-fold CV AUC ' + o.cv_auc
      ),
      el('ul', null,
        el('li', { text: 'Held-out (train ' + f.train_n + ' listed before ' + f.cut_date + ', test ' + f.test_n + ' after): median |log10 error| ' + f.radar3_test.median_abs_log10 + ' (about ' + Math.pow(10, f.radar3_test.median_abs_log10).toFixed(1) + '\u00D7 typical miss), ' + f.radar3_test.within_2x_pct + '% within 2\u00D7, ' + f.radar3_test.within_5x_pct + '% within 5\u00D7. Retired radar-2 on the same test set: ' + f.radar2_test.median_abs_log10 + ' / ' + f.radar2_test.within_2x_pct + '% / ' + f.radar2_test.within_5x_pct + '%.' }),
        el('li', { text: 'Slope below 1: market cap grows slower than TVL, so a 10\u00D7 bigger protocol is worth about ' + Math.pow(10, f.slope_b).toFixed(1) + '\u00D7, not 10\u00D7. Radar-2\u2019s flat 0.22\u00D7TVL missed exactly this.' }),
        el('li', { text: 'Rank ranges come from a deterministic 27-point grid (slope \u00B10.03, growth weight \u00D70.5/1/1.5, maturity floor 0.6/0.7/0.8): #lo\u2013hi beside each rank is where the row lands across the grid.' }),
        el('li', { text: 'Verdicts are costed: capital tier + gas + time at $' + m.time_value_per_hour + '/hour + T-bill hurdle ' + (m.tbill_rate * 100) + '%/yr for the hold = break-even airdrop. FARM needs implied \u2265$15M, break-even \u22640.005% of implied, 7d change >-5%; SKIP on 7d fall \u226520%, implied <$4M, or break-even >0.05%; else WATCH.' }),
        el('li', { text: 'Category durability from generic words only: core \u00D7' + m.category_core + ', bridge/staking-wrapper \u00D7' + m.category_wrapper + '. Unknown listing date uses ' + m.unknown_age_days + ' days.' }),
        el('li', { text: 'Token odds (radar-4): regularised logistic regression, 43 generic features, no protocol names. Out-of-fold on all ' + o.n + ' protocols: AUC ' + o.cv_auc + ', Brier ' + o.cv_brier + ' vs base-rate ' + o.base_brier + '; calibration quintiles predicted ' + o.quintiles.map(function (q) { return q.predicted; }).join('/') + ' vs observed ' + o.quintiles.map(function (q) { return q.observed; }).join('/') + '. Walk-forward by listing date is harder (AUC ' + o.walk_auc + ') because newer listings record tokens less often; placebos with shuffled labels score AUC ' + o.placebo_auc_mean + '. Odds never reorder the board; odds-weighted value = implied \u00D7 odds is a sensitivity line, not the rank.' })
      )
    );
  }

  function sandboxPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel sandbox' },
      el('h2', { text: 'Model sandbox' }),
      el('p', { class: 'sub', text: 'Move a constant and the board recomputes live with scoreOf, the same arithmetic lib/model.ts runs. board.json always uses the fitted constants.' }),
      slider('Power-law slope b', 'slope_b', 0.3, 0.8, 0.01),
      slider('Growth weight, up', 'growth_weight_up', 0, 1, 0.05),
      slider('Growth weight, down', 'growth_weight_down', 0, 1.5, 0.05),
      slider('Per extra chain', 'chain_step', 0, 0.12, 0.01),
      el('button', { class: 'button', type: 'button', text: isDefaultModel() ? 'Fitted constants in use' : 'Reset to fitted constants', onclick: function () { state.model = Object.assign({}, m); render(); } })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var s = scoreOf(row, state.model);
    var steps = farmSteps(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' (range #' + row.rank_lo + '\u2013' + row.rank_hi + ' across the 27-point grid)' + (WATCH[row.slug] ? ' \u00B7 watchlist' : ' \u00B7 early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' \u00B7 records no token' })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var f = DATA.evidence.fit;
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value, step by step (radar-4)' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'power law 10^(' + state.model.intercept_a.toFixed(3) + ' + ' + state.model.slope_b.toFixed(3) + ' \u00D7 log10 TVL)' }), el('b', { class: 'num', text: fmtUsd(Math.round(s.power)) })),
        el('div', null, el('span', { text: '\u00D7 growth (' + fmtPct(row.change_7d) + ' in 7d, capped \u00B130%)' }), el('b', { class: 'num', text: s.growthMult.toFixed(4) })),
        el('div', null, el('span', { text: '\u00D7 maturity (age ' + fmtAge(row.age_days) + ')' }), el('b', { class: 'num', text: s.maturity.toFixed(4) })),
        el('div', null, el('span', { text: '\u00D7 chains (' + (row.chains || []).length + ')' }), el('b', { class: 'num', text: s.chains.toFixed(4) })),
        el('div', null, el('span', { text: '\u00D7 category' }), el('b', { class: 'num', text: s.cat.toFixed(4) })),
        el('div', null, el('span', { text: '= adj (bounded 0.50\u20131.60)' }), el('b', { class: 'num', text: s.adj.toFixed(4) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(s.implied) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + (isDefaultModel()
        ? ': this page recomputes the row as ' + fmtUsd(s.implied) + (s.implied === row.implied_value_usd ? ', exactly the number board.json carries.' : ', which differs from board.json: the data would be stale.')
        : ': shown under your sandbox constants; board.json carries ' + fmtUsd(row.implied_value_usd) + ' under the fitted constants.') +
        ' Held-out check: fitted before ' + f.cut_date + ', median |log10 error| ' + f.radar3_test.median_abs_log10 +
        ' on ' + f.test_n + ' later listings (' + f.radar3_test.within_2x_pct + '% within 2\u00D7). An estimate, not a price or a promise.' })
    ));
    var o = DATA.evidence.odds;
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Token odds: ' + Math.round(row.token_odds * 100) + '% (' + row.odds_band + ')' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'records-a-token odds (logistic, generic features)' }), el('b', { class: 'num', text: row.token_odds.toFixed(3) })),
        el('div', null, el('span', { text: 'snapshot base rate' }), el('b', { class: 'num', text: o.base_rate.toFixed(3) })),
        el('div', { class: 'total' }, el('span', { text: 'odds-weighted value (sensitivity, not rank)' }), el('b', { class: 'num', text: fmtUsd(row.odds_weighted_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Cross-validated on all ' + o.n + ' protocols: AUC ' + o.cv_auc + ', Brier ' + o.cv_brier +
        ' vs base-rate ' + o.base_brier + '; walk-forward AUC ' + o.walk_auc + '; shuffled-label placebos AUC ' + o.placebo_auc_mean +
        '. Calibration quintiles (predicted \u2192 observed): ' +
        o.quintiles.map(function (q) { return q.predicted + '\u2192' + q.observed; }).join(', ') +
        '. Odds describe how token-like this record looks beside the snapshot; they do not predict a launch date and never move the rank.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Costed verdict: ' + row.verdict.toUpperCase() }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'capital tier (by TVL)' }), el('b', { class: 'num', text: '$' + row.capital_usd + ' for ' + row.hold_days + ' days' })),
        el('div', null, el('span', { text: 'gas (setup + weekly + revoke)' }), el('b', { class: 'num', text: '$' + row.gas_usd })),
        el('div', null, el('span', { text: 'T-bill hurdle 4.5%/yr + time $15/hr' }), el('b', { class: 'num', text: row.hours + ' hours' })),
        el('div', { class: 'total' }, el('span', { text: 'break-even airdrop' }), el('b', { class: 'num', text: '$' + row.break_even_usd + ' = ' + row.break_even_pct + '% of implied' }))
      ),
      el('p', { class: 'sub', text: row.verdict_reason + '. Rank range #' + row.rank_lo + '\u2013' + row.rank_hi +
        ' across the perturbation grid; treat neighbours inside that range as effectively tied.' }),
      el('p', { class: 'sub', text: 'Wage sensitivity: break-even is $' +
        (row.break_even_usd - row.hours * 15).toFixed(2) + ' if your time is free, $' + row.break_even_usd +
        ' at $15/hour, $' + (row.break_even_usd + row.hours * 15).toFixed(2) + ' at $30/hour. Against odds-weighted value ' +
        fmtUsd(row.odds_weighted_value_usd) + ' the $15/hour break-even is ' +
        (100 * row.break_even_usd / Math.max(row.odds_weighted_value_usd, 1)).toFixed(4) + '%.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('p', { class: 'sub', text: 'Eight concrete steps from this protocol\u2019s category, TVL, age and chains; the last restates the costed verdict. Every step states cost and time.' }),
      el('ol', { class: 'steps' }, steps.map(function (text) {
        var at = text.indexOf(' Cost: ');
        var action = at >= 0 ? text.slice(0, at) : text;
        var tail = at >= 0 ? text.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(masthead());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') {
      shell.appendChild(el('div', { class: 'grid2' }, modelPanel(), sandboxPanel()));
    }
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected && state.tab === 'pre-token') openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
    // Pressing "/" anywhere outside a field jumps to the board search.
    if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault();
      var box = document.getElementById('q');
      if (box) box.focus();
    }
  });
})();
