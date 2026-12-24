import { Fragment, type ReactNode } from 'react';
import type { PMNode } from '../lib/types';
import { Inline } from './BlockView';
import { sketchSrc } from '../lib/media';

/** Documento Tiptap completo in sola lettura (anteprima e stampa). */
export function DocView({ doc, className }: { doc: PMNode; className?: string }) {
  return <div className={className}>{renderChildren(doc)}</div>;
}

function renderChildren(node: PMNode): ReactNode {
  return (node.content ?? []).map((child, i) => <Fragment key={i}>{renderNode(child)}</Fragment>);
}

function inlineChildren(node: PMNode): ReactNode {
  return (node.content ?? []).map((n, i) => <Inline key={i} node={n} />);
}

function renderNode(node: PMNode): ReactNode {
  switch (node.type) {
    case 'paragraph':
      return node.content?.length ? <p>{inlineChildren(node)}</p> : <p className="doc-empty" aria-hidden>{'\u00a0'}</p>;
    case 'heading': {
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1));
      const Tag = `h${level}` as 'h1' | 'h2' | 'h3';
      return <Tag>{inlineChildren(node)}</Tag>;
    }
    case 'bulletList':
      return <ul>{renderChildren(node)}</ul>;
    case 'orderedList':
      return <ol start={Number(node.attrs?.start) || 1}>{renderChildren(node)}</ol>;
    case 'listItem':
      return <li>{renderChildren(node)}</li>;
    case 'taskList':
      return <ul className="doc-tasks">{renderChildren(node)}</ul>;
    case 'taskItem': {
      const checked = Boolean(node.attrs?.checked);
      return (
        <li className={checked ? 'is-done' : undefined}>
          <span className="doc-box" aria-label={checked ? 'Completata' : 'Da fare'}>{checked ? '✓' : ''}</span>
          <div>{renderChildren(node)}</div>
        </li>
      );
    }
    case 'blockquote':
      return <blockquote>{renderChildren(node)}</blockquote>;
    case 'codeBlock':
      return <pre>{inlineChildren(node)}</pre>;
    case 'sketch':
      return typeof node.attrs?.sketchId === 'string' ? (
        <div className="doc-sketch">
          <img src={sketchSrc(node.attrs.sketchId, node.attrs.v)} alt="Schizzo" />
        </div>
      ) : null;
    case 'horizontalRule':
      return <hr />;
    case 'hardBreak':
      return <br />;
    case 'text':
      return <Inline node={node} />;
    default:
      return node.content ? renderChildren(node) : null;
  }
}
