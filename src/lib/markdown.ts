/** A tiny, safe markdown subset. Output is a data structure rendered as React text nodes: raw HTML can never run. */
export type Inline = { t: "text"; v: string } | { t: "b"; v: string } | { t: "i"; v: string } | { t: "code"; v: string } | { t: "a"; v: string; href: string };
export type Block =
  | { t: "h"; level: 1 | 2 | 3; inl: Inline[] }
  | { t: "p"; inl: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][] }
  | { t: "code"; v: string };

const SAFE_URL = /^(https?:\/\/|mailto:|tel:)/i;
export const safeHref = (u: string) => (SAFE_URL.test(u.trim()) ? u.trim() : null);

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: "text", v: s.slice(last, m.index) });
    if (m[1] != null) out.push({ t: "b", v: m[1] });
    else if (m[2] != null) out.push({ t: "i", v: m[2] });
    else if (m[3] != null) out.push({ t: "code", v: m[3] });
    else {
      const href = safeHref(m[5]);
      out.push(href ? { t: "a", v: m[4], href } : { t: "text", v: m[4] }); // unsafe links (javascript:, data:) become plain text
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: "text", v: s.slice(last) });
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", inl: parseInline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      blocks.push({ t: "code", v: code.join("\n") });
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ t: "h", level: h[1].length as 1 | 2 | 3, inl: parseInline(h[2]) });
      continue;
    }
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flush();
      const kind = ul ? "ul" : "ol";
      const items: Inline[][] = [];
      for (; i < lines.length; i++) {
        const mm = (kind === "ul" ? /^\s*[-*]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/).exec(lines[i]);
        if (!mm) break;
        items.push(parseInline(mm[1]));
      }
      i--;
      blocks.push({ t: kind, items });
      continue;
    }
    if (line.trim() === "") flush();
    else para.push(line.trim());
  }
  flush();
  return blocks;
}
