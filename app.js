/* ==========================================================================
   용돈기입장 — 앱 로직 (바닐라 JS, localStorage)
   - 서버 없이 기기 브라우저에만 저장
   - 지출/수입 입력, 월 요약·예산, 내역 필터·수정, 분류 관리, JSON/CSV 백업
   ========================================================================== */
'use strict';

/* ------------------------------ 상수 ------------------------------ */
const STORAGE_KEY = 'yongdon-note.v1';
const METHODS = ['카드', '현금', '계좌이체'];
const DEFAULT_EXPENSE = ['식비', '커피', '담배', '교통·주유', '생필품', '병원·약국', '여가·모임', '기타'];
const DEFAULT_INCOME = ['월급·수입', '부수입', '용돈', '기타수입'];
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DONUT_COLORS = ['#1e3a5f', '#2f6fb2', '#4a90d9', '#74aee0', '#9fc7ea', '#6b8ba8'];
const DONUT_REST_COLOR = '#c4d6e7';

/* ------------------------------ DOM 헬퍼 ------------------------------ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
const escAttr = esc;

/* ------------------------------ 날짜/숫자 유틸 ------------------------------ */
const pad2 = (n) => String(n).padStart(2, '0');

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function currentMonth() {
  return todayISO().slice(0, 7);
}
function monthLabel(ym) {
  const [y, m] = ym.split('-');
  return `${y}년 ${Number(m)}월`;
}
function addMonths(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}
function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
function dayLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${m}월 ${d}일 (${wd})`;
}
function shortDate(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}월 ${d}일`;
}
function formatNumber(n) {
  return Math.round(Number(n) || 0).toLocaleString('ko-KR');
}
function won(n) {
  return `${formatNumber(n)}원`;
}
function digits(str) {
  return String(str || '').replace(/[^\d]/g, '');
}
function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
/* 그래프 축처럼 좁은 곳에 쓰는 짧은 금액 표기: 24.7만, 320만, 1.2억 */
function compactNumber(n) {
  const value = Math.abs(Math.round(Number(n) || 0));
  if (value >= 100000000) {
    const eok = value / 100000000;
    return `${eok >= 10 ? Math.round(eok) : eok.toFixed(1).replace(/\.0$/, '')}억`;
  }
  if (value >= 10000) {
    const man = value / 10000;
    return `${man >= 100 ? Math.round(man) : man.toFixed(1).replace(/\.0$/, '')}만`;
  }
  return formatNumber(value);
}
/* 축 최댓값을 1·2·2.5·5·10 배수의 눈금으로 올림 */
function niceMax(value) {
  if (!value || value <= 0) return 10000;
  const target = value * 1.08;
  const mag = Math.pow(10, Math.floor(Math.log10(target)));
  const norm = target / mag;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10];
  const step = steps.find((s) => norm <= s) || 10;
  return step * mag;
}

/* ------------------------------ 상태 ------------------------------ */
const ui = {
  tab: 'summary',
  month: currentMonth(),
  inputType: 'expense',
  inputMethod: '카드',
  inputCategory: { expense: null, income: null },
  listFilter: 'all',
  listCategory: 'all',
  listQuery: '',
  catType: 'expense',
  editingCatId: null,
  trendMode: 'day',
  trendSel: null,
};

let db = null;
let amountRaw = 0;
let lastFocusCat = { expense: null, income: null };

/* ------------------------------ 데이터 ------------------------------ */
function makeDefaultDb() {
  return {
    version: 1,
    budget: 0,
    budgetSample: false,
    categories: {
      expense: DEFAULT_EXPENSE.map((name, i) => ({ id: `e${i + 1}`, name })),
      income: DEFAULT_INCOME.map((name, i) => ({ id: `i${i + 1}`, name })),
    },
    entries: [],
  };
}

function normalizeDb(raw) {
  const base = makeDefaultDb();
  const out = {
    version: 1,
    budget: 0,
    budgetSample: false,
    categories: { expense: [], income: [] },
    entries: [],
  };

  const src = raw && typeof raw === 'object' ? raw : {};
  const budget = Math.floor(Number(src.budget) || 0);
  out.budget = budget > 0 ? Math.min(budget, 1000000000) : 0;
  out.budgetSample = !!src.budgetSample;

  ['expense', 'income'].forEach(function (type) {
    const source = src.categories && Array.isArray(src.categories[type]) ? src.categories[type] : [];
    const seen = new Set();
    source.forEach(function (cat) {
      if (!cat || typeof cat !== 'object') return;
      const name = String(cat.name || '').trim().slice(0, 12);
      if (!name || seen.has(name)) return;
      seen.add(name);
      out.categories[type].push({ id: String(cat.id || uid('cat')), name });
    });
    if (!out.categories[type].length) {
      out.categories[type] = base.categories[type].map((c) => ({ id: c.id, name: c.name }));
    }
  });

  const validIds = new Set(out.categories.expense.concat(out.categories.income).map((c) => c.id));
  const rawEntries = Array.isArray(src.entries) ? src.entries : [];
  rawEntries.forEach(function (entry) {
    if (!entry || typeof entry !== 'object') return;
    const type = entry.type === 'income' ? 'income' : 'expense';
    const amount = Math.floor(Number(entry.amount) || 0);
    const date = String(entry.date || '');
    if (!amount || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let categoryId = String(entry.categoryId || '');
    if (!validIds.has(categoryId)) {
      const pool = out.categories[type];
      const byName = pool.find((c) => c.name === String(entry.categoryName || entry.category || ''));
      categoryId = (byName || pool[0]).id;
    }
    const method = METHODS.indexOf(entry.method) >= 0 ? entry.method : METHODS[0];
    out.entries.push({
      id: String(entry.id || uid('en')),
      type,
      amount,
      date,
      method,
      categoryId,
      memo: String(entry.memo || '').slice(0, 40),
      createdAt: Number(entry.createdAt) || 0,
      sample: !!entry.sample,
    });
  });

  return out;
}

function saveDb() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    toast('저장 공간이 부족해요. 백업 후 정리해 주세요.');
  }
}

function loadDb() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    raw = null;
  }
  if (!raw) {
    db = makeDefaultDb();
    seedSample(db);
    saveDb();
    return;
  }
  try {
    db = normalizeDb(JSON.parse(raw));
  } catch (err) {
    db = makeDefaultDb();
  }
}

function categoryOf(id) {
  for (const type of ['expense', 'income']) {
    const found = db.categories[type].find((c) => c.id === id);
    if (found) return found;
  }
  return null;
}
function categoryName(id) {
  const cat = categoryOf(id);
  return cat ? cat.name : '기타';
}
function categoryColorClass(type) {
  return type === 'income' ? 'income' : '';
}

/* ------------------------------ 예시 데이터 ------------------------------ */
function seedSample(target) {
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const day = today.getDate();
  const ym = `${y}-${pad2(m + 1)}`;
  const prevDate = new Date(y, m, 0);
  const pym = `${prevDate.getFullYear()}-${pad2(prevDate.getMonth() + 1)}`;
  const now = Date.now();

  const findCat = (type, name) => {
    const pool = target.categories[type];
    const found = pool.find((c) => c.name === name);
    return found ? found.id : pool[0].id;
  };

  const push = (type, name, amount, date, method, memo, stamp) => {
    target.entries.push({
      id: uid('en'),
      type,
      amount,
      date,
      method,
      categoryId: findCat(type, name),
      memo,
      createdAt: stamp,
      sample: true,
    });
  };

  /* 이번 달 */
  push('income', '월급·수입', 3200000, `${ym}-01`, '계좌이체', '이번 달 급여', now - 900 * 1000);
  const rows = [
    { off: 0, type: 'expense', name: '식비', amount: 9500, method: '카드', memo: '김밥 한 줄' },
    { off: 1, type: 'expense', name: '교통·주유', amount: 15000, method: '카드', memo: '택시' },
    { off: 2, type: 'expense', name: '커피', amount: 4200, method: '현금', memo: '' },
    { off: 3, type: 'expense', name: '식비', amount: 32000, method: '카드', memo: '저녁 외식' },
    { off: 5, type: 'expense', name: '병원·약국', amount: 8000, method: '카드', memo: '감기약' },
    { off: 7, type: 'income', name: '부수입', amount: 150000, method: '계좌이체', memo: '중고 거래' },
    { off: 9, type: 'expense', name: '여가·모임', amount: 45000, method: '카드', memo: '친구 모임' },
    { off: 11, type: 'expense', name: '생필품', amount: 18900, method: '카드', memo: '세제·휴지' },
    { off: 13, type: 'expense', name: '담배', amount: 4500, method: '현금', memo: '' },
    { off: 15, type: 'expense', name: '커피', amount: 5800, method: '카드', memo: '카페라떼' },
    { off: 17, type: 'expense', name: '식비', amount: 28000, method: '카드', memo: '장보기' },
    { off: 19, type: 'expense', name: '교통·주유', amount: 60000, method: '카드', memo: '주유' },
    { off: 21, type: 'expense', name: '식비', amount: 12000, method: '현금', memo: '점심 백반' },
  ];
  rows.forEach(function (row, idx) {
    if (row.off > day - 1) return;
    const d = new Date(y, m, day - row.off);
    const date = `${ym}-${pad2(d.getDate())}`;
    /* 미래 날짜가 되지 않도록 보정 (월 시작 직후) */
    if (date > todayISO()) return;
    push(row.type, row.name, row.amount, date, row.method, row.memo, now - idx * 60000);
  });

  /* 지난 달 — 월 이동을 확인할 수 있게 소량 */
  const lastDay = prevDate.getDate();
  const prevRows = [
    { d: 1, type: 'income', name: '월급·수입', amount: 3200000, method: '계좌이체', memo: '지난달 급여' },
    { d: 3, type: 'expense', name: '식비', amount: 24000, method: '카드', memo: '장보기' },
    { d: 8, type: 'expense', name: '커피', amount: 5000, method: '현금', memo: '' },
    { d: 12, type: 'expense', name: '교통·주유', amount: 55000, method: '카드', memo: '주유' },
    { d: 17, type: 'expense', name: '여가·모임', amount: 38000, method: '카드', memo: '영화·저녁' },
    { d: 21, type: 'expense', name: '생필품', amount: 21500, method: '카드', memo: '' },
    { d: 25, type: 'expense', name: '병원·약국', amount: 12000, method: '카드', memo: '치과' },
  ];
  prevRows.forEach(function (row, idx) {
    if (row.d > lastDay) return;
    push(row.type, row.name, row.amount, `${pym}-${pad2(row.d)}`, row.method, row.memo, now - 3600000 - idx * 60000);
  });

  if (!target.budget) {
    target.budget = 600000;
    target.budgetSample = true;
  }
}

/* ------------------------------ 토스트 ------------------------------ */
let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  requestAnimationFrame(() => el.classList.add('show'));
  toastTimer = setTimeout(function () {
    el.classList.remove('show');
    setTimeout(function () {
      if (!el.classList.contains('show')) el.hidden = true;
    }, 240);
  }, 2000);
}

/* ------------------------------ 모달 ------------------------------ */
let pendingConfirm = null;

function openSheet(html) {
  const overlay = $('#overlay');
  const sheet = $('#sheet');
  sheet.innerHTML = html;
  sheet.onclick = null;
  overlay.hidden = false;
}
function closeSheet() {
  $('#overlay').hidden = true;
  const sheet = $('#sheet');
  sheet.innerHTML = '';
  sheet.onclick = null;
  if (pendingConfirm) {
    const resolve = pendingConfirm;
    pendingConfirm = null;
    resolve(false);
  }
}

function confirmDialog(options) {
  return new Promise(function (resolve) {
    const title = options.title || '확인';
    const okLabel = options.okLabel || '확인';
    openSheet(
      `<div class="sheet-head"><h3 class="sheet-title">${esc(title)}</h3><button class="sheet-close" type="button" data-confirm="cancel" aria-label="닫기">×</button></div>
       <p class="confirm-text">${options.message || ''}</p>
       <div class="sheet-actions">
         <button class="btn ghost" type="button" data-confirm="cancel">취소</button>
         <button class="btn primary" type="button" data-confirm="ok">${esc(okLabel)}</button>
       </div>`
    );
    const sheet = $('#sheet');
    const finish = (value) => {
      pendingConfirm = null;
      closeSheet();
      resolve(value);
    };
    pendingConfirm = finish;
    sheet.onclick = function (event) {
      const btn = event.target.closest('[data-confirm]');
      if (!btn) return;
      finish(btn.dataset.confirm === 'ok');
    };
  });
}

/* ------------------------------ 공통 렌더 ------------------------------ */
function sortedEntries(list) {
  return list.slice().sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}
function entriesOfMonth(ym) {
  return db.entries.filter((e) => e.date.slice(0, 7) === ym);
}
function sumAmount(list) {
  return list.reduce((acc, e) => acc + e.amount, 0);
}

function renderTopSub() {
  $('#topSub').textContent = `오늘 ${dayLabel(todayISO())}`;
}

function renderMonthLabels() {
  $$('.js-month').forEach((el) => {
    el.textContent = monthLabel(ui.month);
  });
  const atCurrent = ui.month >= currentMonth();
  $$('.js-next').forEach((btn) => {
    btn.disabled = atCurrent;
  });
}

/* ------------------------------ 요약 ------------------------------ */
function renderSummary() {
  const ym = ui.month;
  const list = entriesOfMonth(ym);
  const income = sumAmount(list.filter((e) => e.type === 'income'));
  const expense = sumAmount(list.filter((e) => e.type === 'expense'));
  const net = income - expense;

  $('#statIncome').textContent = won(income);
  $('#statExpense').textContent = won(expense);
  const netEl = $('#statNet');
  netEl.textContent = won(net);
  netEl.classList.toggle('neg', net < 0);
  $('#statNetNote').textContent = list.length ? `이번 달 기록 ${list.length}건` : '아직 기록이 없어요';

  /* 예산 */
  const budget = db.budget || 0;
  const spentEl = $('#budgetSpent');
  const totalEl = $('#budgetTotal');
  const bar = $('#budgetBar');
  const wrap = $('#progressWrap');
  const hint = $('#budgetHint');

  spentEl.textContent = won(expense);
  if (budget > 0) {
    totalEl.textContent = `/ ${won(budget)}`;
    const ratio = (expense / budget) * 100;
    bar.style.width = `${Math.min(100, ratio)}%`;
    bar.classList.toggle('warn', ratio >= 80 && ratio <= 100);
    bar.classList.toggle('over', ratio > 100);
    wrap.setAttribute('aria-valuenow', String(Math.min(100, Math.round(ratio))));

    const remaining = budget - expense;
    const pct = Math.round(ratio);
    if (ym === currentMonth()) {
      const remainDays = daysInMonth(ym) - new Date().getDate() + 1;
      if (remaining >= 0) {
        const perDay = Math.floor(remaining / Math.max(1, remainDays));
        hint.innerHTML = `예산의 <strong>${pct}%</strong>를 썼어요. ${remainDays}일 남았으니 하루 <strong>${won(perDay)}</strong>씩 쓰면 딱 맞아요.`;
      } else {
        hint.innerHTML = `예산을 <strong>${won(-remaining)}</strong> 넘었어요. 남은 기간은 꼭 필요한 것만 써 보세요.`;
      }
    } else if (ym < currentMonth()) {
      hint.innerHTML = remaining >= 0
        ? `예산의 <strong>${pct}%</strong>로 마무리했어요. <strong>${won(remaining)}</strong>이 남았어요.`
        : `예산보다 <strong>${won(-remaining)}</strong> 더 쓴 달이에요.`;
    } else {
      hint.innerHTML = `아직 시작하지 않은 달이에요. 예산은 <strong>${won(budget)}</strong>으로 잡혀 있어요.`;
    }
  } else {
    totalEl.textContent = '예산 미설정';
    bar.style.width = '0%';
    bar.classList.remove('warn', 'over');
    wrap.setAttribute('aria-valuenow', '0');
    hint.textContent = '예산을 정해 두면 하루에 얼마씩 써도 되는지 알려드려요.';
  }

  renderToday(list);
  renderTrend(list);
  renderDonut(list, expense);
  renderRecent(list);
  renderCategoryBars(list, expense);
}

function renderToday(list) {
  const titleEl = $('#todayTitle');
  const dateEl = $('#todayDate');
  const amountEl = $('#todayAmount');
  const noteEl = $('#todayNote');
  const today = todayISO();

  if (ui.month === currentMonth()) {
    const todays = list.filter((e) => e.date === today && e.type === 'expense');
    titleEl.textContent = '오늘 지출';
    dateEl.textContent = dayLabel(today);
    amountEl.textContent = won(sumAmount(todays));
    noteEl.textContent = todays.length ? `${todays.length}건 기록` : '아직 기록이 없어요';
    amountEl.className = 'num';
  } else {
    const expenseDays = new Set();
    let total = 0;
    list.forEach((e) => {
      if (e.type !== 'expense') return;
      total += e.amount;
      expenseDays.add(e.date);
    });
    titleEl.textContent = '하루 평균 지출';
    dateEl.textContent = monthLabel(ui.month);
    amountEl.textContent = won(expenseDays.size ? Math.round(total / expenseDays.size) : 0);
    noteEl.textContent = expenseDays.size ? `지출한 날 ${expenseDays.size}일 기준` : '지출 기록이 없어요';
    amountEl.className = 'num';
  }
}

/* ------------------------------ 그래프 ------------------------------ */
function trendGroups(list) {
  if (ui.trendMode === 'month') {
    const months = [];
    for (let i = 5; i >= 0; i -= 1) months.push(addMonths(ui.month, -i));
    return months.map(function (ym) {
      const rows = entriesOfMonth(ym);
      return {
        key: ym,
        label: `${Number(ym.slice(5, 7))}월`,
        title: `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`,
        exp: sumAmount(rows.filter((e) => e.type === 'expense')),
        inc: sumAmount(rows.filter((e) => e.type === 'income')),
      };
    });
  }
  const total = daysInMonth(ui.month);
  const out = [];
  for (let d = 1; d <= total; d += 1) {
    const iso = `${ui.month}-${pad2(d)}`;
    const rows = list.filter((e) => e.date === iso);
    out.push({
      key: iso,
      label: String(d),
      title: dayLabel(iso),
      exp: sumAmount(rows.filter((e) => e.type === 'expense')),
      inc: sumAmount(rows.filter((e) => e.type === 'income')),
    });
  }
  return out;
}

function renderTrend(list) {
  const wrap = $('#trendChart');
  const readout = $('#trendReadout');
  if (!wrap || !readout) return;

  $$('#trendTabs [data-trend]').forEach(function (btn) {
    btn.classList.toggle('active', btn.dataset.trend === ui.trendMode);
  });

  const groups = trendGroups(list);
  const sel = ui.trendSel && groups.some((g) => g.key === ui.trendSel) ? ui.trendSel : null;
  ui.trendSel = sel;

  const modeText = ui.trendMode === 'month' ? '최근 6개월 월별' : `${Number(ui.month.slice(5, 7))}월 일별`;
  const maxExp = groups.reduce((m, g) => Math.max(m, g.exp), 0);
  const maxInc = groups.reduce((m, g) => Math.max(m, g.inc), 0);
  const totalExp = groups.reduce((a, g) => a + g.exp, 0);
  const totalInc = groups.reduce((a, g) => a + g.inc, 0);

  if (!maxExp && !maxInc) {
    wrap.innerHTML = '<p class="chart-empty">이 기간에는 아직 기록이 없어요.<br>기록을 넣으면 이 자리에 그래프가 그려져요.</p>';
    readout.textContent = '';
    return;
  }

  const W = 360;
  const PL = 24;
  const PR = 8;
  const PT = 18;
  const PB = 22;
  const plotW = W - PL - PR;
  const groupW = plotW / groups.length;
  const barW = Math.min(11, Math.max(2, groupW * 0.44));

  /* 지출·수입은 규모 차이가 커서(월급 vs 하루 지출) 눈금을 따로 둔다 */
  const panels = [];
  if (maxExp) panels.push({ key: 'exp', title: '지출', cls: 'bar-exp', max: maxExp, h: maxInc ? 80 : 116 });
  if (maxInc) panels.push({ key: 'inc', title: '수입', cls: 'bar-inc', max: maxInc, h: maxExp ? 58 : 116 });

  let cursor = PT;
  panels.forEach(function (panel) {
    panel.top = cursor;
    panel.base = cursor + panel.h;
    cursor = panel.base + 26;
  });
  const lastBase = panels[panels.length - 1].base;
  const xLabelY = lastBase + 15;
  const H = xLabelY + 8;

  const parts = [];
  parts.push(`<svg class="trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escAttr(`${modeText} 지출·수입 막대 그래프. 지출 합계 ${won(totalExp)}, 수입 합계 ${won(totalInc)}`)}">`);

  if (sel) {
    const idx = groups.findIndex((g) => g.key === sel);
    parts.push(`<rect class="trend-hl" x="${(PL + groupW * idx).toFixed(1)}" y="${PT - 4}" width="${groupW.toFixed(1)}" height="${(lastBase - PT + 6).toFixed(1)}" rx="5" />`);
  }

  panels.forEach(function (panel) {
    const yMax = niceMax(panel.max);
    const yOf = (v) => panel.base - (v / yMax) * panel.h;

    parts.push(`<text class="panel-label ${panel.key}" x="0" y="${(panel.top - 7).toFixed(1)}">${panel.title}</text>`);
    parts.push(`<text class="panel-max" x="${W - PR}" y="${(panel.top - 7).toFixed(1)}" text-anchor="end">최대 ${won(panel.max)}</text>`);
    parts.push(`<line class="grid-line" x1="${PL}" x2="${W - PR}" y1="${yOf(yMax / 2).toFixed(1)}" y2="${yOf(yMax / 2).toFixed(1)}" stroke-dasharray="3 4" />`);
    parts.push(`<line class="base-line" x1="${PL}" x2="${W - PR}" y1="${panel.base.toFixed(1)}" y2="${panel.base.toFixed(1)}" />`);
    parts.push(`<text class="axis-text" x="${PL - 6}" y="${(panel.base + 3).toFixed(1)}" text-anchor="end">0</text>`);

    groups.forEach(function (g, i) {
      const value = g[panel.key];
      if (!value) return;
      const h = Math.max(1.8, (value / yMax) * panel.h);
      const xc = PL + groupW * (i + 0.5);
      parts.push(`<rect class="${panel.cls}" x="${(xc - barW / 2).toFixed(1)}" y="${(panel.base - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(1.8, barW / 2).toFixed(1)}" />`);
    });
  });

  let lastLabel = -99;
  groups.forEach(function (g, i) {
    const isLast = i === groups.length - 1;
    if (ui.trendMode !== 'month' && !(i === 0 || (i + 1) % 5 === 0 || isLast)) return;
    if (ui.trendMode !== 'month' && i !== 0 && i - lastLabel < 2) return;
    const xc = PL + groupW * (i + 0.5);
    parts.push(`<text class="axis-text" x="${xc.toFixed(1)}" y="${xLabelY}" text-anchor="middle">${esc(g.label)}</text>`);
    lastLabel = i;
  });

  groups.forEach(function (g, i) {
    const x = PL + groupW * i;
    parts.push(`<rect class="trend-hit" data-key="${escAttr(g.key)}" x="${x.toFixed(1)}" y="${PT - 4}" width="${groupW.toFixed(1)}" height="${(lastBase - PT + 6).toFixed(1)}" tabindex="0" role="button" aria-label="${escAttr(`${g.title} 지출 ${won(g.exp)} 수입 ${won(g.inc)}`)}"><title>${esc(g.title)} · 지출 ${won(g.exp)} · 수입 ${won(g.inc)}</title></rect>`);
  });

  parts.push('</svg>');
  wrap.innerHTML = parts.join('');

  if (sel) {
    const g = groups.find((item) => item.key === sel);
    const bits = [];
    if (g.exp) bits.push(`지출 <strong>${won(g.exp)}</strong>`);
    if (g.inc) bits.push(`수입 <strong>${won(g.inc)}</strong>`);
    readout.innerHTML = `<strong>${esc(g.title)}</strong> · ${bits.length ? bits.join(' · ') : '기록 없음'}`;
  } else {
    readout.textContent = ui.trendMode === 'month'
      ? '막대를 누르면 그 달의 금액을 볼 수 있어요.'
      : '막대를 누르면 그날 금액을 볼 수 있어요.';
  }
}

function renderDonut(list, expense) {
  const wrap = $('#donutChart');
  const totalEl = $('#donutTotal');
  if (!wrap || !totalEl) return;

  const totals = new Map();
  list.forEach(function (e) {
    if (e.type !== 'expense') return;
    totals.set(e.categoryId, (totals.get(e.categoryId) || 0) + e.amount);
  });
  const rows = Array.from(totals.entries())
    .map(([id, amount]) => ({ id, amount, name: categoryName(id) }))
    .sort((a, b) => b.amount - a.amount);

  if (!rows.length || !expense) {
    totalEl.textContent = '';
    wrap.innerHTML = '<p class="chart-empty">이 달에는 지출 기록이 없어요.<br>지출을 적으면 분류별 비중이 한눈에 보여요.</p>';
    return;
  }

  totalEl.textContent = `총 ${won(expense)}`;

  const top = rows.slice(0, 5);
  const rest = rows.slice(5);
  const slices = top.map((row, i) => ({ name: row.name, amount: row.amount, color: DONUT_COLORS[i] }));
  if (rest.length) {
    slices.push({
      name: `외 ${rest.length}개`,
      amount: rest.reduce((acc, row) => acc + row.amount, 0),
      color: DONUT_REST_COLOR,
    });
  }

  const C = 2 * Math.PI * 46;
  const gapLen = slices.length > 1 ? Math.min(4, C * 0.009) : 0;
  let acc = 0;
  const arcs = slices.map(function (slice) {
    const len = (slice.amount / expense) * C;
    const draw = Math.max(0.6, len - gapLen);
    const dash = `${draw.toFixed(2)} ${(C - draw).toFixed(2)}`;
    const offset = (-acc).toFixed(2);
    acc += len;
    const pct = Math.round((slice.amount / expense) * 100);
    return `<circle cx="60" cy="60" r="46" fill="none" stroke="${slice.color}" stroke-width="15" stroke-dasharray="${dash}" stroke-dashoffset="${offset}"><title>${esc(slice.name)} ${won(slice.amount)} (${pct}%)</title></circle>`;
  }).join('');

  const legend = slices.map(function (slice) {
    const pct = Math.round((slice.amount / expense) * 100);
    return `<li><i class="dl-dot" style="background:${slice.color}"></i><span class="dl-name">${esc(slice.name)}</span><span class="dl-amt num">${won(slice.amount)}</span><span class="dl-pct num">${pct}%</span></li>`;
  }).join('');

  wrap.innerHTML = `<svg class="donut-svg" viewBox="0 0 120 120" role="img" aria-label="${escAttr(`${monthLabel(ui.month)} 분류별 지출 비중 그래프, 총 ${won(expense)}`)}">
      <g transform="rotate(-90 60 60)">${arcs}</g>
      <text class="donut-total" x="60" y="57" text-anchor="middle">${esc(compactNumber(expense))}</text>
      <text class="donut-cap" x="60" y="74" text-anchor="middle">지출</text>
    </svg>
    <ul class="donut-legend">${legend}</ul>`;
}

function renderRecent(list) {
  const el = $('#recentList');
  const recent = sortedEntries(list).slice(0, 5);
  if (!recent.length) {
    el.innerHTML = '<li><span class="muted small">이 달에는 아직 내역이 없어요.</span></li>';
    return;
  }
  el.innerHTML = recent.map(function (e) {
    const cat = categoryName(e.categoryId);
    const sub = [shortDate(e.date), e.method].concat(e.memo ? [esc(e.memo)] : []).join(' · ');
    return `<li>
      <span class="dot ${e.type === 'income' ? 'dot-income' : ''}"></span>
      <div class="mini-main">
        <div class="mini-name">${esc(cat)}</div>
        <div class="mini-sub">${sub}</div>
      </div>
      <div class="mini-amt num ${e.type === 'income' ? 'income' : 'expense'}">${e.type === 'income' ? '+' : '−'}${won(e.amount)}</div>
    </li>`;
  }).join('');
}

function renderCategoryBars(list, expense) {
  const wrap = $('#catBars');
  const totalEl = $('#catTotal');
  const totals = new Map();
  list.forEach(function (e) {
    if (e.type !== 'expense') return;
    const key = e.categoryId;
    totals.set(key, (totals.get(key) || 0) + e.amount);
  });
  if (!totals.size || !expense) {
    totalEl.textContent = '';
    wrap.innerHTML = '<p class="empty-line">이 달 지출 기록이 없어요.</p>';
    return;
  }
  totalEl.textContent = `총 ${won(expense)}`;
  const rows = Array.from(totals.entries())
    .map(([id, amount]) => ({ id, amount, name: categoryName(id) }))
    .sort((a, b) => b.amount - a.amount);

  wrap.innerHTML = rows.map(function (row) {
    const pct = Math.round((row.amount / expense) * 100);
    const width = Math.max(2, (row.amount / rows[0].amount) * 100);
    return `<div class="bar-row">
      <div class="bar-top">
        <span class="bar-name">${esc(row.name)}</span>
        <span class="bar-val num"><strong>${won(row.amount)}</strong> · ${pct}%</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div>
    </div>`;
  }).join('');
}

/* ------------------------------ 입력 ------------------------------ */
function setAmount(value) {
  amountRaw = Math.max(0, Math.min(999999999999, Math.floor(Number(value) || 0)));
  const input = $('#amountInput');
  input.value = amountRaw ? formatNumber(amountRaw) : '';
}

function renderAmount() {
  const input = $('#amountInput');
  input.value = amountRaw ? formatNumber(amountRaw) : '';
}

function renderInputType() {
  $$('.type-btn[data-type]').forEach(function (btn) {
    btn.classList.toggle('active', btn.dataset.type === ui.inputType);
  });
  renderChips();
}

function renderChips() {
  const type = ui.inputType;
  const cats = db.categories[type];
  let selected = ui.inputCategory[type];
  if (!cats.some((c) => c.id === selected)) {
    selected = cats.length ? cats[0].id : null;
    ui.inputCategory[type] = selected;
  }
  const container = $('#categoryChips');
  const addOpen = !$('#inlineAdd').hidden;
  container.innerHTML = cats.map(function (cat) {
    return `<button class="chip ${cat.id === selected ? 'active' : ''}" type="button" data-cat="${escAttr(cat.id)}">${esc(cat.name)}</button>`;
  }).join('') + `<button class="chip add" type="button" id="addCatBtn" aria-expanded="${addOpen ? 'true' : 'false'}">+ 항목 추가</button>`;
}

function renderMethods() {
  $$('#methodChips .chip').forEach(function (chip) {
    chip.classList.toggle('active', chip.dataset.method === ui.inputMethod);
  });
}

function openInlineAdd() {
  const box = $('#inlineAdd');
  box.hidden = false;
  const input = $('#newCatInput');
  input.value = '';
  input.focus();
  renderChips();
}
function closeInlineAdd() {
  $('#inlineAdd').hidden = true;
  renderChips();
}

function addCategoryFromInput() {
  const input = $('#newCatInput');
  const name = input.value.trim().slice(0, 12);
  if (!name) {
    input.focus();
    return;
  }
  const type = ui.inputType;
  const exists = db.categories[type].find((c) => c.name === name);
  if (exists) {
    ui.inputCategory[type] = exists.id;
    closeInlineAdd();
    toast('이미 있는 분류예요');
    return;
  }
  const cat = { id: uid('cat'), name };
  db.categories[type].push(cat);
  ui.inputCategory[type] = cat.id;
  lastFocusCat[type] = cat.id;
  saveDb();
  closeInlineAdd();
  renderManage();
  renderFilterOptions();
  toast(`'${name}' 분류를 추가했어요`);
}

function resetEntryForm() {
  setAmount(0);
  $('#memoInput').value = '';
}

function saveEntry() {
  const amount = amountRaw;
  if (!amount) {
    toast('금액을 입력해 주세요');
    $('#amountInput').focus();
    return;
  }
  const type = ui.inputType;
  const catId = ui.inputCategory[type];
  if (!catId) {
    toast('분류를 선택해 주세요');
    return;
  }
  const date = $('#entryDate').value || todayISO();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    toast('날짜를 확인해 주세요');
    return;
  }
  const entry = {
    id: uid('en'),
    type,
    amount,
    date,
    method: ui.inputMethod,
    categoryId: catId,
    memo: $('#memoInput').value.trim().slice(0, 40),
    createdAt: Date.now(),
    sample: false,
  };
  db.entries.push(entry);
  ui.month = date.slice(0, 7);
  saveDb();
  resetEntryForm();
  renderAll();
  toast(`${type === 'income' ? '수입' : '지출'} ${won(amount)} 저장했어요`);
}

/* ------------------------------ 내역 ------------------------------ */
function renderFilterOptions() {
  const select = $('#listCategory');
  const current = ui.listCategory;
  const options = ['<option value="all">모든 분류</option>'];
  options.push('<optgroup label="지출">');
  db.categories.expense.forEach(function (cat) {
    options.push(`<option value="${escAttr(cat.id)}">${esc(cat.name)}</option>`);
  });
  options.push('</optgroup><optgroup label="수입">');
  db.categories.income.forEach(function (cat) {
    options.push(`<option value="${escAttr(cat.id)}">${esc(cat.name)}</option>`);
  });
  options.push('</optgroup>');
  select.innerHTML = options.join('');
  const stillThere = current === 'all' || !!categoryOf(current);
  if (!stillThere) ui.listCategory = 'all';
  select.value = ui.listCategory;
}

function renderList() {
  const select = $('#listCategory');
  if (select.value !== ui.listCategory) select.value = ui.listCategory;

  const query = ui.listQuery.trim().toLowerCase();
  const rows = sortedEntries(entriesOfMonth(ui.month)).filter(function (e) {
    if (ui.listFilter !== 'all' && e.type !== ui.listFilter) return false;
    if (ui.listCategory !== 'all' && e.categoryId !== ui.listCategory) return false;
    if (!query) return true;
    const haystack = [categoryName(e.categoryId), e.memo, e.method].join(' ').toLowerCase();
    return haystack.indexOf(query) >= 0;
  });

  const income = sumAmount(rows.filter((e) => e.type === 'income'));
  const expense = sumAmount(rows.filter((e) => e.type === 'expense'));
  const summaryEl = $('#listSummary');
  if (!rows.length) {
    summaryEl.textContent = query || ui.listFilter !== 'all' || ui.listCategory !== 'all'
      ? '조건에 맞는 내역이 없어요.'
      : '';
  } else {
    const parts = [`<strong>${rows.length}건</strong>`];
    if (expense) parts.push(`지출 <strong>${won(expense)}</strong>`);
    if (income) parts.push(`수입 <strong>${won(income)}</strong>`);
    summaryEl.innerHTML = parts.join(' · ');
  }

  const groupsEl = $('#entryGroups');
  const emptyEl = $('#listEmpty');

  if (!rows.length) {
    groupsEl.innerHTML = '';
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  const groups = new Map();
  rows.forEach(function (e) {
    if (!groups.has(e.date)) groups.set(e.date, []);
    groups.get(e.date).push(e);
  });

  const html = [];
  groups.forEach(function (list, date) {
    const dayExpense = sumAmount(list.filter((e) => e.type === 'expense'));
    const dayIncome = sumAmount(list.filter((e) => e.type === 'income'));
    const dayParts = [];
    if (dayExpense) dayParts.push(`지출 ${won(dayExpense)}`);
    if (dayIncome) dayParts.push(`수입 ${won(dayIncome)}`);
    html.push(`<div class="day-group">
      <div class="day-head">
        <span class="day-date">${dayLabel(date)}</span>
        <span class="day-sum">${dayParts.join(' · ')}</span>
      </div>
      <div class="day-card">`);
    list.forEach(function (e) {
      const cat = categoryName(e.categoryId);
      const initial = cat.slice(0, 1);
      const sub = [e.method].concat(e.memo ? [esc(e.memo)] : []).join(' · ');
      html.push(`<button class="entry-row" type="button" data-id="${escAttr(e.id)}" aria-label="${escAttr(cat)} ${won(e.amount)} 수정">
        <span class="entry-badge ${categoryColorClass(e.type)}">${esc(initial)}</span>
        <span class="entry-main">
          <span class="entry-name">${esc(cat)}</span>
          <span class="entry-sub">${sub}</span>
        </span>
        <span class="entry-amt ${e.type === 'income' ? 'income' : 'expense'}">${e.type === 'income' ? '+' : '−'}${won(e.amount)}</span>
        <span class="entry-caret" aria-hidden="true">›</span>
      </button>`);
    });
    html.push('</div></div>');
  });
  groupsEl.innerHTML = html.join('');
}

/* ------------------------------ 내역 수정 시트 ------------------------------ */
function openEditSheet(entryId) {
  const entry = db.entries.find((e) => e.id === entryId);
  if (!entry) return;
  let editType = entry.type;

  function categoryOptions(type, selectedId) {
    return db.categories[type].map(function (cat) {
      return `<option value="${escAttr(cat.id)}" ${cat.id === selectedId ? 'selected' : ''}>${esc(cat.name)}</option>`;
    }).join('');
  }

  openSheet(
    `<div class="sheet-head">
       <h3 class="sheet-title">내역 수정</h3>
       <button class="sheet-close" type="button" data-act="close" aria-label="닫기">×</button>
     </div>
     <div class="type-toggle" id="editTypeToggle">
       <button class="type-btn ${editType === 'expense' ? 'active' : ''}" type="button" data-etype="expense">지출</button>
       <button class="type-btn ${editType === 'income' ? 'active' : ''}" type="button" data-etype="income">수입</button>
     </div>
     <div class="field" style="margin-top:13px">
       <label class="field-label" for="editAmount">금액</label>
       <input class="input num" id="editAmount" type="text" inputmode="numeric" value="${formatNumber(entry.amount)}">
     </div>
     <div class="row2">
       <div class="field">
         <label class="field-label" for="editDate">날짜</label>
         <input class="input" id="editDate" type="date" value="${escAttr(entry.date)}">
       </div>
       <div class="field">
         <label class="field-label" for="editMethod">결제수단</label>
         <select class="input" id="editMethod">
           ${METHODS.map((m) => `<option value="${m}" ${m === entry.method ? 'selected' : ''}>${m}</option>`).join('')}
         </select>
       </div>
     </div>
     <div class="field">
       <label class="field-label" for="editCategory">분류</label>
       <select class="input" id="editCategory">${categoryOptions(editType, entry.categoryId)}</select>
     </div>
     <div class="field">
       <label class="field-label" for="editMemo">메모</label>
       <input class="input" id="editMemo" type="text" maxlength="40" value="${escAttr(entry.memo)}">
     </div>
     <div class="sheet-actions">
       <button class="btn danger" type="button" data-act="delete">삭제</button>
       <button class="btn ghost" type="button" data-act="close">취소</button>
       <button class="btn primary" type="button" data-act="save">저장</button>
     </div>`
  );

  const sheet = $('#sheet');
  const amountInput = $('#editAmount');
  amountInput.addEventListener('input', function () {
    const value = digits(amountInput.value);
    amountInput.value = value ? formatNumber(value) : '';
  });

  sheet.onclick = async function (event) {
    const typeBtn = event.target.closest('[data-etype]');
    if (typeBtn) {
      editType = typeBtn.dataset.etype;
      $$('.type-btn[data-etype]', sheet).forEach((b) => b.classList.toggle('active', b === typeBtn));
      const select = $('#editCategory');
      const keep = db.categories[editType].some((c) => c.id === select.value);
      select.innerHTML = categoryOptions(editType, keep ? select.value : (db.categories[editType][0] || {}).id);
      return;
    }

    const action = event.target.closest('[data-act]');
    if (!action) return;
    const act = action.dataset.act;

    if (act === 'close') {
      closeSheet();
      return;
    }

    if (act === 'save') {
      const amount = Math.floor(Number(digits($('#editAmount').value)) || 0);
      const date = $('#editDate').value;
      const catId = $('#editCategory').value;
      if (!amount) {
        toast('금액을 입력해 주세요');
        $('#editAmount').focus();
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        toast('날짜를 확인해 주세요');
        return;
      }
      if (!db.categories[editType].some((c) => c.id === catId)) {
        toast('분류를 선택해 주세요');
        return;
      }
      entry.type = editType;
      entry.amount = amount;
      entry.date = date;
      entry.method = $('#editMethod').value;
      entry.categoryId = catId;
      entry.memo = $('#editMemo').value.trim().slice(0, 40);
      entry.createdAt = entry.createdAt || Date.now();
      entry.sample = false;
      ui.month = date.slice(0, 7);
      saveDb();
      closeSheet();
      renderAll();
      toast('내역을 수정했어요');
      return;
    }

    if (act === 'delete') {
      closeSheet();
      const ok = await confirmDialog({
        title: '내역 삭제',
        message: `${esc(categoryName(entry.categoryId))} ${won(entry.amount)} 기록을 지울까요?<br>지운 기록은 되돌릴 수 없어요.`,
        okLabel: '삭제',
      });
      if (!ok) return;
      db.entries = db.entries.filter((e) => e.id !== entry.id);
      saveDb();
      renderAll();
      toast('내역을 삭제했어요');
    }
  };
}

/* ------------------------------ 관리 ------------------------------ */
function renderManage() {
  const budgetInput = $('#budgetInput');
  if (document.activeElement !== budgetInput) {
    budgetInput.value = db.budget ? formatNumber(db.budget) : '';
  }

  $$('#catTypeTabs [data-cattype]').forEach(function (btn) {
    btn.classList.toggle('active', btn.dataset.cattype === ui.catType);
  });

  const listEl = $('#catList');
  const cats = db.categories[ui.catType];
  if (!cats.length) {
    listEl.innerHTML = '<li class="cat-empty">분류가 없어요. 아래에서 추가해 주세요.</li>';
  } else {
    listEl.innerHTML = cats.map(function (cat) {
      const count = db.entries.filter((e) => e.categoryId === cat.id).length;
      if (ui.editingCatId === cat.id) {
        return `<li class="cat-item" data-catrow="${escAttr(cat.id)}">
          <div class="cat-edit">
            <input class="input" id="catEditInput" maxlength="12" value="${escAttr(cat.name)}" aria-label="분류 이름">
            <button class="btn small" type="button" data-catsave="1">저장</button>
            <button class="btn small ghost" type="button" data-catcancel="1">취소</button>
          </div>
        </li>`;
      }
      return `<li class="cat-item">
        <span class="cat-name">${esc(cat.name)}</span>
        <span class="cat-count">${count}건</span>
        <button class="icon-text" type="button" data-catedit="${escAttr(cat.id)}">수정</button>
        <button class="icon-text del" type="button" data-catdel="${escAttr(cat.id)}">삭제</button>
      </li>`;
    }).join('');
    if (ui.editingCatId) {
      const input = $('#catEditInput');
      if (input) {
        input.focus();
        input.select();
      }
    }
  }

  const total = db.entries.length;
  $('#dataSummary').textContent = `내역 ${total}건 · 지출 분류 ${db.categories.expense.length}개 · 수입 분류 ${db.categories.income.length}개`;
}

function saveCategoryEdit() {
  const id = ui.editingCatId;
  if (!id) return;
  const input = $('#catEditInput');
  const name = input ? input.value.trim().slice(0, 12) : '';
  if (!name) {
    toast('이름을 입력해 주세요');
    return;
  }
  const dup = db.categories[ui.catType].some((c) => c.id !== id && c.name === name);
  if (dup) {
    toast('이미 같은 이름의 분류가 있어요');
    return;
  }
  const cat = db.categories[ui.catType].find((c) => c.id === id);
  if (!cat) return;
  cat.name = name;
  ui.editingCatId = null;
  saveDb();
  renderAll();
  toast('분류 이름을 바꿨어요');
}

async function deleteCategory(type, id) {
  const cats = db.categories[type];
  if (cats.length <= 1) {
    toast('분류는 하나 이상 있어야 해요');
    return;
  }
  const cat = cats.find((c) => c.id === id);
  if (!cat) return;
  const count = db.entries.filter((e) => e.categoryId === id).length;
  const fallbackName = type === 'expense' ? '기타' : '기타수입';
  let message = `'${esc(cat.name)}' 분류를 지울까요?`;
  if (count) message += `<br>이 분류로 기록된 ${count}건은 '${esc(fallbackName)}' 분류로 옮겨져요.`;
  const ok = await confirmDialog({ title: '분류 삭제', message, okLabel: '삭제' });
  if (!ok) return;

  let fallback = cats.find((c) => c.name === fallbackName);
  if (!fallback) {
    fallback = { id: uid('cat'), name: fallbackName };
    cats.push(fallback);
  }
  db.entries.forEach(function (e) {
    if (e.categoryId === id) e.categoryId = fallback.id;
  });
  db.categories[type] = cats.filter((c) => c.id !== id);
  if (ui.inputCategory[type] === id) ui.inputCategory[type] = fallback.id;
  if (ui.listCategory === id) ui.listCategory = 'all';
  saveDb();
  renderAll();
  toast('분류를 지웠어요');
}

function addCategoryFromManage() {
  const input = $('#manageCatInput');
  const name = input.value.trim().slice(0, 12);
  if (!name) {
    input.focus();
    return;
  }
  if (db.categories[ui.catType].some((c) => c.name === name)) {
    toast('이미 있는 분류예요');
    return;
  }
  db.categories[ui.catType].push({ id: uid('cat'), name });
  input.value = '';
  saveDb();
  renderAll();
  toast(`'${name}' 분류를 추가했어요`);
}

function saveBudget() {
  const input = $('#budgetInput');
  const value = Math.floor(Number(digits(input.value)) || 0);
  if (value > 1000000000) {
    toast('예산은 10억 원까지만 넣을 수 있어요');
    return;
  }
  db.budget = value;
  db.budgetSample = false;
  input.value = value ? formatNumber(value) : '';
  input.blur();
  saveDb();
  renderAll();
  toast(value ? `월 예산 ${won(value)}을 저장했어요` : '예산을 비웠어요');
}

/* ------------------------------ 백업/복원 ------------------------------ */
function downloadFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function exportJson() {
  const data = {
    app: 'yongdon-note',
    version: 1,
    exportedAt: new Date().toISOString(),
    budget: db.budget,
    categories: db.categories,
    entries: db.entries,
  };
  downloadFile(`용돈기입장_백업_${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast('JSON 백업 파일을 만들었어요');
}

function csvCell(value) {
  const text = String(value == null ? '' : value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCsv() {
  const rows = [['날짜', '구분', '분류', '결제수단', '금액', '메모']];
  sortedEntries(db.entries)
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0)))
    .forEach(function (e) {
      rows.push([
        e.date,
        e.type === 'income' ? '수입' : '지출',
        categoryName(e.categoryId),
        e.method,
        e.amount,
        e.memo,
      ]);
    });
  const csv = '\ufeff' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  downloadFile(`용돈기입장_내역_${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
  toast('엑셀에서 열 수 있는 CSV를 만들었어요');
}

function importJsonFile(file) {
  const reader = new FileReader();
  reader.onload = function () {
    let parsed = null;
    try {
      parsed = JSON.parse(String(reader.result || ''));
    } catch (err) {
      toast('JSON 파일을 읽지 못했어요');
      return;
    }
    if (!parsed || typeof parsed !== 'object') {
      toast('용돈기입장 백업 파일이 아니에요');
      return;
    }
    const incoming = normalizeDb(parsed);
    if (!Array.isArray(parsed.entries) && !(parsed.categories && parsed.categories.expense)) {
      toast('용돈기입장 백업 파일이 아니에요');
      return;
    }
    confirmDialog({
      title: 'JSON 복원',
      message: `지금 데이터를 백업 파일(${incoming.entries.length}건)로 바꿀까요?<br>현재 기록 ${db.entries.length}건은 사라져요.`,
      okLabel: '복원',
    }).then(function (ok) {
      if (!ok) return;
      db = incoming;
      ui.listCategory = 'all';
      ui.listFilter = 'all';
      ui.listQuery = '';
      $('#listSearch').value = '';
      if (!db.categories.expense.some((c) => c.id === ui.inputCategory.expense)) {
        ui.inputCategory.expense = (db.categories.expense[0] || {}).id || null;
      }
      if (!db.categories.income.some((c) => c.id === ui.inputCategory.income)) {
        ui.inputCategory.income = (db.categories.income[0] || {}).id || null;
      }
      saveDb();
      renderAll();
      toast(`백업을 복원했어요 (${db.entries.length}건)`);
    });
  };
  reader.onerror = function () {
    toast('파일을 읽지 못했어요');
  };
  reader.readAsText(file);
}

function addSampleData() {
  const existing = db.entries.filter((e) => e.sample).length;
  if (existing) {
    toast('이미 예시 데이터가 있어요');
    return;
  }
  seedSample(db);
  saveDb();
  renderAll();
  toast('예시 데이터를 넣었어요');
}

function clearSampleData() {
  const count = db.entries.filter((e) => e.sample).length;
  if (!count) {
    toast('지울 예시 데이터가 없어요');
    return;
  }
  db.entries = db.entries.filter((e) => !e.sample);
  if (db.budgetSample) {
    db.budget = 0;
    db.budgetSample = false;
  }
  saveDb();
  renderAll();
  toast(`예시 데이터 ${count}건을 지웠어요`);
}

/* ------------------------------ 탭 ------------------------------ */
const TABS = ['summary', 'input', 'list', 'manage'];

function setTab(tab, options) {
  const opts = options || {};
  if (TABS.indexOf(tab) < 0) tab = 'summary';
  ui.tab = tab;

  $$('.view').forEach(function (view) {
    view.hidden = view.id !== `view-${tab}`;
  });
  $$('.tab').forEach(function (btn) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });

  if (tab === 'summary') renderSummary();
  if (tab === 'input') {
    renderChips();
    renderMethods();
  }
  if (tab === 'list') renderList();
  if (tab === 'manage') renderManage();

  if (!opts.skipUrl) {
    try {
      const url = new URL(window.location.href);
      if (tab === 'summary') url.searchParams.delete('tab');
      else url.searchParams.set('tab', tab);
      history.replaceState(null, '', url.toString());
    } catch (err) {
      /* file:// 등에서 실패해도 무시 */
    }
  }

  if (!opts.keepScroll) window.scrollTo(0, 0);
}

/* ------------------------------ 렌더 전체 ------------------------------ */
function renderAll() {
  renderTopSub();
  renderMonthLabels();
  renderChips();
  renderSummary();
  renderFilterOptions();
  renderList();
  renderManage();
}

/* ------------------------------ 이벤트 ------------------------------ */
function bindEvents() {
  /* 탭 */
  $$('.tab').forEach(function (btn) {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });
  $$('[data-goto]').forEach(function (btn) {
    btn.addEventListener('click', () => setTab(btn.dataset.goto));
  });

  /* 월 이동 */
  $$('.js-prev').forEach(function (btn) {
    btn.addEventListener('click', function () {
      ui.month = addMonths(ui.month, -1);
      ui.trendSel = null;
      renderMonthLabels();
      renderSummary();
      renderList();
    });
  });
  $$('.js-next').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (ui.month >= currentMonth()) return;
      ui.month = addMonths(ui.month, 1);
      ui.trendSel = null;
      renderMonthLabels();
      renderSummary();
      renderList();
    });
  });

  /* 그래프: 일별/월별 전환, 막대 선택 */
  $('#trendTabs').addEventListener('click', function (event) {
    const btn = event.target.closest('[data-trend]');
    if (!btn || btn.dataset.trend === ui.trendMode) return;
    ui.trendMode = btn.dataset.trend;
    ui.trendSel = null;
    renderTrend(entriesOfMonth(ui.month));
  });
  function pickTrendBar(target) {
    const hit = target.closest('[data-key]');
    if (!hit) return;
    const key = hit.dataset.key;
    ui.trendSel = key === ui.trendSel ? null : key;
    renderTrend(entriesOfMonth(ui.month));
    if (ui.trendSel) {
      const again = $('#trendChart [data-key="' + ui.trendSel.replace(/"/g, '') + '"]');
      if (again && typeof again.focus === 'function') {
        try { again.focus({ preventScroll: true }); } catch (err) { /* 무시 */ }
      }
    }
  }
  $('#trendChart').addEventListener('click', function (event) {
    pickTrendBar(event.target);
  });
  $('#trendChart').addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!event.target.closest('[data-key]')) return;
    event.preventDefault();
    pickTrendBar(event.target);
  });

  /* 입력: 지출/수입 */
  $$('.type-btn[data-type]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      ui.inputType = btn.dataset.type;
      closeInlineAdd();
      renderInputType();
      if (ui.inputType === 'income' && ui.inputMethod === '카드') {
        ui.inputMethod = '계좌이체';
        renderMethods();
      }
    });
  });

  /* 금액 */
  const amountInput = $('#amountInput');
  amountInput.addEventListener('input', function () {
    const value = digits(amountInput.value);
    amountRaw = Math.min(999999999999, Number(value) || 0);
    amountInput.value = value ? formatNumber(amountRaw) : '';
  });
  $$('.quick[data-add]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setAmount(amountRaw + Number(btn.dataset.add));
    });
  });
  $$('.quick[data-clear]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setAmount(0);
      amountInput.focus();
    });
  });

  /* 결제수단 */
  $$('#methodChips .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      ui.inputMethod = chip.dataset.method;
      renderMethods();
    });
  });

  /* 분류 칩 (동적) */
  $('#categoryChips').addEventListener('click', function (event) {
    const catBtn = event.target.closest('[data-cat]');
    if (catBtn) {
      ui.inputCategory[ui.inputType] = catBtn.dataset.cat;
      renderChips();
      return;
    }
    if (event.target.closest('#addCatBtn')) {
      if ($('#inlineAdd').hidden) openInlineAdd();
      else closeInlineAdd();
    }
  });

  $('#newCatOk').addEventListener('click', addCategoryFromInput);
  $('#newCatCancel').addEventListener('click', function () {
    closeInlineAdd();
  });
  $('#newCatInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      addCategoryFromInput();
    } else if (event.key === 'Escape') {
      closeInlineAdd();
    }
  });

  /* 저장 */
  $('#saveBtn').addEventListener('click', saveEntry);
  $('#memoInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveEntry();
    }
  });

  /* 내역 필터 */
  $('#listTypeFilter').addEventListener('click', function (event) {
    const btn = event.target.closest('[data-filter]');
    if (!btn) return;
    ui.listFilter = btn.dataset.filter;
    $$('#listTypeFilter .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderList();
  });
  $('#listCategory').addEventListener('change', function (event) {
    ui.listCategory = event.target.value;
    renderList();
  });
  $('#listSearch').addEventListener('input', function (event) {
    ui.listQuery = event.target.value;
    renderList();
  });

  /* 내역 행 → 수정 */
  $('#entryGroups').addEventListener('click', function (event) {
    const row = event.target.closest('.entry-row');
    if (row) openEditSheet(row.dataset.id);
  });

  /* 관리: 예산 */
  $('#budgetSave').addEventListener('click', saveBudget);
  $('#budgetInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveBudget();
    }
  });
  $('#budgetInput').addEventListener('input', function (event) {
    const value = digits(event.target.value);
    event.target.value = value ? formatNumber(value) : '';
  });

  /* 관리: 분류 탭 */
  $('#catTypeTabs').addEventListener('click', function (event) {
    const btn = event.target.closest('[data-cattype]');
    if (!btn) return;
    ui.catType = btn.dataset.cattype;
    ui.editingCatId = null;
    renderManage();
  });

  /* 관리: 분류 목록 */
  $('#catList').addEventListener('click', function (event) {
    const editBtn = event.target.closest('[data-catedit]');
    if (editBtn) {
      ui.editingCatId = editBtn.dataset.catedit;
      renderManage();
      return;
    }
    const delBtn = event.target.closest('[data-catdel]');
    if (delBtn) {
      deleteCategory(ui.catType, delBtn.dataset.catdel);
      return;
    }
    if (event.target.closest('[data-catsave]')) {
      saveCategoryEdit();
      return;
    }
    if (event.target.closest('[data-catcancel]')) {
      ui.editingCatId = null;
      renderManage();
    }
  });
  $('#catList').addEventListener('keydown', function (event) {
    if (!event.target.closest('#catEditInput')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      saveCategoryEdit();
    } else if (event.key === 'Escape') {
      ui.editingCatId = null;
      renderManage();
    }
  });

  $('#manageCatAdd').addEventListener('click', addCategoryFromManage);
  $('#manageCatInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      addCategoryFromManage();
    }
  });

  /* 백업/복원/예시 */
  $('#exportJson').addEventListener('click', exportJson);
  $('#exportCsv').addEventListener('click', exportCsv);
  $('#importBtn').addEventListener('click', function () {
    $('#importFile').click();
  });
  $('#importFile').addEventListener('change', function (event) {
    const file = event.target.files && event.target.files[0];
    if (file) importJsonFile(file);
    event.target.value = '';
  });
  $('#sampleAdd').addEventListener('click', addSampleData);
  $('#sampleClear').addEventListener('click', clearSampleData);

  /* 모달 닫기 */
  $('#overlay').addEventListener('click', function (event) {
    if (event.target === $('#overlay')) closeSheet();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !$('#overlay').hidden) closeSheet();
  });
}

/* ------------------------------ 서비스 워커 ------------------------------ */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;

  /* 새 버전 서비스 워커가 제어권을 가져오면 한 번만 새로고침해 새 CSS·아이콘을 즉시 반영 */
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then(function (reg) {
        return reg.update();
      })
      .catch(function (err) {
        console.warn('서비스 워커 등록 실패:', err && err.message);
      });
  });
}

/* ------------------------------ 시작 ------------------------------ */
function init() {
  loadDb();
  ui.month = currentMonth();
  ui.inputCategory.expense = (db.categories.expense[0] || {}).id || null;
  ui.inputCategory.income = (db.categories.income[0] || {}).id || null;
  $('#entryDate').value = todayISO();

  bindEvents();
  renderAll();

  let initialTab = 'summary';
  try {
    initialTab = new URLSearchParams(window.location.search).get('tab') || 'summary';
  } catch (err) {
    initialTab = 'summary';
  }
  setTab(initialTab, { skipUrl: true });

  registerServiceWorker();
}

init();
