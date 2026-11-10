import fs from 'node:fs';
import path from 'node:path';

export const STATUS_LABEL = { planned: '계획', 'in-progress': '진행중', done: '완료', closed: '종료' };

const time = iso => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : '');
const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function notes(s) {
  const n = [];
  if (s.statusSource === 'manual') n.push(`(수동)${s.statusReason ? ' ' + s.statusReason : ''}`);
  if (s.newEvidenceAfterManual) n.push('수동 지정 이후 새 증거 있음');
  if (s.work.some(w => w.lookup === 'unknown')) n.push('확인 불가');
  if (s.uncommitted > 0) n.push(`커밋하지 않은 변경 ${s.uncommitted}개`);
  return n.join(', ');
}

/** 진행중·계획 세션만 브랜치별로 묶어 INDEX.md를 다시 쓴다. */
export function writeIndex(projectDir, states) {
  const live = states
    .filter(s => s.projectDir === projectDir && (s.status === 'planned' || s.status === 'in-progress') && s.folder)
    .sort((a, b) => (b.lastActivity || '').localeCompare(a.lastActivity || ''));
  const groups = new Map();
  for (const s of live) {
    const key = s.work.find(w => w.branch)?.branch || '(브랜치 없음)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  let md = `# Trail — ${path.basename(projectDir)}\n\n> 시간: 로컬 시간 기준. 진행중·계획 세션만 표시.\n`;
  if (!live.length) md += '\n진행중이거나 계획된 세션이 없습니다.\n';
  for (const [branch, list] of groups) {
    md += `\n## ${branch}\n\n| 상태 | stage | PR | 마지막 활동 | 세션 | 비고 |\n|---|---|---|---|---|---|\n`;
    for (const s of list) {
      const prs = s.work.filter(w => w.pr).map(w => `#${w.pr}`).join(' ');
      const name = path.basename(s.folder);
      const link = `[${name}](${s.folder.split(path.sep).join('/')}/${name}.md)`;
      md += `| ${STATUS_LABEL[s.status]} | ${s.stage} | ${prs} | ${time(s.lastActivity)} | ${link} | ${cell(notes(s))} |\n`;
    }
  }
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'INDEX.md'), md);
}
