import type { PMNode } from './extract.js';

/**
 * Pagina dell'agenda (JSON Tiptap/ProseMirror) in Markdown leggibile, per l'esportazione:
 * titoli, elenchi (anche annidati), caselle di spunta, citazioni, codice, grassetto/corsivo/barrato,
 * link e luoghi. Gli schizzi diventano immagini: `sketchHref` dice dove si trova il loro file.
 */
export interface MarkdownOptions {
  sketchHref?: (sketchId: string) => string | null;
}

function inline(nodes: PMNode[] | undefined): string {
  let out = '';
  for (const n of nodes ?? []) {
    if (n.type === 'hardBreak') {
      out += '  \n';
      continue;
    }
    if (n.type !== 'text') {
      out += inline(n.content);
      continue;
    }
    let t = n.text ?? '';
    if (!t) continue;
    const marks = n.marks ?? [];
    const has = (type: string) => marks.some((m) => m.type === type);
    if (has('code')) t = `\`${t}\``;
    if (has('bold')) t = `**${t}**`;
    if (has('italic')) t = `*${t}*`;
    if (has('strike')) t = `~~${t}~~`;
    const link = marks.find((m) => m.type === 'link');
    const place = marks.find((m) => m.type === 'place');
    if (link && typeof link.attrs?.href === 'string') t = `[${t}](${link.attrs.href})`;
    else if (place) {
      const { lat, lon, address } = place.attrs ?? {};
      if (typeof lat === 'number' && typeof lon === 'number') {
        t = `[${t}](https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon})`;
      }
      if (typeof address === 'string' && address && !(n.text ?? '').includes(address)) t += ` (${address})`;
    }
    out += t;
  }
  return out;
}

function block(n: PMNode, opts: MarkdownOptions, indent: string): string[] {
  const content = n.content ?? [];
  switch (n.type) {
    case 'paragraph':
      return [indent + inline(content)];
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level) || 1));
      return [`${indent}${'#'.repeat(level)} ${inline(content)}`];
    }
    case 'blockquote':
      return content.flatMap((c) => block(c, opts, '')).map((l) => `${indent}> ${l}`.trimEnd());
    case 'codeBlock':
      return [`${indent}\`\`\``, ...inline(content).split('\n').map((l) => indent + l), `${indent}\`\`\``];
    case 'horizontalRule':
      return [`${indent}---`];
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const start = Number(n.attrs?.start) || 1;
      return content.flatMap((item, i) => {
        const marker =
          n.type === 'orderedList' ? `${start + i}.` : n.type === 'taskList' || item.type === 'taskItem' ? (item.attrs?.checked ? '- [x]' : '- [ ]') : '-';
        const [first, ...rest] = item.content ?? [];
        const head = first ? block(first, opts, '') : [''];
        const sub = indent + ' '.repeat(marker.length + 1);
        return [`${indent}${marker} ${head[0] ?? ''}`.trimEnd(), ...head.slice(1).map((l) => sub + l), ...rest.flatMap((c) => block(c, opts, sub))];
      });
    }
    case 'sketch': {
      const id = typeof n.attrs?.sketchId === 'string' ? n.attrs.sketchId : null;
      const href = id ? opts.sketchHref?.(id) : null;
      return [href ? `${indent}![Schizzo](${href})` : `${indent}*(schizzo)*`];
    }
    default:
      // Nodi sconosciuti: almeno il testo.
      return content.length ? content.flatMap((c) => block(c, opts, indent)) : [];
  }
}

export function docToMarkdown(doc: PMNode, opts: MarkdownOptions = {}): string {
  const lines: string[] = [];
  for (const n of doc.content ?? []) {
    const out = block(n, opts, '');
    // Riga vuota tra i blocchi, tranne tra voci dello stesso elenco (già unite in `block`).
    if (lines.length) lines.push('');
    lines.push(...out);
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
