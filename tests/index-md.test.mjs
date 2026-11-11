import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { writeIndex } from '../scripts/lib/index-md.mjs';
import { newState } from '../scripts/lib/state.mjs';
import { tmpDir } from './helpers.mjs';

function st(dir, id, patch) {
  return { ...newState({ sessionId: id, projectRoot: '/p', projectDir: dir, startedAt: '2026-11-10T14:30:00', transcriptPath: '' }), ...patch };
}

test('INDEX: 계획·진행중만, 마지막활동 내림차순, 판정 열', () => {
  const dir = tmpDir();
  writeIndex(dir, [
    st(dir, 'aaaaaaaa-1', { status: 'in-progress', folder: 'in-progress/f1', lastActivity: '2026-11-10T15:40:00' }),
    st(dir, 'bbbbbbbb-1', { status: 'planned', folder: 'planned/f2', lastActivity: '2026-11-11T09:00:00', statusSource: 'manual', statusBy: 'pr-watch', statusReason: '리뷰 대기' }),
    st(dir, 'cccccccc-1', { status: 'done', folder: 'done/f3' }),
    st(dir, 'dddddddd-1', { status: 'dropped', folder: 'dropped/f4' }),
    st('/other', 'eeeeeeee-1', { status: 'planned', folder: 'planned/f5' }),
  ]);
  const md = fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8');
  assert.ok(md.startsWith(`# Trail — ${path.basename(dir)}`));
  assert.ok(md.includes('| 상태 | 마지막 활동 | 세션 | 판정 |'));
  const f2 = md.indexOf('[f2](planned/f2/summary_bbbbbbbb.md)');
  const f1 = md.indexOf('[f1](in-progress/f1/summary_aaaaaaaa.md)');
  assert.ok(f2 > 0 && f1 > f2, '최근 활동이 위');
  assert.ok(md.includes('| 계획 | 2026-11-11 09:00 | [f2](planned/f2/summary_bbbbbbbb.md) | pr-watch: 리뷰 대기 |'));
  assert.ok(md.includes('| 진행중 | 2026-11-10 15:40 | [f1](in-progress/f1/summary_aaaaaaaa.md) | 기본 |'));
  for (const x of ['f3', 'f4', 'f5']) assert.ok(!md.includes(x), x);
});

test('INDEX: 세션이 없으면 안내 문구', () => {
  const dir = tmpDir();
  writeIndex(dir, []);
  assert.ok(fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8').includes('진행중이거나 계획된 세션이 없습니다.'));
});
