import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CheckSquare, Square } from 'lucide-react';
import { PrinterOffIcon } from './PrinterOffIcon';
import { isNoPrint, nodeText } from '../lib/noprint';
import type { PMNode, QuotedBlock } from '../lib/types';
import { normalizeToken } from '../lib/tags';
import { parseISODate } from '../lib/dates';

// Chip cliccabili nel testo citato: #tag, @persona, [[data]] (stesse regole dell'editor).
const TOKEN_RE = /(^|[\s([{"'«“])([#@])([\p{L}\p{N}_][\p{L}\p{N}_.-]*)|\[\[(\d{4}-\d{2}-\d{2})\]\]/gu;
const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

function linkify(text: string, highlight?: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    if (m[4]) {
      const d = parseISODate(m[4]);
      if (!d) continue;
      out.push(text.slice(last, m.index));
      out.push(
        <Link key={m.index} to={`/day/${m[4]}`} className="date-link">
          {fmtShort.format(d)}
        </Link>,
      );
      last = m.index! + m[0].length;
      continue;
    }
    const sigil = m[2]!;
    let raw = m[3]!;
    if (sigil === '#') raw = raw.replace(/\./g, '\u0000').split('\u0000')[0]!; // i tag non contengono punti
    raw = raw.replace(/[._-]+$/u, '');
    const start = m.index! + m[1]!.length;
    const name = normalizeToken(raw);
    const kind = sigil === '#' ? 'tag' : 'mention';
    out.push(text.slice(last, start));
    out.push(
      <Link
        key={start}
        to={`/dossier/${kind}/${encodeURIComponent(name)}`}
        className={`${kind === 'tag' ? 'tag-chip' : 'mention-chip'} ${highlight === `${kind}:${name}` ? 'chip-hit' : ''}`}
      >
        {sigil}
        {raw}
      </Link>,
    );
    last = start + 1 + raw.length;
  }
  out.push(text.slice(last));
  return out;
}

export function Inline({ node, highlight }: { node: PMNode; highlight?: string }) {
  if (node.type === 'hardBreak') return <br />;
  if (node.type !== 'text') return null;
  let el: ReactNode = linkify(node.text ?? '', highlight);
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') el = <strong>{el}</strong>;
    else if (mark.type === 'italic') el = <em>{el}</em>;
    else if (mark.type === 'strike') el = <s>{el}</s>;
    else if (mark.type === 'underline') el = <u>{el}</u>;
    else if (mark.type === 'code') el = <code>{el}</code>;
    else if (mark.type === 'place' && typeof mark.attrs?.placeId === 'string') {
      el = (
        <Link to={`/places/${mark.attrs.placeId}`} className="place-chip">
          {el}
        </Link>
      );
    }
    else if (mark.type === 'link' && typeof mark.attrs?.href === 'string' && /^https?:\/\//i.test(mark.attrs.href)) {
      el = (
        <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer">
          {el}
        </a>
      );
    }
  }
  return <>{el}</>;
}

/** Un paragrafo citato (Dossier, "Citata il…"), in sola lettura, con i chip cliccabili. */
export function BlockView({ block, highlight }: { block: QuotedBlock; highlight?: string }) {
  const { node } = block;
  const content = (node.content ?? []).map((n, i) => (
    <Fragment key={i}>
      <Inline node={n} highlight={highlight} />
    </Fragment>
  ));
  const body =
    node.type === 'heading' ? (
      <span className="font-display font-semibold">{content}</span>
    ) : node.type === 'codeBlock' ? (
      <code className="whitespace-pre-wrap">{content}</code>
    ) : (
      content
    );
  return (
    <div className="quoted-block flex items-start gap-2">
      {block.checked !== undefined &&
        (block.checked ? <CheckSquare size={15} className="mt-[5px] shrink-0 text-accent" aria-label="Completata" /> : <Square size={15} className="mt-[5px] shrink-0 text-ink-soft" aria-label="Da fare" />)}
      <p className={`min-w-0 break-words ${block.checked ? 'line-through text-ink-soft' : ''}`}>
        {body}
        {isNoPrint(nodeText(node)) && (
          <PrinterOffIcon className="no-print inline ml-1.5 -mt-0.5 text-ink-soft opacity-75" label="Paragrafo privato: non viene stampato" />
        )}
      </p>
    </div>
  );
}
