import { parseMarkdown, type Inline } from "@/lib/markdown";

function Inl({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) =>
        n.t === "text" ? <span key={i}>{n.v}</span>
        : n.t === "b" ? <strong key={i}>{n.v}</strong>
        : n.t === "i" ? <em key={i}>{n.v}</em>
        : n.t === "code" ? <code key={i} className="rounded bg-black/5 px-1 font-mono text-[0.9em]">{n.v}</code>
        : <a key={i} href={n.href} target="_blank" rel="noreferrer noopener" className="link">{n.v}</a>,
      )}
    </>
  );
}

/** Renders the safe markdown subset as plain React elements (no dangerouslySetInnerHTML anywhere). */
export function Markdown({ source }: { source: string }) {
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {parseMarkdown(source).map((b, i) =>
        b.t === "h" ? <p key={i} className={b.level === 1 ? "text-lg font-semibold text-walnut" : "font-semibold text-walnut"}><Inl nodes={b.inl} /></p>
        : b.t === "p" ? <p key={i}><Inl nodes={b.inl} /></p>
        : b.t === "ul" ? <ul key={i} className="list-disc space-y-0.5 pl-5">{b.items.map((it, j) => <li key={j}><Inl nodes={it} /></li>)}</ul>
        : b.t === "ol" ? <ol key={i} className="list-decimal space-y-0.5 pl-5">{b.items.map((it, j) => <li key={j}><Inl nodes={it} /></li>)}</ol>
        : <pre key={i} className="overflow-x-auto rounded-lg bg-black/5 p-2 font-mono text-xs">{b.v}</pre>,
      )}
    </div>
  );
}
