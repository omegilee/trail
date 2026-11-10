import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { displayName, ensureSessionFolder, syncFolder, writeFrontmatter, stateToFrontmatter, summaryPath, transcriptFilePath } from '../scripts/lib/store.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { newState } from '../scripts/lib/state.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { tmpDir } from './helpers.mjs';

const mk = dir => newState({ sessionId: 'a1b2c3d4-9999', projectRoot: '/p', projectDir: dir, startedAt: '2026-11-10T14:30:00', transcriptPath: '' });

test('displayName: 앱 제목 > 자동 제목 > 요약 제목 > 제목 없음, 뒤에 세션ID 8자리', () => {
  const s = mk('/t');
  assert.equal(displayName(s), '제목 없음_a1b2c3d4');
  assert.equal(displayName({ ...s, title: '요약 제목' }), '요약 제목_a1b2c3d4');
  assert.equal(displayName({ ...s, title: '요약 제목', aiTitle: '자동 제목' }), '자동 제목_a1b2c3d4');
  assert.equal(displayName({ ...s, aiTitle: '자동 제목', customTitle: '내용 확인' }), '내용 확인_a1b2c3d4');
});

test('displayName: 파일 이름에 못 쓰는 문자 제거, 60자 제한', () => {
  const s = mk('/t');
  assert.equal(displayName({ ...s, customTitle: 'a/b: c*?"<>|d  e' }), 'a b c d e_a1b2c3d4');
  assert.equal(displayName({ ...s, customTitle: '..숨김' }), '숨김_a1b2c3d4');
  assert.equal(displayName({ ...s, customTitle: '가'.repeat(100) }), '가'.repeat(60) + '_a1b2c3d4');
});

test('ensureSessionFolder가 상태 폴더에 summary·transcript 생성, 빈 섹션 없음', () => {
  const dir = tmpDir();
  const s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  assert.equal(s.folder, 'closed/제목 없음_a1b2c3d4');
  assert.equal(summaryPath(s), path.join(dir, 'closed/제목 없음_a1b2c3d4/제목 없음_a1b2c3d4.md'));
  assert.equal(transcriptFilePath(s), path.join(dir, 'closed/제목 없음_a1b2c3d4/제목 없음_a1b2c3d4_원문.md'));
  const summary = fs.readFileSync(summaryPath(s), 'utf8');
  assert.ok(summary.includes('# (요약 전)'));
  for (const h of ['## 요약', '## 룰 위반', '## 개선 내용', '## 결정 사항', '## 후속 작업']) assert.ok(!summary.includes(h), h);
  assert.ok(fs.existsSync(transcriptFilePath(s)));
  assert.equal(parseDoc(summary).data.상태, '종료');
});

test('상태 변경 시 폴더 이동, 파일 유지', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  fs.appendFileSync(transcriptFilePath(s), 'hello');
  s = syncFolder({ ...s, status: 'in-progress', customTitle: '로그인 수정' });
  assert.equal(s.folder, 'in-progress/로그인 수정_a1b2c3d4');
  assert.ok(fs.readFileSync(path.join(dir, s.folder, '로그인 수정_a1b2c3d4_원문.md'), 'utf8').endsWith('hello'));
  assert.ok(fs.existsSync(path.join(dir, s.folder, '로그인 수정_a1b2c3d4.md')));
  assert.equal(fs.existsSync(path.join(dir, 'closed/제목 없음_a1b2c3d4')), false);
});

test('frontmatter 갱신이 본문을 보존', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  const file = summaryPath(s);
  fs.appendFileSync(file, '- 메모\n');
  s = { ...s, stage: 'branch', status: 'in-progress', work: [{ branch: 'b' }] };
  s = syncFolder(s);
  writeFrontmatter(s);
  const doc = parseDoc(fs.readFileSync(summaryPath(s), 'utf8'));
  assert.equal(doc.data.단계, '브랜치');
  assert.deepEqual(doc.data.브랜치, ['b']);
  assert.ok(doc.body.endsWith('- 메모\n'));
});

test('stateToFrontmatter 필드', () => {
  const fm = stateToFrontmatter({ ...mk('/t/app'), session: 'ended', lastActivity: '2026-11-10T15:40:00' });
  assert.deepEqual(Object.keys(fm), ['세션ID', '프로젝트', '시작', '종료', '세션', '종료사유', '상태', '단계',
    '판정', '판정사유', '판정시각', '미커밋', '요약', '브랜치', '이슈', 'PR', '증거']);
  assert.equal(fm.프로젝트, 'app');
  assert.equal(fm.종료, '2026-11-10T15:40:00');
  assert.deepEqual([fm.세션, fm.상태, fm.단계, fm.판정, fm.요약], ['종료됨', '종료', '없음', '자동', null]);
});

test('stateToFrontmatter는 work·evidence를 Obsidian이 표시하는 문자열 목록으로 편다', () => {
  const fm = stateToFrontmatter({
    ...mk('/t/app'),
    work: [{ branch: 'fix/12-x', issue: 12, pr: 34, prState: 'merged', prUrl: 'u', lookup: 'ok' }, { branch: 'fix/12-x' }, { issue: 7 }],
    evidence: [
      { id: 'E3', at: '2026-11-10T14:52:10', value: 'fix/12-x' },
      { id: 'E5', at: '2026-11-11T09:05:00', value: 'fd7e252' },
    ],
  });
  assert.deepEqual(fm.브랜치, ['fix/12-x']);
  assert.deepEqual(fm.이슈, ['#12', '#7']);
  assert.deepEqual(fm.PR, ['#34 병합됨']);
  assert.deepEqual(fm.증거, ['E3 14:52 fix/12-x', 'E5 2026-11-11 09:05 fd7e252']);
  const flat = v => v === null || ['string', 'number'].includes(typeof v) || (Array.isArray(v) && v.every(x => typeof x === 'string'));
  for (const [k, v] of Object.entries(fm)) assert.ok(flat(v), k);
});

test('[리뷰] 폴더가 없으면 writeFrontmatter는 유령 폴더를 만들지 않음', () => {
  const dir = tmpDir();
  writeFrontmatter({ ...mk(dir), folder: 'closed/gone' });
  assert.equal(fs.existsSync(path.join(dir, 'closed/gone')), false);
});

test('재개 후 다시 요약할 세션은 요약: 재작성 대기', () => {
  assert.equal(stateToFrontmatter({ ...mk('/t/app'), summary: 'stale' }).요약, '재작성 대기');
});

test('예전 이름(summary.md·transcript.md·날짜 폴더)은 새 이름으로 옮김', () => {
  const dir = tmpDir();
  const old = path.join(dir, 'closed/2026-11-10_1430_a1b2c3d4');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'summary.md'), '---\na: 1\n---\n본문');
  fs.writeFileSync(path.join(old, 'transcript.md'), '원문');
  const s = syncFolder({ ...mk(dir), folder: 'closed/2026-11-10_1430_a1b2c3d4', aiTitle: '자동 제목' });
  assert.equal(s.folder, 'closed/자동 제목_a1b2c3d4');
  assert.ok(fs.readFileSync(summaryPath(s), 'utf8').endsWith('본문'));
  assert.equal(fs.readFileSync(transcriptFilePath(s), 'utf8'), '원문');
});
