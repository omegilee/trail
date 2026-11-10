import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { folderName, ensureSessionFolder, syncFolder, writeFrontmatter, stateToFrontmatter } from '../scripts/lib/store.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { newState } from '../scripts/lib/state.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { tmpDir } from './helpers.mjs';

const mk = dir => newState({ sessionId: 'a1b2c3d4-9999', projectRoot: '/p', projectDir: dir, startedAt: '2026-11-10T14:30:00', transcriptPath: '' });

test('folderName', () => {
  assert.equal(folderName('2026-11-10T14:30:00', 'a1b2c3d4-9999', 'fix-login'), '2026-11-10_1430_a1b2c3d4_fix-login');
  assert.equal(folderName('2026-11-10T14:30:00', 'a1b2c3d4-9999'), '2026-11-10_1430_a1b2c3d4');
});

test('ensureSessionFolder가 상태 폴더에 summary·transcript 생성, 빈 섹션 없음', () => {
  const dir = tmpDir();
  const s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  assert.equal(s.folder, 'closed/2026-11-10_1430_a1b2c3d4');
  const summary = fs.readFileSync(path.join(dir, s.folder, 'summary.md'), 'utf8');
  assert.ok(summary.includes('# (요약 전)'));
  for (const h of ['## 요약', '## 룰 위반', '## 개선 내용', '## 결정 사항', '## 후속 작업']) assert.ok(!summary.includes(h), h);
  assert.ok(fs.existsSync(path.join(dir, s.folder, 'transcript.md')));
  assert.equal(parseDoc(summary).data.status, 'closed');
});

test('상태 변경 시 폴더 이동, 파일 유지', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  fs.appendFileSync(path.join(dir, s.folder, 'transcript.md'), 'hello');
  s = syncFolder({ ...s, status: 'in-progress', slug: 'fix-login' });
  assert.equal(s.folder, 'in-progress/2026-11-10_1430_a1b2c3d4_fix-login');
  assert.ok(fs.readFileSync(path.join(dir, s.folder, 'transcript.md'), 'utf8').endsWith('hello'));
  assert.equal(fs.existsSync(path.join(dir, 'closed/2026-11-10_1430_a1b2c3d4')), false);
});

test('frontmatter 갱신이 본문을 보존', () => {
  const dir = tmpDir();
  let s = ensureSessionFolder(mk(dir), loadConfig(tmpDir()));
  const file = path.join(dir, s.folder, 'summary.md');
  fs.appendFileSync(file, '- 메모\n');
  s = { ...s, stage: 'branch', status: 'in-progress', work: [{ branch: 'b' }] };
  s = syncFolder(s);
  writeFrontmatter(s);
  const doc = parseDoc(fs.readFileSync(path.join(dir, s.folder, 'summary.md'), 'utf8'));
  assert.equal(doc.data.stage, 'branch');
  assert.deepEqual(doc.data.work, [{ branch: 'b' }]);
  assert.ok(doc.body.endsWith('- 메모\n'));
});

test('stateToFrontmatter 필드', () => {
  const fm = stateToFrontmatter({ ...mk('/t/app'), session: 'ended', lastActivity: '2026-11-10T15:40:00' });
  assert.deepEqual(Object.keys(fm), ['session_id', 'project', 'started', 'ended', 'session', 'end_reason', 'status', 'stage',
    'status_source', 'status_reason', 'status_set_at', 'uncommitted', 'summary', 'work', 'evidence']);
  assert.equal(fm.project, 'app');
  assert.equal(fm.ended, '2026-11-10T15:40:00');
});

test('[리뷰] 폴더가 없으면 writeFrontmatter는 유령 폴더를 만들지 않음', () => {
  const dir = tmpDir();
  writeFrontmatter({ ...mk(dir), folder: 'closed/gone' });
  assert.equal(fs.existsSync(path.join(dir, 'closed/gone')), false);
});
