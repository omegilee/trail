import fs from 'node:fs';
import path from 'node:path';

export const STATUS_LABEL = { planned: '계획', 'in-progress': '진행중', dropped: '중단', done: '완료' };
const SOURCE_LABEL = { default: '기본', time: '자동(시간)', manual: '수동' };

const time = iso => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : '');
const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function judged(s) {
  const who = s.statusBy || SOURCE_LABEL[s.statusSource] || '';
  return s.statusReason ? `${who}: ${s.statusReason}` : who;
}

/** 계획·진행중 세션만 마지막활동 최신순으로 INDEX.md를 다시 쓴다. */
export function writeIndex(projectDir, states) {
  const live = states
    .filter(s => s.projectDir === projectDir && (s.status === 'planned' || s.status === 'in-progress') && s.folder)
    .sort((a, b) => (b.lastActivity || '').localeCompare(a.lastActivity || ''));
  if (!live.length && !fs.existsSync(projectDir)) return; // 기록이 하나도 없는 프로젝트는 폴더를 만들지 않음
  let md = `# Trail — ${path.basename(projectDir)}\n\n> 시간: 로컬 시간 기준. 진행중·계획 세션만 표시.\n\n`;
  if (!live.length) {
    md += '진행중이거나 계획된 세션이 없습니다.\n';
  } else {
    md += '| 상태 | 마지막 활동 | 세션 | 판정 |\n|---|---|---|---|\n';
    for (const s of live) {
      const name = path.basename(s.folder);
      const link = `[${name}](${s.folder.split(path.sep).join('/')}/summary_${s.sessionId.slice(0, 8)}.md)`;
      md += `| ${STATUS_LABEL[s.status]} | ${time(s.lastActivity)} | ${link} | ${cell(judged(s))} |\n`;
    }
  }
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'INDEX.md'), md);
}
