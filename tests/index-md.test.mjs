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

test('INDEX는 planned·in-progress만, 같은 브랜치끼리 묶음', () => {
  const dir = tmpDir();
  writeIndex(dir, [
    st(dir, 'aaaaaaaa-1', { status: 'in-progress', stage: 'pr-open', folder: 'in-progress/f1', work: [{ branch: 'fix/1', pr: 34 }], lastActivity: '2026-11-10T15:40:00' }),
    st(dir, 'bbbbbbbb-1', { status: 'in-progress', stage: 'committed', folder: 'in-progress/f2', work: [{ branch: 'fix/1' }] }),
    st(dir, 'cccccccc-1', { status: 'planned', stage: 'issue', folder: 'planned/f3', work: [{ issue: 3 }] }),
    st(dir, 'dddddddd-1', { status: 'done', folder: 'done/f4', work: [{ branch: 'x' }] }),
    st('/other', 'eeeeeeee-1', { status: 'planned', folder: 'planned/f5' }),
  ]);
  const md = fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8');
  assert.ok(md.startsWith(`# Trail — ${path.basename(dir)}`));
  assert.equal((md.match(/^## fix\/1$/mg) || []).length, 1);
  assert.ok(md.includes('## (브랜치 없음)'));
  assert.ok(md.includes('| 진행중 | pr-open | #34 | 2026-11-10 15:40 | [f1](in-progress/f1/summary.md) |'));
  assert.ok(md.includes('[f3](planned/f3/summary.md)'));
  assert.ok(!md.includes('f4'));
  assert.ok(!md.includes('f5'));
});

test('INDEX 비고: 수동·새 증거·확인 불가·미커밋', () => {
  const dir = tmpDir();
  writeIndex(dir, [st(dir, 'aaaaaaaa-1', {
    status: 'in-progress', folder: 'in-progress/f1', statusSource: 'manual', statusReason: '리뷰 대기',
    newEvidenceAfterManual: true, uncommitted: 2, work: [{ branch: 'b', pr: 5, prState: 'open', lookup: 'unknown' }],
  })]);
  const md = fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8');
  assert.ok(md.includes('(수동) 리뷰 대기, 수동 지정 이후 새 증거 있음, 확인 불가, 커밋하지 않은 변경 2개 |'));
});
