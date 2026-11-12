import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoWeek, weekRange, weekMonth, weeksOfMonth, monthRange, resolvePeriod, weekSlices, ymd } from '../scripts/lib/retro/period.mjs';

const d = s => new Date(`${s}T12:00:00`); // 로컬 시간

test('isoWeek: 2026-11-09(월)~15(일)은 W46, 연말은 다음 해 W01', () => {
  assert.deepEqual(isoWeek(d('2026-11-09')), { year: 2026, week: 46 });
  assert.deepEqual(isoWeek(d('2026-11-15')), { year: 2026, week: 46 });
  assert.deepEqual(isoWeek(d('2025-12-29')), { year: 2026, week: 1 });
});

test('weekRange: 월요일 0시부터 다음 월요일 0시 전까지(로컬)', () => {
  const r = weekRange(2026, 46);
  assert.equal(ymd(r.start), '2026-11-09');
  assert.equal(ymd(r.end), '2026-11-16');
  assert.equal(r.start.getHours(), 0);
});

test('달을 걸친 주는 목요일이 속한 달(4일 이상 걸친 달)', () => {
  assert.equal(weekMonth(2026, 44), '2026-10'); // 10-26(월)~11-01(일), 목요일 10-29
  assert.equal(weekMonth(2026, 49), '2026-12'); // 11-30(월)~12-06(일), 목요일 12-03
});

test('weeksOfMonth: 그 달 파일에 들어가는 ISO 주 목록(주차 번호 순서)', () => {
  assert.deepEqual(weeksOfMonth('2026-11'), ['2026-W45', '2026-W46', '2026-W47', '2026-W48']);
  assert.deepEqual(weeksOfMonth('2026-10'), ['2026-W40', '2026-W41', '2026-W42', '2026-W43', '2026-W44']);
});

test('monthRange: 1일 0시부터 다음 달 1일 0시 전까지', () => {
  const r = monthRange('2026-12');
  assert.equal(ymd(r.start), '2026-12-01');
  assert.equal(ymd(r.end), '2027-01-01');
});

test('resolvePeriod: 기본은 지난달', () => {
  const p = resolvePeriod({}, d('2026-11-12'));
  assert.equal(p.kind, 'month');
  assert.equal(p.key, '2026-10');
  assert.equal(p.month, '2026-10');
  assert.equal(p.title, '월간 (10-01 ~ 10-31)');
});

test('resolvePeriod: --week 값 없으면 직전에 끝난 주, 값 있으면 그 주와 주차 번호', () => {
  const last = resolvePeriod({ week: true }, d('2026-11-12'));
  assert.equal(last.key, '2026-W45');
  assert.equal(last.month, '2026-11');
  assert.equal(last.title, '1주차 (11-02 ~ 11-08)');
  const given = resolvePeriod({ week: '2026-W44' }, d('2026-11-12'));
  assert.equal(given.month, '2026-10');
  assert.equal(given.title, '5주차 (10-26 ~ 11-01)');
});

test('resolvePeriod: --month 값, --last Nd, --from/--to는 별도 파일 기간', () => {
  assert.equal(resolvePeriod({ month: '2026-11' }, d('2026-11-12')).key, '2026-11');
  const last = resolvePeriod({ last: '30d' }, d('2026-11-12'));
  assert.equal(last.kind, 'custom');
  assert.equal(ymd(last.start), '2026-10-14');
  assert.equal(ymd(last.end), '2026-11-13');
  assert.equal(last.key, '기간_2026-10-14_2026-11-12');
  const range = resolvePeriod({ from: '2026-10-01', to: '2026-10-15' }, d('2026-11-12'));
  assert.equal(ymd(range.end), '2026-10-16');
  assert.equal(range.key, '기간_2026-10-01_2026-10-15');
});

test('resolvePeriod: 잘못된 값은 오류', () => {
  assert.throws(() => resolvePeriod({ week: '2026-46' }, d('2026-11-12')), /--week/);
  assert.throws(() => resolvePeriod({ month: '2026-13' }, d('2026-11-12')), /--month/);
  assert.throws(() => resolvePeriod({ last: '30' }, d('2026-11-12')), /--last/);
  assert.throws(() => resolvePeriod({ from: '2026-10-15', to: '2026-10-01' }, d('2026-11-12')), /--from/);
});

test('weekSlices: 기간을 ISO 주로 나눠 자르고, 다른 달 파일의 주는 "M월 N주차"', () => {
  const nov = weekSlices(resolvePeriod({ month: '2026-11' }));
  assert.deepEqual(nov.map(s => s.label), [
    '10월 5주차 (11-01 ~ 11-01)', '1주차 (11-02 ~ 11-08)', '2주차 (11-09 ~ 11-15)',
    '3주차 (11-16 ~ 11-22)', '4주차 (11-23 ~ 11-29)', '12월 1주차 (11-30 ~ 11-30)',
  ]);
  assert.equal(nov[1].key, '2026-W45');
  assert.equal(nov[0].link, '[[2026-10_5주차|10월 5주차 (11-01 ~ 11-01)]]');
  assert.equal(resolvePeriod({ week: '2026-W45' }).doc, '2026-11_1주차');
  assert.equal(ymd(nov[0].end), '2026-11-02');
});
