import { linkify } from "@/lib/brain-shared";

/**
 * A note as text: line breaks kept, http(s) addresses turned into links. Everything is a React text node
 * (never dangerouslySetInnerHTML), so nothing a person types can become markup.
 */
export function NoteText({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${className}`} data-testid="note-text">
      {text.split("\n").map((line, i, all) => (
        <span key={i}>
          {linkify(line).map((p, j) =>
            p.t === "link" ? <a key={j} href={p.href} target="_blank" rel="noreferrer noopener nofollow ugc" className="link [overflow-wrap:anywhere]">{p.v}</a> : <span key={j}>{p.v}</span>,
          )}
          {i < all.length - 1 ? "\n" : null}
        </span>
      ))}
    </div>
  );
}
