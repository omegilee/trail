import YAML from 'yaml';

const RE = /^---\n([\s\S]*?)\n---\n?/;

/** Markdown 문서를 frontmatter(data)와 본문(body)으로 나눈다. */
export function parseDoc(text) {
  const m = RE.exec(text);
  if (!m) return { data: {}, body: text };
  try {
    const data = YAML.parse(m[1]);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { data: {}, body: text };
    return { data, body: text.slice(m[0].length) };
  } catch {
    return { data: {}, body: text };
  }
}

export function stringifyDoc(data, body) {
  return `---\n${YAML.stringify(data, { lineWidth: 0 }).trimEnd()}\n---\n${body}`;
}
