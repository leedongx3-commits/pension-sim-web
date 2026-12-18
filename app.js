/* ============================================================
   연금 비중 · 담보유지비율 시뮬레이터 — app.js
   - 연금저축 담보대출 방어 시뮬레이터
   - 퇴직연금 70:30 리밸런싱 계산기
   순수 바닐라 JS · 서드파티 없음 · 입력값은 이 브라우저에만 저장
   ============================================================ */
(function () {
  'use strict';

  var STORAGE_KEY = 'pension-sim-state-v1';
  var THEME_KEY = 'pension-sim-theme';
  var LOAN_RATES = [0, -5, -10, -15, -20, -30];
  var RETIRE_RATES = [-10, -15, -20, -30];
  var RETIRE_RISK_LIMIT = 70; // 퇴직연금 위험자산 한도 (%)
  var LOAN_MAX_LTV = 60;      // 통상 연금담보융자 한도 (평가액의 %)
  var WARN_GAP = 15;          // 주의 구간: 유지비율 + 15%p 미만

  function $(sel) { return document.querySelector(sel); }
  function num(v, fallback) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : (isFinite(fallback) ? fallback : 0);
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  function fmtWon(v) {
    if (!isFiniteNum(v)) return '—';
    return Math.round(v).toLocaleString('ko-KR') + '원';
  }
  function fmtShort(v) {
    if (!isFiniteNum(v)) return '—';
    var a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e8) {
      var eok = a / 1e8;
      var eokStr = Math.abs(eok - Math.round(eok)) < 0.005
        ? Math.round(eok).toLocaleString('ko-KR')
        : eok.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      return s + eokStr + '억 원';
    }
    if (a >= 1e4) {
      var man = a / 1e4;
      var manStr = Math.abs(man - Math.round(man)) < 0.05
        ? Math.round(man).toLocaleString('ko-KR')
        : man.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      return s + manStr + '만 원';
    }
    return s + Math.round(a).toLocaleString('ko-KR') + '원';
  }
  function fmtPct(v, digits) {
    if (!isFiniteNum(v)) return '—';
    return v.toFixed(digits == null ? 1 : digits) + '%';
  }
  function fmtPp(v, digits) {
    if (!isFiniteNum(v)) return '—';
    var d = digits == null ? 1 : digits;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%p';
  }
  function fmtRateLabel(r) {
    if (r === 0) return '현재';
    return (r < 0 ? '−' : '+') + Math.abs(r) + '%';
  }
  function numStr(v, digits) {
    var d = digits == null ? 0 : digits;
    return Number(v).toFixed(d);
  }

  /* ---------- 기본 상태 (범용 예시값) ---------- */
  function defaultState() {
    return {
      loan: {
        value: 10000000,
        debt: 6000000,
        keep: 140,
        funds: [
          { name: '배당·가치주 펀드', weight: 50, fee: 0.89 },
          { name: '성장·코스피 펀드', weight: 20, fee: 1.00 },
          { name: '채권형 펀드', weight: 30, fee: 0.35 }
        ]
      },
      retire: {
        total: 30000000,
        assets: [
          { key: 'etf', name: '저보수 ETF (밸류업 등)', weight: 40, fee: 0.01, risk: true },
          { key: 'active', name: '액티브 가치펀드', weight: 30, fee: 0.84, risk: true },
          { key: 'safe', name: '안전자산 (예금·단기채)', weight: 30, fee: 0.05, risk: false }
        ]
      }
    };
  }

  var state = defaultState();

  /* ---------- localStorage ---------- */
  function loadState() {
    var d = defaultState();
    try {
      var raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return d;
      if (raw.loan && typeof raw.loan === 'object') {
        d.loan.value = Math.max(0, num(raw.loan.value, d.loan.value));
        d.loan.debt = Math.max(0, num(raw.loan.debt, d.loan.debt));
        d.loan.keep = clamp(num(raw.loan.keep, d.loan.keep) || 140, 100, 300);
        if (Array.isArray(raw.loan.funds)) {
          var funds = raw.loan.funds.filter(function (f) { return f && typeof f === 'object'; }).slice(0, 6).map(function (f) {
            var nm = String(f.name == null ? '' : f.name).replace(/[\u0000-\u001f]/g, '').slice(0, 30);
            return {
              name: nm || '펀드',
              weight: clamp(num(f.weight, 0), 0, 100),
              fee: clamp(num(f.fee, 0), 0, 10)
            };
          });
          if (funds.length) d.loan.funds = funds;
        }
      }
      if (raw.retire && typeof raw.retire === 'object') {
        d.retire.total = Math.max(0, num(raw.retire.total, d.retire.total));
        if (Array.isArray(raw.retire.assets) && raw.retire.assets.length === 3) {
          raw.retire.assets.forEach(function (a, i) {
            if (!a || typeof a !== 'object') return;
            d.retire.assets[i].weight = clamp(num(a.weight, d.retire.assets[i].weight), 0, 100);
            d.retire.assets[i].fee = clamp(num(a.fee, d.retire.assets[i].fee), 0, 10);
          });
        }
      }
    } catch (e) { /* 손상된 저장값은 기본값으로 */ }
    return d;
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* 저장 불가 시 무시 */ }
  }

  /* ---------- theme ---------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var icon = $('#theme-icon');
    if (icon) icon.textContent = theme === 'dark' ? '☀️' : '🌙';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0e14' : '#f2f5fa');
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved === 'dark' || saved === 'light' ? saved : (prefersDark ? 'dark' : 'light'));
    var btn = $('#theme-toggle');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
      });
    }
  }

  /* ---------- toast ---------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  /* ============================================================
     1. 연금저축 담보대출 방어 시뮬레이터
     ============================================================ */
  var loanRowRefs = [];

  function loanTotals() {
    var funds = state.loan.funds;
    var sum = 0, feeSum = 0;
    funds.forEach(function (f) {
      sum += num(f.weight, 0);
      feeSum += num(f.weight, 0) * num(f.fee, 0);
    });
    return {
      sum: sum,
      weightedFee: sum > 0 ? feeSum / sum : 0
    };
  }

  function statusOf(ratio, keep) {
    if (ratio == null) return 'none';
    if (ratio < keep) return 'danger';
    if (ratio < keep + WARN_GAP) return 'warn';
    return 'safe';
  }
  function statusLabel(st) {
    return st === 'danger' ? '위험' : st === 'warn' ? '주의' : st === 'safe' ? '안전' : '해당 없음';
  }
  function statusBadge(st) {
    var cls = st === 'danger' ? 'badge-danger' : st === 'warn' ? 'badge-warn' : st === 'safe' ? 'badge-safe' : 'badge-muted';
    return '<span class="badge ' + cls + '">' + statusLabel(st) + '</span>';
  }

  function createLoanRow(fund, idx) {
    var row = document.createElement('div');
    row.className = 'fund-row';

    var top = document.createElement('div');
    top.className = 'fund-top';
    var sw = document.createElement('span');
    sw.className = 'fund-swatch';
    sw.style.background = ['#2563eb', '#0ea5a4', '#f59e0b', '#8b5cf6', '#ec4899', '#64748b'][idx % 6];
    sw.setAttribute('aria-hidden', 'true');
    var nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'fund-name';
    nameInput.maxLength = 30;
    nameInput.setAttribute('aria-label', '펀드 ' + (idx + 1) + ' 이름');
    nameInput.value = fund.name;
    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn fund-del';
    del.setAttribute('aria-label', '펀드 ' + (idx + 1) + ' 삭제');
    del.title = '펀드 삭제';
    del.textContent = '✕';
    top.appendChild(sw);
    top.appendChild(nameInput);
    top.appendChild(del);

    var bottom = document.createElement('div');
    bottom.className = 'fund-bottom';
    var sliderWrap = document.createElement('label');
    sliderWrap.className = 'slider-wrap';
    var sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = '비중';
    var range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '1';
    range.value = String(fund.weight);
    range.setAttribute('aria-label', '펀드 ' + (idx + 1) + ' 비중 슬라이더');
    var wOut = document.createElement('span');
    wOut.className = 'weight-out';
    wOut.textContent = Math.round(fund.weight) + '%';
    sliderWrap.appendChild(sr);
    sliderWrap.appendChild(range);
    sliderWrap.appendChild(wOut);

    var wField = document.createElement('label');
    wField.className = 'mini-field';
    wField.appendChild(document.createTextNode('비중'));
    var wNum = document.createElement('input');
    wNum.type = 'number';
    wNum.min = '0';
    wNum.max = '100';
    wNum.step = '1';
    wNum.value = String(fund.weight);
    wNum.setAttribute('aria-label', '펀드 ' + (idx + 1) + ' 비중(%)');
    wField.appendChild(wNum);
    wField.appendChild(document.createTextNode('%'));

    var fField = document.createElement('label');
    fField.className = 'mini-field';
    fField.appendChild(document.createTextNode('총보수'));
    var fNum = document.createElement('input');
    fNum.type = 'number';
    fNum.min = '0';
    fNum.max = '10';
    fNum.step = '0.01';
    fNum.value = String(fund.fee);
    fNum.setAttribute('aria-label', '펀드 ' + (idx + 1) + ' 연 총보수(%)');
    fField.appendChild(fNum);
    fField.appendChild(document.createTextNode('%/년'));

    bottom.appendChild(sliderWrap);
    bottom.appendChild(wField);
    bottom.appendChild(fField);

    var meta = document.createElement('div');
    meta.className = 'fund-meta';

    row.appendChild(top);
    row.appendChild(bottom);
    row.appendChild(meta);

    var ref = { row: row, name: nameInput, range: range, wNum: wNum, wOut: wOut, fNum: fNum, del: del, meta: meta };

    nameInput.addEventListener('input', function () {
      var i = loanRowRefs.indexOf(ref);
      if (i < 0) return;
      state.loan.funds[i].name = nameInput.value;
      save();
    });
    range.addEventListener('input', function () {
      var i = loanRowRefs.indexOf(ref);
      if (i < 0) return;
      var v = clamp(num(range.value, 0), 0, 100);
      state.loan.funds[i].weight = v;
      wNum.value = String(v);
      save();
      renderLoan();
    });
    wNum.addEventListener('input', function () {
      var i = loanRowRefs.indexOf(ref);
      if (i < 0) return;
      var v = clamp(num(wNum.value, 0), 0, 100);
      state.loan.funds[i].weight = v;
      range.value = String(v);
      save();
      renderLoan();
    });
    fNum.addEventListener('input', function () {
      var i = loanRowRefs.indexOf(ref);
      if (i < 0) return;
      var v = clamp(num(fNum.value, 0), 0, 10);
      state.loan.funds[i].fee = v;
      save();
      renderLoan();
    });
    del.addEventListener('click', function () {
      var i = loanRowRefs.indexOf(ref);
      if (i < 0) return;
      if (state.loan.funds.length <= 1) { toast('펀드는 최소 1개가 필요합니다'); return; }
      state.loan.funds.splice(i, 1);
      rebuildLoanFunds();
      save();
      renderLoan();
    });

    return ref;
  }

  function rebuildLoanFunds() {
    var box = $('#loan-funds');
    box.textContent = '';
    loanRowRefs = [];
    state.loan.funds.forEach(function (f, i) {
      var ref = createLoanRow(f, i);
      loanRowRefs.push(ref);
      box.appendChild(ref.row);
    });
    updateLoanDeleteBtns();
  }
  function updateLoanDeleteBtns() {
    var many = state.loan.funds.length > 1;
    loanRowRefs.forEach(function (ref) { ref.del.disabled = !many; });
  }

  function syncLoanFields() {
    $('#loan-value').value = String(state.loan.value);
    $('#loan-debt').value = String(state.loan.debt);
    $('#loan-keep').value = String(state.loan.keep);
  }

  function renderLoan() {
    var value = Math.max(0, num(state.loan.value, 0));
    var debt = Math.max(0, num(state.loan.debt, 0));
    var keep = clamp(num(state.loan.keep, 140) || 140, 100, 300);
    var t = loanTotals();

    /* hints */
    $('#loan-value-hint').textContent = '= ' + fmtShort(value);
    $('#loan-debt-hint').textContent = '= ' + fmtShort(debt) + ' · 한도 60%';

    /* weight badge */
    var badge = $('#loan-weight-badge');
    var sumOk = Math.abs(t.sum - 100) < 0.05;
    if (sumOk) {
      badge.textContent = '합계 100%';
      badge.className = 'tag';
    } else {
      badge.textContent = '합계 ' + (Math.round(t.sum * 10) / 10) + '% · 100%와 다름';
      badge.className = 'tag is-warn';
      badge.title = '합계가 100%가 아니면 합계 기준으로 비율을 환산해 계산합니다.';
    }

    /* fund row meta */
    loanRowRefs.forEach(function (ref, i) {
      var f = state.loan.funds[i];
      if (!f) return;
      var share = t.sum > 0 ? (num(f.weight, 0) / t.sum) : 0;
      var annual = value * share * num(f.fee, 0) / 100;
      ref.wOut.textContent = Math.round(num(f.weight, 0)) + '%';
      ref.meta.textContent = '환산 비중 ' + (share * 100).toFixed(1) + '% · 연 보수 약 ' + fmtWon(annual);
    });

    /* KPI: current ratio */
    var ratio = debt > 0 ? value / debt * 100 : null;
    var st = statusOf(ratio, keep);
    var ratioEl = $('#kpi-loan-ratio');
    ratioEl.className = 'kpi-value' + (st === 'danger' ? ' is-danger' : st === 'warn' ? ' is-warn' : st === 'safe' ? ' is-safe' : '');
    if (ratio == null) {
      ratioEl.textContent = debt === 0 && value > 0 ? '대출 없음' : '—';
      $('#kpi-loan-ratio-sub').textContent = '대출금액을 입력하면 담보비율이 표시됩니다';
    } else {
      ratioEl.textContent = fmtPct(ratio, 1);
      $('#kpi-loan-ratio-sub').textContent = '유지비율 ' + keep + '% 대비 ' + fmtPp(ratio - keep) + ' (' + statusLabel(st) + ')';
    }

    /* KPI: drop buffer */
    var bufferEl = $('#kpi-loan-buffer');
    var bufferSub = $('#kpi-loan-buffer-sub');
    if (debt > 0 && value > 0) {
      var buffer = (1 - (keep * debt / 100) / value) * 100;
      bufferEl.className = 'kpi-value' + (buffer <= 3 ? ' is-danger' : buffer <= 10 ? ' is-warn' : ' is-safe');
      if (buffer >= 0) {
        bufferEl.textContent = '−' + buffer.toFixed(1) + '%';
        bufferSub.textContent = '평가액이 ' + buffer.toFixed(1) + '% 하락하면 담보비율 ' + keep + '%에 도달';
      } else {
        bufferEl.textContent = '이미 기준 미달';
        bufferSub.textContent = '담보비율이 유지비율보다 ' + Math.abs(keep - ratio).toFixed(1) + '%p 낮습니다';
      }
    } else {
      bufferEl.className = 'kpi-value';
      bufferEl.textContent = '—';
      bufferSub.textContent = '대출이 없으면 해당 없음';
    }

    /* KPI: weighted fee & annual fee */
    $('#kpi-loan-fee').textContent = fmtPct(t.weightedFee, 2);
    $('#kpi-loan-fee-won').textContent = fmtWon(value * t.weightedFee / 100);
    var feeKpi = $('#kpi-loan-fee');
    feeKpi.title = '펀드별 연 총보수를 비중으로 가중평균한 값입니다.';

    /* limit note */
    var note = $('#loan-limit-note');
    var limit = value * LOAN_MAX_LTV / 100;
    if (value > 0 && debt > limit + 0.5) {
      note.hidden = false;
      note.className = 'inline-note note-danger';
      note.textContent = '⚠ 대출금액이 통상 한도(평가금액의 ' + LOAN_MAX_LTV + '%, ' + fmtWon(limit) + ')를 ' + fmtWon(debt - limit) + ' 초과합니다. 실제 한도·담보평가 기준은 증권사 공지·약관을 확인하세요.';
    } else if (value > 0) {
      note.hidden = false;
      note.className = 'inline-note note-info';
      note.textContent = '통상 대출 한도(평가금액의 ' + LOAN_MAX_LTV + '%) 기준 최대 ' + fmtWon(limit) + ' · 현재 한도 여유 ' + fmtWon(Math.max(0, limit - debt));
    } else {
      note.hidden = true;
    }

    /* scenarios */
    var html = '';
    LOAN_RATES.forEach(function (r) {
      var ev = value * (1 + r / 100);
      var scRatio = debt > 0 ? ev / debt * 100 : null;
      var scSt = statusOf(scRatio, keep);
      var badgeCls = scSt === 'danger' ? 'badge-danger' : scSt === 'warn' ? 'badge-warn' : scSt === 'safe' ? 'badge-safe' : 'badge-muted';
      var ratioCls = scSt === 'danger' ? 'is-danger' : scSt === 'warn' ? 'is-warn' : scSt === 'safe' ? 'is-safe' : '';
      var maxVal = keep * 1.6;
      var fillPct = scRatio == null ? 0 : clamp(scRatio / maxVal * 100, 0, 100);
      var markPct = 100 / 1.6;

      var actionText, actionCls;
      if (debt <= 0) {
        actionText = '대출이 없어 담보비율 관리가 필요 없습니다';
        actionCls = 'is-ok';
      } else if (scSt === 'danger') {
        var repay = Math.max(0, debt - ev * 100 / keep);
        actionText = '추가 상환 약 ' + fmtWon(repay) + ' 필요 (또는 추가 담보)';
        actionCls = 'is-danger';
      } else {
        actionText = '유지비율까지 여유 ' + (scRatio - keep).toFixed(1) + '%p · 추가 담보 없음';
        actionCls = 'is-ok';
      }

      html += '<div class="sc-card st-' + scSt + '">' +
        '<div class="sc-head"><span class="sc-rate">' + fmtRateLabel(r) + '</span>' + statusBadge(scSt) + '</div>' +
        '<div><div class="sc-label">담보비율</div><div class="sc-ratio ' + ratioCls + '">' + (scRatio == null ? '—' : fmtPct(scRatio, 1)) + '</div></div>' +
        '<div class="sc-bar" aria-hidden="true"><span class="sc-bar-fill ' + ratioCls + '" style="width:' + fillPct.toFixed(1) + '%"></span><span class="sc-bar-mark" style="left:' + markPct.toFixed(1) + '%"></span></div>' +
        '<div class="sc-rows">' +
          '<div class="sc-row"><span>예상 평가액</span><strong>' + fmtWon(ev) + '</strong></div>' +
          '<div class="sc-row"><span>대출금</span><strong>' + fmtWon(debt) + '</strong></div>' +
          (debt > 0 ? '<div class="sc-row"><span>기준 필요 평가액</span><strong>' + fmtWon(keep * debt / 100) + '</strong></div>' : '') +
        '</div>' +
        '<div class="sc-action ' + actionCls + '">' + actionText + '</div>' +
      '</div>';
    });
    $('#loan-scenarios').innerHTML = html;
  }

  /* ============================================================
     2. 퇴직연금 70:30 리밸런싱 계산기
     ============================================================ */
  var retireRowRefs = [];

  function retireTotals() {
    var assets = state.retire.assets;
    var sum = 0, riskW = 0, feeSum = 0;
    assets.forEach(function (a) {
      var w = num(a.weight, 0);
      sum += w;
      if (a.risk) riskW += w;
      feeSum += w * num(a.fee, 0);
    });
    var riskPct = sum > 0 ? riskW / sum * 100 : 0;
    return {
      sum: sum,
      riskPct: riskPct,
      safePct: 100 - riskPct,
      weightedFee: sum > 0 ? feeSum / sum : 0
    };
  }

  function createRetireRow(asset, idx) {
    var row = document.createElement('div');
    row.className = 'fund-row';

    var top = document.createElement('div');
    top.className = 'fund-top';
    var sw = document.createElement('span');
    sw.className = 'fund-swatch';
    sw.style.background = asset.key === 'etf' ? 'var(--etf)' : asset.key === 'active' ? 'var(--active)' : 'var(--safe-asset)';
    sw.setAttribute('aria-hidden', 'true');
    var title = document.createElement('div');
    title.className = 'fund-name-static';
    title.style.flex = '1';
    title.style.fontWeight = '700';
    title.style.fontSize = '14px';
    title.textContent = asset.name;
    var riskBadge = document.createElement('span');
    riskBadge.className = 'badge ' + (asset.risk ? 'badge-info' : 'badge-safe');
    riskBadge.textContent = asset.risk ? '위험자산' : '안전자산';
    top.appendChild(sw);
    top.appendChild(title);
    top.appendChild(riskBadge);

    var bottom = document.createElement('div');
    bottom.className = 'fund-bottom';
    var sliderWrap = document.createElement('label');
    sliderWrap.className = 'slider-wrap';
    var sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = '비중';
    var range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '1';
    range.value = String(asset.weight);
    range.setAttribute('aria-label', asset.name + ' 비중 슬라이더');
    var wOut = document.createElement('span');
    wOut.className = 'weight-out';
    wOut.textContent = Math.round(asset.weight) + '%';
    sliderWrap.appendChild(sr);
    sliderWrap.appendChild(range);
    sliderWrap.appendChild(wOut);

    var wField = document.createElement('label');
    wField.className = 'mini-field';
    wField.appendChild(document.createTextNode('비중'));
    var wNum = document.createElement('input');
    wNum.type = 'number';
    wNum.min = '0';
    wNum.max = '100';
    wNum.step = '1';
    wNum.value = String(asset.weight);
    wNum.setAttribute('aria-label', asset.name + ' 비중(%)');
    wField.appendChild(wNum);
    wField.appendChild(document.createTextNode('%'));

    var fField = document.createElement('label');
    fField.className = 'mini-field';
    fField.appendChild(document.createTextNode('총보수'));
    var fNum = document.createElement('input');
    fNum.type = 'number';
    fNum.min = '0';
    fNum.max = '10';
    fNum.step = '0.01';
    fNum.value = String(asset.fee);
    fNum.setAttribute('aria-label', asset.name + ' 연 총보수(%)');
    fField.appendChild(fNum);
    fField.appendChild(document.createTextNode('%/년'));

    bottom.appendChild(sliderWrap);
    bottom.appendChild(wField);
    bottom.appendChild(fField);

    var meta = document.createElement('div');
    meta.className = 'fund-meta';

    row.appendChild(top);
    row.appendChild(bottom);
    row.appendChild(meta);

    var ref = { key: asset.key, row: row, range: range, wNum: wNum, wOut: wOut, fNum: fNum, meta: meta };

    range.addEventListener('input', function () {
      var v = clamp(num(range.value, 0), 0, 100);
      asset.weight = v;
      wNum.value = String(v);
      save();
      renderRetire();
    });
    wNum.addEventListener('input', function () {
      var v = clamp(num(wNum.value, 0), 0, 100);
      asset.weight = v;
      range.value = String(v);
      save();
      renderRetire();
    });
    fNum.addEventListener('input', function () {
      asset.fee = clamp(num(fNum.value, 0), 0, 10);
      save();
      renderRetire();
    });

    return ref;
  }

  function rebuildRetireRows() {
    var box = $('#retire-assets');
    box.textContent = '';
    retireRowRefs = [];
    state.retire.assets.forEach(function (a, i) {
      var ref = createRetireRow(a, i);
      retireRowRefs.push(ref);
      box.appendChild(ref.row);
    });
  }

  function renderRetire() {
    var total = Math.max(0, num(state.retire.total, 0));
    var t = retireTotals();
    var assets = state.retire.assets;

    $('#retire-total-hint').textContent = '= ' + fmtShort(total);

    /* weight badge */
    var badge = $('#retire-weight-badge');
    if (Math.abs(t.sum - 100) < 0.05) {
      badge.textContent = '합계 100%';
      badge.className = 'tag';
    } else {
      badge.textContent = '합계 ' + (Math.round(t.sum * 10) / 10) + '% · 100%와 다름';
      badge.className = 'tag is-warn';
      badge.title = '합계가 100%가 아니면 합계 기준으로 비율을 환산해 계산합니다.';
    }

    /* row meta + normalized pct */
    retireRowRefs.forEach(function (ref, i) {
      var a = assets[i];
      if (!a) return;
      var share = t.sum > 0 ? num(a.weight, 0) / t.sum : 0;
      var amt = total * share;
      var annual = amt * num(a.fee, 0) / 100;
      ref.wOut.textContent = Math.round(num(a.weight, 0)) + '%';
      ref.meta.textContent = '환산 비중 ' + (share * 100).toFixed(1) + '% · 현재 약 ' + fmtWon(amt) + ' · 연 보수 약 ' + fmtWon(annual);
    });

    /* KPIs */
    var riskPct = t.riskPct, safePct = t.safePct;
    var over = riskPct > RETIRE_RISK_LIMIT + 0.05;
    var riskEl = $('#kpi-retire-risk');
    riskEl.textContent = fmtPct(riskPct, 1);
    riskEl.className = 'kpi-value ' + (over ? 'is-danger' : 'is-safe');
    if (over) {
      $('#kpi-retire-risk-sub').textContent = '70% 한도 초과 ' + (riskPct - RETIRE_RISK_LIMIT).toFixed(1) + '%p';
    } else {
      $('#kpi-retire-risk-sub').textContent = '한도 70%까지 여유 ' + (RETIRE_RISK_LIMIT - riskPct).toFixed(1) + '%p';
    }

    var safeEl = $('#kpi-retire-safe');
    safeEl.textContent = fmtPct(safePct, 1);
    safeEl.className = 'kpi-value ' + (safePct < 30 - 0.05 ? 'is-danger' : 'is-safe');
    $('#kpi-retire-safe-sub').textContent = safePct < 30 - 0.05
      ? '최소 30%보다 ' + (30 - safePct).toFixed(1) + '%p 부족'
      : '최소 30% 충족 · ' + fmtWon(total * safePct / 100);

    $('#kpi-retire-fee').textContent = fmtPct(t.weightedFee, 2);
    $('#kpi-retire-fee-won').textContent = fmtWon(total * t.weightedFee / 100);

    /* rule note */
    var note = $('#retire-rule-note');
    note.hidden = false;
    if (over) {
      var moveAmt = total * (riskPct - RETIRE_RISK_LIMIT) / 100;
      note.className = 'inline-note note-danger';
      note.textContent = '⚠ 위험자산 비중이 70% 한도를 ' + (riskPct - RETIRE_RISK_LIMIT).toFixed(1) + '%p 초과합니다. 안전자산으로 약 ' + fmtWon(moveAmt) + '을 옮겨 70:30에 맞추세요.';
    } else {
      note.className = 'inline-note note-ok';
      note.textContent = '✓ 위험자산 70% 한도 이내입니다. (현재 ' + riskPct.toFixed(1) + '% · 안전자산 ' + safePct.toFixed(1) + '%)';
    }

    /* allocation bar + legend */
    assets.forEach(function (a) {
      var share = t.sum > 0 ? num(a.weight, 0) / t.sum * 100 : 0;
      var seg = document.getElementById('seg-' + a.key);
      if (seg) seg.style.width = share.toFixed(2) + '%';
      var lg = document.getElementById('lg-' + a.key);
      if (lg) lg.textContent = share.toFixed(1) + '% · ' + fmtWon(total * share / 100);
    });

    /* scenarios */
    var riskAmt = total * riskPct / 100;
    var safeAmt = total * safePct / 100;
    var html = '';
    RETIRE_RATES.forEach(function (r) {
      var evRisk = riskAmt * (1 + r / 100);
      var totalAfter = evRisk + safeAmt;
      var pctAfter = totalAfter > 0 ? evRisk / totalAfter * 100 : 0;
      var targetRisk = totalAfter * RETIRE_RISK_LIMIT / 100;
      var need = Math.max(0, targetRisk - evRisk);
      if (need < 1) need = 0;
      var capped = Math.min(need, safeAmt);
      var each = capped / 3;
      var safeLeft = safeAmt - capped;
      var shortfall = need - capped;
      var stAfter = pctAfter > RETIRE_RISK_LIMIT + 0.05 ? 'danger' : 'safe';
      var ratioCls = stAfter === 'danger' ? 'is-danger' : 'is-safe';
      var fillPct = clamp(pctAfter, 0, 100);
      var shortAfter = pctAfter - RETIRE_RISK_LIMIT;

      var badgeHtml, actionText;
      if (need === 0) {
        badgeHtml = '<span class="badge badge-safe">투입 불필요</span>';
        actionText = '위험자산 비중이 이미 70% 이상 — 안전자산 투입이 필요 없습니다';
      } else if (shortfall > 0.5) {
        badgeHtml = '<span class="badge badge-warn">안전자산 부족</span>';
        actionText = '안전자산 한도 내 ' + fmtWon(capped) + '만 투입 (부족 ' + fmtWon(shortfall) + ')';
      } else {
        badgeHtml = '<span class="badge badge-info">3분할 투입</span>';
        actionText = '총 ' + fmtWon(capped) + '을 3회로 나눠 투입 → 위험자산 70% 복원';
      }

      html += '<div class="sc-card st-' + (need === 0 ? 'safe' : shortAfter > 0 ? 'danger' : 'warn') + '">' +
        '<div class="sc-head"><span class="sc-rate">' + fmtRateLabel(r) + '</span>' + badgeHtml + '</div>' +
        '<div><div class="sc-label">하락 후 위험자산 비중</div><div class="sc-ratio ' + ratioCls + '">' + fmtPct(pctAfter, 1) + '</div></div>' +
        '<div class="sc-bar" aria-hidden="true"><span class="sc-bar-fill ' + ratioCls + '" style="width:' + fillPct.toFixed(1) + '%"></span><span class="sc-bar-mark" style="left:70%"></span></div>' +
        '<div class="sc-rows">' +
          '<div class="sc-row"><span>위험자산 평가액</span><strong>' + fmtWon(evRisk) + '</strong></div>' +
          '<div class="sc-row"><span>안전자산</span><strong>' + fmtWon(safeAmt) + '</strong></div>' +
          '<div class="sc-row"><span>70% 목표까지 부족</span><strong>' + fmtWon(need) + '</strong></div>' +
        '</div>' +
        '<div class="sc-tranches">' +
          '<div class="sc-row"><span>리밸런싱 투입액</span><strong>' + fmtWon(capped) + '</strong></div>' +
          '<div class="sc-row"><span>1회차 (1/3)</span><strong>' + fmtWon(each) + '</strong></div>' +
          '<div class="sc-row"><span>2회차 (1/3)</span><strong>' + fmtWon(each) + '</strong></div>' +
          '<div class="sc-row"><span>3회차 (1/3)</span><strong>' + fmtWon(each) + '</strong></div>' +
          '<div class="sc-row"><span>3회 후 안전자산 잔여</span><strong>' + fmtWon(safeLeft) + '</strong></div>' +
        '</div>' +
        '<div class="sc-action ' + (need === 0 ? 'is-ok' : shortfall > 0.5 ? 'is-danger' : 'is-ok') + '">' + actionText + '</div>' +
      '</div>';
    });
    $('#retire-scenarios').innerHTML = html;
  }

  /* ---------- 100% 자동 맞춤 ---------- */
  function normalizeWeights(items) {
    var n = items.length;
    if (!n) return;
    var sum = 0;
    items.forEach(function (it) { sum += Math.max(0, num(it.weight, 0)); });
    var result;
    if (sum <= 0) {
      var base = Math.floor(100 / n), rem = 100 - base * n;
      result = items.map(function (_, i) { return base + (i < rem ? 1 : 0); });
    } else {
      var raw = items.map(function (it) { return Math.max(0, num(it.weight, 0)) / sum * 100; });
      var floors = raw.map(Math.floor);
      var used = floors.reduce(function (a, b) { return a + b; }, 0);
      var rem2 = 100 - used;
      var order = raw.map(function (v, i) { return { i: i, frac: v - Math.floor(v) }; })
        .sort(function (a, b) { return b.frac - a.frac; });
      for (var k = 0; k < rem2; k++) floors[order[k % n].i] += 1;
      result = floors;
    }
    items.forEach(function (it, i) { it.weight = result[i]; });
  }

  /* ---------- 이벤트 연결 ---------- */
  function bindEvents() {
    /* loan top fields */
    $('#loan-value').addEventListener('input', function (e) {
      state.loan.value = Math.max(0, num(e.target.value, 0));
      save(); renderLoan();
    });
    $('#loan-debt').addEventListener('input', function (e) {
      state.loan.debt = Math.max(0, num(e.target.value, 0));
      save(); renderLoan();
    });
    $('#loan-keep').addEventListener('input', function (e) {
      state.loan.keep = clamp(num(e.target.value, 140) || 140, 100, 300);
      save(); renderLoan();
    });
    $('#loan-fit').addEventListener('click', function () {
      normalizeWeights(state.loan.funds);
      rebuildLoanFunds();
      save(); renderLoan();
      toast('비중 합계를 100%로 맞췄습니다');
    });
    $('#loan-add-fund').addEventListener('click', function () {
      if (state.loan.funds.length >= 6) { toast('펀드는 최대 6개까지 추가할 수 있습니다'); return; }
      state.loan.funds.push({ name: '새 펀드', weight: 0, fee: 0.5 });
      rebuildLoanFunds();
      save(); renderLoan();
    });
    $('#reset-loan').addEventListener('click', function () {
      state.loan = defaultState().loan;
      syncLoanFields();
      rebuildLoanFunds();
      save(); renderLoan();
      toast('담보대출 시뮬레이터를 초기값으로 되돌렸습니다');
    });

    /* retire fields */
    $('#retire-total').addEventListener('input', function (e) {
      state.retire.total = Math.max(0, num(e.target.value, 0));
      save(); renderRetire();
    });
    $('#retire-fit').addEventListener('click', function () {
      normalizeWeights(state.retire.assets);
      rebuildRetireRows();
      save(); renderRetire();
      toast('비중 합계를 100%로 맞췄습니다');
    });
    $('#reset-retire').addEventListener('click', function () {
      state.retire = defaultState().retire;
      $('#retire-total').value = String(state.retire.total);
      rebuildRetireRows();
      save(); renderRetire();
      toast('퇴직연금 계산기를 초기값으로 되돌렸습니다');
    });

    /* reset all */
    $('#reset-all').addEventListener('click', function () {
      state = defaultState();
      syncLoanFields();
      $('#retire-total').value = String(state.retire.total);
      rebuildLoanFunds();
      rebuildRetireRows();
      save(); renderLoan(); renderRetire();
      toast('모든 입력값을 초기값으로 되돌렸습니다');
    });
  }

  /* ---------- 시작 ---------- */
  function init() {
    initTheme();
    state = loadState();
    syncLoanFields();
    $('#retire-total').value = String(state.retire.total);
    rebuildLoanFunds();
    rebuildRetireRows();
    bindEvents();
    renderLoan();
    renderRetire();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
