import fs from 'node:fs';

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

function hhmm(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function clip(s, n = 120) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function toolLine(block) {
  const input = block.input || {};
  let detail = '';
  if (block.name === 'Bash' && typeof input.command === 'string') detail = input.command.split('\n')[0];
  else if (typeof input.file_path === 'string') detail = input.file_path;
  return detail ? `- 🔧 ${block.name}: ${clip(detail)}` : `- 🔧 ${block.name}`;
}

function texts(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text);
}

/** 사용자가 직접 보낸 질문의 본문(도구 결과·시스템 알림 제외). 질문이 아니면 ''. */
export function userQuestionText(o) {
  if (!o || o.type !== 'user' || o.isSidechain || o.isMeta || !o.message) return '';
  return texts(o.message.content).join('\n\n').replace(REMINDER, '').trim();
}

function render(o) {
  if (!o || o.isSidechain || o.isMeta || !o.message) return '';
  const time = hhmm(o.timestamp);
  if (o.type === 'user') {
    const body = userQuestionText(o);
    return body ? `### 사용자 · ${time}\n\n${body}\n` : '';
  }
  if (o.type === 'assistant') {
    const content = Array.isArray(o.message.content) ? o.message.content : [];
    const body = texts(content).join('\n\n').trim();
    const tools = content.filter(b => b && b.type === 'tool_use').map(toolLine);
    const parts = [];
    if (body) parts.push(`### Claude · ${time}\n\n${body}\n`);
    if (tools.length) parts.push(tools.join('\n') + '\n');
    return parts.join('\n');
  }
  return '';
}

/**
 * transcript(.jsonl)의 fromOffset 바이트 이후를 Markdown으로 바꾼다.
 * 개행으로 끝나지 않은 마지막 줄은 다음 호출로 미룬다.
 * 그 구간에 나온 세션 제목(앱 제목 custom-title, 자동 제목 ai-title)의 마지막 값도 돌려준다.
 * @returns {{markdown:string, offset:number, customTitle:string|null, aiTitle:string|null}}
 */
export function convertTranscript(jsonlPath, fromOffset) {
  const empty = { markdown: '', offset: fromOffset, customTitle: null, aiTitle: null };
  let buf;
  try {
    const fd = fs.openSync(jsonlPath, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      if (size <= fromOffset) return empty;
      buf = Buffer.alloc(size - fromOffset);
      fs.readSync(fd, buf, 0, buf.length, fromOffset);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return empty;
  }
  const end = buf.lastIndexOf(0x0a);
  if (end === -1) return empty;
  const chunks = [];
  let customTitle = null;
  let aiTitle = null;
  for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type === 'custom-title' && typeof o.customTitle === 'string' && o.customTitle.trim()) customTitle = o.customTitle.trim();
    if (o?.type === 'ai-title' && typeof o.aiTitle === 'string' && o.aiTitle.trim()) aiTitle = o.aiTitle.trim();
    const md = render(o);
    if (md) chunks.push(md);
  }
  return { markdown: chunks.length ? chunks.join('\n') + '\n' : '', offset: fromOffset + end + 1, customTitle, aiTitle };
}
