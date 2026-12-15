import type { ReactNode } from 'react';
import { parseMarkdown, youTubeId } from './markdown';
import type { Block, BoxKind, Inline } from './markdown';

const BOX_TITLE: Record<BoxKind, string> = { do: 'Do', dont: "Don't", tip: 'Tip' };

/**
 * Renders help Markdown (see markdown.ts). `assets` maps file names used in the
 * text to their bundled URLs; `onTopic` opens a `help:<topic>` link.
 */
export function HelpMarkdown({ source, assets = {}, onTopic }: {
  source: string;
  assets?: Record<string, string>;
  onTopic?: (topic: string) => void;
}) {
  const ctx = { assets, onTopic };
  return <div className="help-md">{parseMarkdown(source).map((b, i) => renderBlock(b, i, ctx))}</div>;
}

interface Ctx { assets: Record<string, string>; onTopic?: (topic: string) => void }

function renderBlock(b: Block, key: number, ctx: Ctx): ReactNode {
  switch (b.t) {
    case 'h': {
      const H = (`h${b.level + 1}`) as 'h2' | 'h3' | 'h4'; // the sheet's title is the page's h1/h2
      return <H key={key} className={`help-md__h${b.level}`}>{inlines(b.c, ctx)}</H>;
    }
    case 'p': return <p key={key}>{inlines(b.c, ctx)}</p>;
    case 'hr': return <hr key={key} />;
    case 'list': {
      const L = b.ordered ? 'ol' : 'ul';
      return <L key={key}>{b.items.map((it, j) => <li key={j}>{inlines(it, ctx)}</li>)}</L>;
    }
    case 'quote': return <blockquote key={key}>{b.c.map((c, j) => renderBlock(c, j, ctx))}</blockquote>;
    case 'box':
      return (
        <section key={key} className={`help-box help-box--${b.kind}`} aria-label={BOX_TITLE[b.kind]}>
          <span className="help-box__title">
            <span className="help-box__icon" aria-hidden="true">{b.kind === 'do' ? '✓' : b.kind === 'dont' ? '✕' : 'i'}</span>
            {BOX_TITLE[b.kind]}
          </span>
          {b.c.map((c, j) => renderBlock(c, j, ctx))}
        </section>
      );
    case 'media': {
      const src = ctx.assets[b.src] ?? b.src;
      const caption = b.caption && <figcaption>{b.caption}</figcaption>;
      if (b.kind === 'youtube') {
        return (
          <figure key={key} className="help-media help-media--video">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${youTubeId(src)}`}
              title={b.alt || b.caption || 'Video'}
              loading="lazy"
              allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
            {caption}
          </figure>
        );
      }
      if (b.kind === 'video') {
        return (
          <figure key={key} className="help-media">
            <video src={src} controls playsInline preload="metadata" aria-label={b.alt || b.caption || 'Video'} />
            {caption}
          </figure>
        );
      }
      return (
        <figure key={key} className="help-media">
          <img src={src} alt={b.alt} loading="lazy" />
          {caption}
        </figure>
      );
    }
  }
}

function inlines(list: Inline[], ctx: Ctx): ReactNode[] {
  return list.map((n, i) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'strong': return <strong key={i}>{inlines(n.c, ctx)}</strong>;
      case 'em': return <em key={i}>{inlines(n.c, ctx)}</em>;
      case 'code': return <code key={i}>{n.v}</code>;
      case 'link': {
        if (n.href.startsWith('help:')) {
          const topic = n.href.slice(5);
          return <button key={i} type="button" className="help-md__link" onClick={() => ctx.onTopic?.(topic)}>{inlines(n.c, ctx)}</button>;
        }
        const external = /^https?:/i.test(n.href);
        return (
          <a key={i} href={n.href} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
            {inlines(n.c, ctx)}
          </a>
        );
      }
    }
  });
}
