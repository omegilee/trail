/**
 * 회고 기간 계산. 시각은 모두 로컬 시간이고 범위는 [start, end) 이다.
 * 주는 ISO 주(월~일), 달을 걸친 주는 목요일이 속한 달(4일 이상 걸친 달)의 파일에 들어간다.
 */

const DAY = 86_400_000;
const pad = n => String(n).padStart(2, '0');

/** 로컬 날짜 `YYYY-MM-DD`. */
export const ymd = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const md = date => `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const ym = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;

const midnight = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);

/** 그 날짜가 속한 ISO 주. */
export function isoWeek(date) {
  const thursday = addDays(midnight(date), 3 - ((date.getDay() + 6) % 7));
  const jan1 = new Date(thursday.getFullYear(), 0, 1);
  return { year: thursday.getFullYear(), week: 1 + Math.floor(Math.round((thursday - jan1) / DAY) / 7) };
}

export const weekKey = ({ year, week }) => `${year}-W${pad(week)}`;

/** ISO 주의 월요일 0시 ~ 다음 월요일 0시. */
export function weekRange(year, week) {
  const jan4 = new Date(year, 0, 4);
  const week1Monday = addDays(jan4, -((jan4.getDay() + 6) % 7));
  const start = addDays(week1Monday, (week - 1) * 7);
  return { start, end: addDays(start, 7) };
}

/** ISO 주가 들어갈 달(`YYYY-MM`): 그 주 목요일이 속한 달. */
export const weekMonth = (year, week) => ym(addDays(weekRange(year, week).start, 3));

export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  return { start: new Date(y, m - 1, 1), end: new Date(y, m, 1) };
}

/** 그 달 파일에 들어가는 ISO 주(`YYYY-Www`) 목록. 순서가 곧 주차 번호. */
export function weeksOfMonth(month) {
  const { start, end } = monthRange(month);
  const out = [];
  for (let day = start; day < end; day = addDays(day, 1)) {
    if (day.getDay() === 4) out.push(weekKey(isoWeek(day))); // 목요일
  }
  return out;
}

/** 주차 이름: 그 주가 들어가는 달이 inMonth면 `N주차`, 아니면 `M월 N주차`. */
/** 주차 문서 이름(확장자 제외): `<그 주가 들어가는 달>_<N>주차`. 예: 2026-11_1주차 */
export function weekDocName(year, week) {
  const home = weekMonth(year, week);
  return `${home}_${weeksOfMonth(home).indexOf(weekKey({ year, week })) + 1}주차`;
}

export function weekLabel(year, week, inMonth) {
  const home = weekMonth(year, week);
  const n = weeksOfMonth(home).indexOf(weekKey({ year, week })) + 1;
  return home === inMonth ? `${n}주차` : `${Number(home.slice(5))}월 ${n}주차`;
}

/**
 * 기간을 ISO 주 단위로 나눈 구간(기간 경계로 자름). now를 주면 아직 시작하지 않은 구간은 뺀다.
 * link는 그 주차 문서로 가는 위키링크.
 * @returns {{key:string, start:Date, end:Date, label:string, link:string}[]}
 */
export function weekSlices(period, now = null) {
  const out = [];
  for (let d = period.start; d < period.end && !(now && d > now);) {
    const w = isoWeek(d);
    const { end } = weekRange(w.year, w.week);
    const stop = end < period.end ? end : period.end;
    const label = `${weekLabel(w.year, w.week, period.month)} (${md(d)} ~ ${md(addDays(stop, -1))})`;
    out.push({ key: weekKey(w), start: d, end: stop, label, link: `[[${weekDocName(w.year, w.week)}|${label}]]` });
    d = stop;
  }
  return out;
}

function parseDate(v, flag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
  const date = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!date || ymd(date) !== v) throw new Error(`${flag} 값은 YYYY-MM-DD 형식이어야 합니다: ${v}`);
  return date;
}

function weekPeriod(year, week) {
  const key = weekKey({ year, week });
  const { start, end } = weekRange(year, week);
  const month = weekMonth(year, week);
  const n = weeksOfMonth(month).indexOf(key) + 1;
  return { kind: 'week', key, month, doc: weekDocName(year, week), start, end, title: `${n}주차 (${md(start)} ~ ${md(addDays(end, -1))})` };
}

function monthPeriod(month) {
  const { start, end } = monthRange(month);
  return { kind: 'month', key: month, month, start, end, title: `월간 (${md(start)} ~ ${md(addDays(end, -1))})` };
}

function customPeriod(start, end) {
  const last = addDays(end, -1);
  return { kind: 'custom', key: `기간_${ymd(start)}_${ymd(last)}`, month: null, start, end, title: `${ymd(start)} ~ ${ymd(last)}` };
}

/**
 * CLI 옵션으로 기간을 정한다. 기본은 지난달.
 * @param {{week?:string|true, month?:string|true, last?:string, from?:string, to?:string}} opt
 * @returns {{kind:'week'|'month'|'custom', key:string, month:string|null, start:Date, end:Date, title:string}}
 */
export function resolvePeriod(opt, now = new Date()) {
  const today = midnight(now);
  if (opt.last !== undefined) {
    const m = /^(\d+)d$/.exec(String(opt.last));
    if (!m || Number(m[1]) < 1) throw new Error(`--last 값은 30d처럼 일수+d 형식이어야 합니다: ${opt.last}`);
    return customPeriod(addDays(today, 1 - Number(m[1])), addDays(today, 1));
  }
  if (opt.from !== undefined || opt.to !== undefined) {
    const from = parseDate(opt.from, '--from');
    const to = parseDate(opt.to, '--to');
    if (to < from) throw new Error('--from이 --to보다 늦습니다.');
    return customPeriod(from, addDays(to, 1));
  }
  if (opt.week !== undefined) {
    if (opt.week === true) return weekPeriod(...Object.values(isoWeek(addDays(today, -7))));
    const m = /^(\d{4})-W(\d{2})$/.exec(String(opt.week));
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 53) throw new Error(`--week 값은 2026-W46 형식이어야 합니다: ${opt.week}`);
    return weekPeriod(Number(m[1]), Number(m[2]));
  }
  if (opt.month !== undefined && opt.month !== true) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(opt.month));
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error(`--month 값은 2026-11 형식이어야 합니다: ${opt.month}`);
    return monthPeriod(opt.month);
  }
  return monthPeriod(ym(new Date(today.getFullYear(), today.getMonth() - 1, 1)));
}
