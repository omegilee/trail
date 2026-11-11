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

test('displayName: 시작 일시_제목_세션ID 8자리, 제목은 앱 제목 > 자동 제목 > 요약 제목 > 제목 없음', () => {
  const s = mk('/t');
  assert.equal(displayName(s), '2026-11-10_1430_제목 없음_a1b2c3d4');
  assert.equal(displayName({ ...s, title: '요약 제목' }), '2026-11-10_1430_요약 제목_a1b2c3d4');
  assert.equal(displayName({ ...s, title: '요약 제목', aiTitle: '자동 제목' }), '2026-11-10_1430_자동 제목_a1b2c3d4');
  assert.equal(displayName({ ...s, aiTitle: '자동 제목', customTitle: '내용 확인' }), '2026-11-10_1430_내용 확인_a1b2c3d4');
  assert.equal(displayName({ ...s, startedAt: '' }), '제목 없음_a1b2c3d4', '시작 일시를 모르면 앞부분 생략');
});

test('displayName: 이름순 정렬이 시작 일시순', () => {
  const s = mk('/t');
  const names = [
    { ...s, startedAt: '2026-11-11T09:05:00', customTitle: '가' },
    { ...s, startedAt: '2026-11-10T23:59:00', customTitle: '하' },
    { ...s, startedAt: '2026-11-10T14:30:00', customTitle: '나' },
  ].map(displayName);
  assert.deepEqual([...names].sort(), [names[2], names[1], names[0]]);
});

test('displayName: 파일 이름에 못 쓰는 문자 제거, 60자 제한', () => {
  const s = mk('/t');
  assert.equal(displayName({ ...s, customTitle: 'a/b: c*?"<>|d  e' }), '2026-11-10_1430_a b c d e_a1b2c3d4');
  assert.equal(displayName({ ...s, customTitle: '..숨김' }), '2026-11-10_1430_숨김_a1b2c3d4');
  assert.equal(displayName({ ...s, customTitle: '가'.repeat(100) }), '2026-11-10_1430_' + '가'.repeat(60) + '_a1b2c3d4');
});

test('ensureSessionFolder가 상태 폴더에 summary·transcript 생성, 빈 섹션 없음', () => {
  const dir = tmpDir();
  const s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  assert.equal(s.folder, 'in-progress/2026-11-10_1430_제목 없음_a1b2c3d4');
  assert.equal(summaryPath(s), path.join(dir, 'in-progress/2026-11-10_1430_제목 없음_a1b2c3d4/summary_a1b2c3d4.md'));
  assert.equal(transcriptFilePath(s), path.join(dir, 'in-progress/2026-11-10_1430_제목 없음_a1b2c3d4/conversation_a1b2c3d4.md'));
  const summary = fs.readFileSync(summaryPath(s), 'utf8');
  assert.ok(summary.includes('# (요약 전)'));
  for (const h of ['## 요약', '## 룰 위반', '## 개선 내용', '## 결정 사항', '## 후속 작업']) assert.ok(!summary.includes(h), h);
  assert.ok(fs.existsSync(transcriptFilePath(s)));
  assert.equal(parseDoc(summary).data.상태, '진행중');
});

test('상태 변경 시 폴더 이동, 파일 유지', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  fs.appendFileSync(transcriptFilePath(s), 'hello');
  s = syncFolder({ ...s, status: 'done', customTitle: '로그인 수정' });
  assert.equal(s.folder, 'done/2026-11-10_1430_로그인 수정_a1b2c3d4');
  assert.ok(fs.readFileSync(path.join(dir, s.folder, 'conversation_a1b2c3d4.md'), 'utf8').endsWith('hello'));
  assert.ok(fs.existsSync(path.join(dir, s.folder, 'summary_a1b2c3d4.md')));
  assert.equal(fs.existsSync(path.join(dir, 'in-progress/2026-11-10_1430_제목 없음_a1b2c3d4')), false);
});

test('frontmatter 갱신이 본문을 보존', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  const file = summaryPath(s);
  fs.appendFileSync(file, '- 메모\n');
  s = { ...s, status: 'planned', statusSource: 'manual', statusReason: '나중에' };
  s = syncFolder(s);
  writeFrontmatter(s);
  const doc = parseDoc(fs.readFileSync(summaryPath(s), 'utf8'));
  assert.deepEqual([doc.data.상태, doc.data.판정사유], ['계획', '나중에']);
  assert.ok(doc.body.endsWith('- 메모\n'));
});

test('속성 키 순서와 값 (v2)', () => {
  const fm = stateToFrontmatter({ ...mk('/t/app'), lastActivity: '2026-11-10T15:40:00', summary: 'done', summaryAt: '2026-11-10T15:50:00' });
  assert.deepEqual(Object.keys(fm), ['세션ID', '프로젝트', '시작', '마지막활동', '상태', '판정', '판정사유', '판정시각', '요약', '요약시각']);
  assert.deepEqual([fm.프로젝트, fm.마지막활동, fm.상태, fm.판정, fm.요약, fm.요약시각], ['app', '2026-11-10T15:40:00', '진행중', '기본', '완료', '2026-11-10T15:50:00']);
});

test('판정 표시: 호출자 이름 > 수동 > 자동(시간) > 기본, 중단·완료 상태 라벨', () => {
  const s = mk('/t/app');
  assert.equal(stateToFrontmatter({ ...s, statusSource: 'manual', statusBy: 'pr-watch', status: 'done' }).판정, 'pr-watch');
  assert.equal(stateToFrontmatter({ ...s, statusSource: 'manual', status: 'planned' }).판정, '수동');
  const t = stateToFrontmatter({ ...s, statusSource: 'time', status: 'dropped', statusReason: '3일 무활동' });
  assert.deepEqual([t.판정, t.상태, t.판정사유], ['자동(시간)', '중단', '3일 무활동']);
  assert.equal(stateToFrontmatter({ ...s, status: 'done' }).상태, '완료');
});

test('v1 closed 폴더 세션이 dropped 폴더로 옮겨짐', () => {
  const dir = tmpDir();
  const old = path.join(dir, 'closed/제목 없음_a1b2c3d4');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, '제목 없음_a1b2c3d4.md'), '---\na: 1\n---\n본문');
  const s = syncFolder({ ...mk(dir), status: 'dropped', folder: 'closed/제목 없음_a1b2c3d4' });
  assert.equal(s.folder, 'dropped/2026-11-10_1430_제목 없음_a1b2c3d4');
  assert.ok(fs.existsSync(summaryPath(s)));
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
  const s = syncFolder({ ...mk(dir), status: 'dropped', folder: 'closed/2026-11-10_1430_a1b2c3d4', aiTitle: '자동 제목' });
  assert.equal(s.folder, 'dropped/2026-11-10_1430_자동 제목_a1b2c3d4');
  assert.ok(fs.readFileSync(summaryPath(s), 'utf8').endsWith('본문'));
  assert.equal(fs.readFileSync(transcriptFilePath(s), 'utf8'), '원문');
});

test('폴더 안 문서는 summary_<해시>.md·conversation_<해시>.md, 원문 첫 줄은 # 대화', () => {
  const dir = tmpDir();
  const s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  assert.equal(path.basename(transcriptFilePath(s)), 'conversation_a1b2c3d4.md');
  assert.equal(path.basename(summaryPath(s)), 'summary_a1b2c3d4.md');
  assert.equal(fs.readFileSync(transcriptFilePath(s), 'utf8'), '# 대화\n\n');
});

test('예전 문서 이름(<제목>_<ID>.md, <제목>_<ID>_원문.md, 대화내용.md)은 폴더가 그대로여도 새 이름으로 바뀜', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  const folder = path.join(dir, s.folder);
  const NEW = ['conversation_a1b2c3d4.md', 'summary_a1b2c3d4.md'];
  fs.renameSync(path.join(folder, NEW[0]), path.join(folder, `${path.basename(folder)}_원문.md`));
  fs.renameSync(path.join(folder, NEW[1]), path.join(folder, `${path.basename(folder)}.md`));
  s = syncFolder(s);
  assert.deepEqual(fs.readdirSync(folder).sort(), NEW);
  fs.renameSync(path.join(folder, NEW[0]), path.join(folder, '대화내용.md'));
  s = syncFolder(s);
  assert.deepEqual(fs.readdirSync(folder).sort(), NEW);
  fs.renameSync(path.join(folder, NEW[0]), path.join(folder, '대화.md'));
  fs.renameSync(path.join(folder, NEW[1]), path.join(folder, '요약.md'));
  s = syncFolder(s);
  assert.deepEqual(fs.readdirSync(folder).sort(), NEW);
});
