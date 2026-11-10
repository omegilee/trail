/**
 * Bash 명령과 출력에서 작업 증거(E1~E3, E5~E7)를 찾는다.
 * @typedef {{id:'E1'|'E2'|'E3'|'E5'|'E6'|'E7', value:string,
 *   branch?:string, issue?:number, pr?:number, prUrl?:string}} Evidence
 */

const HEREDOC = /<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\1(?=\n|$)/g;
const QUOTED = /'[^']*'|"(?:\\.|[^"\\])*"/g;
const GLOBAL_OPTS = String.raw`(?:(?:-C|-c)\s+\S+\s+)*`;

/**
 * heredoc 본문과 따옴표 안 내용을 지우고 명령 단위로 나눈다.
 * 공백 없는 따옴표 토큰("feat/q")은 브랜치 이름일 수 있으므로 따옴표만 벗긴다.
 */
function segments(command) {
  const bare = command.replace(HEREDOC, '').replace(QUOTED, q => {
    const inner = q.slice(1, -1);
    return /^[^\s;&|<>]+$/.test(inner) ? inner : '""';
  });
  return bare.split(/&&|\|\||[;|\n]/).map(s => s.trim()).filter(Boolean)
    .map(s => s.replace(/^(?:\w+=\S*\s+)+/, ''));
}

export function issueFromBranch(branch) {
  const m = /(?:^|\/)(\d+)[-_]/.exec(branch || '');
  return m ? Number(m[1]) : null;
}

/** @returns {Evidence[]} */
export function matchCommand(command, stdout = '') {
  if (typeof command !== 'string') return [];
  const out = typeof stdout === 'string' ? stdout : '';
  const ev = [];
  const okBranch = b => b && b !== 'HEAD' && !/^["']*$/.test(b);
  for (const seg of segments(command)) {
    let m;
    if ((m = new RegExp(String.raw`^git\s+${GLOBAL_OPTS}(?:switch\s+(?:-c|-C|--create)|checkout\s+-[bB])\s+(\S+)`).exec(seg))) {
      if (okBranch(m[1])) ev.push({ id: 'E3', value: m[1], branch: m[1] });
    } else if ((m = /^git\s+(?:(?:-C|-c)\s+\S+\s+)*worktree\s+add\b.*?\s-[bB]\s+(\S+)/.exec(seg))) {
      if (okBranch(m[1])) ev.push({ id: 'E3', value: m[1], branch: m[1] });
    } else if (new RegExp(String.raw`^git\s+${GLOBAL_OPTS}commit\b`).test(seg)) {
      const c = /^\[(\S+)(?: \(root-commit\))? ([0-9a-f]{7,40})\]\s*(.*)$/m.exec(out);
      if (c) {
        ev.push({ id: 'E5', value: c[2], branch: c[1] });
        for (const i of c[3].matchAll(/#(\d+)\b/g)) ev.push({ id: 'E2', value: `#${i[1]}`, issue: Number(i[1]) });
      }
    } else if (new RegExp(String.raw`^git\s+${GLOBAL_OPTS}push\b`).test(seg)) {
      ev.push({ id: 'E6', value: seg });
    } else if (/^gh\s+issue\s+create\b/.test(seg)) {
      const u = /https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/(\d+)/.exec(out);
      if (u) ev.push({ id: 'E1', value: u[0], issue: Number(u[1]) });
    } else if ((m = /^gh\s+issue\s+(?:view|develop)\s+#?(\d+)\b/.exec(seg))) {
      ev.push({ id: 'E2', value: `#${m[1]}`, issue: Number(m[1]) });
    } else if (/^gh\s+pr\s+create\b/.test(seg)) {
      const u = /https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/(\d+)/.exec(out);
      if (u) ev.push({ id: 'E7', value: u[0], pr: Number(u[1]), prUrl: u[0] });
    }
  }
  return ev;
}
