import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCommand, issueFromBranch } from '../scripts/lib/evidence.mjs';

const ids = ev => ev.map(e => e.id).sort();

test('체인 명령에서 E2·E3·E5 모두', () => {
  const ev = matchCommand('git switch -c fix/12-login && git commit -m "fix #12"', '[fix/12-login 1a2b3c4] fix #12\n 1 file changed');
  assert.deepEqual(ids(ev), ['E2', 'E3', 'E5']);
  assert.equal(ev.find(e => e.id === 'E3').branch, 'fix/12-login');
  assert.equal(ev.find(e => e.id === 'E2').issue, 12);
  const c = ev.find(e => e.id === 'E5');
  assert.deepEqual([c.value, c.branch], ['1a2b3c4', 'fix/12-login']);
});

test('git -C 경로 commit', () => {
  assert.deepEqual(ids(matchCommand('git -C ../repo commit -am wip', '[main 9f8e7d6] wip')), ['E5']);
});

test('heredoc 커밋 메시지', () => {
  assert.deepEqual(ids(matchCommand('git commit -F - <<EOF\nmsg\nEOF', '[main abc1234] msg')), ['E5']);
});

test('커밋 출력에 SHA가 없으면 E5 아님 (nothing to commit)', () => {
  assert.deepEqual(matchCommand('git commit -m x', 'nothing to commit, working tree clean'), []);
});

test('checkout -b, switch --create, worktree add -b', () => {
  assert.equal(matchCommand('git checkout -b feat/a', '')[0].branch, 'feat/a');
  assert.equal(matchCommand('git switch --create feat/b', '')[0].branch, 'feat/b');
  assert.equal(matchCommand('git worktree add ../wt -b feat/c main', '')[0].branch, 'feat/c');
});

test('gh pr create URL', () => {
  const [e] = matchCommand('gh pr create --fill', 'Creating pull request\nhttps://github.com/o/r/pull/34\n');
  assert.deepEqual([e.id, e.pr, e.prUrl], ['E7', 34, 'https://github.com/o/r/pull/34']);
});

test('URL 없는 gh pr create 출력은 증거 아님', () => {
  assert.deepEqual(matchCommand('gh pr create', 'error: no commits'), []);
});

test('gh issue create와 view', () => {
  const [e] = matchCommand('gh issue create -t x -b y', 'https://github.com/o/r/issues/7');
  assert.deepEqual([e.id, e.issue], ['E1', 7]);
  assert.equal(matchCommand('gh issue view #9', 'title')[0].issue, 9);
  assert.equal(matchCommand('gh issue develop 11 --checkout', '')[0].id, 'E2');
});

test('git push', () => {
  assert.deepEqual(ids(matchCommand('git push -u origin HEAD', '')), ['E6']);
});

test('관련 없는 명령', () => {
  assert.deepEqual(matchCommand('npm test', 'ok'), []);
  assert.deepEqual(matchCommand('echo "git commit"', 'git commit'), []);
});

test('issueFromBranch', () => {
  assert.equal(issueFromBranch('fix/12-login'), 12);
  assert.equal(issueFromBranch('34_refactor'), 34);
  assert.equal(issueFromBranch('main'), null);
});

test('[리뷰] 따옴표 친 브랜치 이름도 실제 이름으로', () => {
  assert.equal(matchCommand('git checkout -b "feat/q" && git push -u origin HEAD', '')[0].branch, 'feat/q');
  assert.equal(matchCommand("git switch -c 'feat/12-x'", '')[0].branch, 'feat/12-x');
  assert.deepEqual(matchCommand('git switch -c ""', ''), []);
});
