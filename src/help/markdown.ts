// A small Markdown subset for help pages, parsed to a tree that HelpMarkdown
// renders as React elements (never as HTML strings, so help text cannot inject
// markup). No dependency: the help pages need only this much.
//
// Blocks: # / ## / ### headings, paragraphs, - or 1. lists, > quotes, ---,
// media on a line of its own: ![alt](src "caption") — an image, a video file
// (.mp4 / .webm / .mov) or a YouTube link — and boxes:
//   :::do / :::dont / :::tip  …  :::
// Inline: **bold**, *italic*, `code`, [text](url). A link to `help:<topic>`
// opens that help topic.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] };

export type MediaKind = 'image' | 'video' | 'youtube';

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'list'; ordered: boolean; items: Inline[][] }
  | { t: 'quote'; c: Block[] }
  | { t: 'hr' }
  | { t: 'media'; kind: MediaKind; src: string; alt: string; caption: string }
  | { t: 'box'; kind: BoxKind; c: Block[] };

export type BoxKind = 'do' | 'dont' | 'tip';
const BOXES: readonly string[] = ['do', 'dont', 'tip'];

const MEDIA_LINE = /^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)$/;
const VIDEO_FILE = /\.(mp4|webm|mov)(\?.*)?$/i;
const YOUTUBE = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/;

/** Links and media may only point to http(s), the same site, or another help topic. */
export function safeUrl(url: string): string | null {
  const u = url.trim();
  if (/^https?:\/\//i.test(u) || /^help:[\w-]+$/.test(u) || /^mailto:[^\s]+$/i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) return null; // javascript:, data:, protocol-relative…
  return u;
}

export function youTubeId(src: string): string | null {
  return src.match(YOUTUBE)?.[1] ?? null;
}

export function mediaKind(src: string): MediaKind {
  if (youTubeId(src)) return 'youtube';
  return VIDEO_FILE.test(src) ? 'video' : 'image';
}

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'));
}

function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  const isBlank = (s: string) => s.trim() === '';

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (isBlank(line)) { i++; continue; }

    // :::kind … ::: box (no nesting)
    const box = trimmed.match(/^:::\s*(\w+)\s*$/);
    if (box && BOXES.includes(box[1])) {
      const body: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== ':::') body.push(lines[i++]);
      i++; // closing :::
      out.push({ t: 'box', kind: box[1] as BoxKind, c: parseBlocks(body) });
      continue;
    }

    const h = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      out.push({ t: 'h', level: h[1].length as 1 | 2 | 3, c: parseInline(h[2]) });
      i++;
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) { out.push({ t: 'hr' }); i++; continue; }

    const media = trimmed.match(MEDIA_LINE);
    if (media) {
      const src = safeUrl(media[2]);
      if (src) out.push({ t: 'media', kind: mediaKind(src), src, alt: media[1], caption: media[3] ?? '' });
      i++;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) body.push(lines[i++].trim().replace(/^>\s?/, ''));
      out.push({ t: 'quote', c: parseBlocks(body) });
      continue;
    }

    const bullet = /^\s*[-*]\s+/;
    const number = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || number.test(line)) {
      const ordered = number.test(line);
      const marker = ordered ? number : bullet;
      const items: string[] = [];
      while (i < lines.length && !isBlank(lines[i])) {
        if (marker.test(lines[i])) items.push(lines[i].replace(marker, ''));
        else if (items.length && /^\s+\S/.test(lines[i])) items[items.length - 1] += ' ' + lines[i].trim(); // continuation
        else break;
        i++;
      }
      out.push({ t: 'list', ordered, items: items.map(parseInline) });
      continue;
    }

    // Paragraph: until a blank line or the start of another block.
    // The first line always belongs to it (e.g. an unknown :::name), so parsing moves on.
    const para: string[] = [lines[i++].trim()];
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i])) para.push(lines[i++].trim());
    out.push({ t: 'p', c: parseInline(para.join(' ')) });
  }
  return out;
}

function startsBlock(line: string): boolean {
  const t = line.trim();
  return /^#{1,3}\s/.test(t) || t.startsWith('>') || /^:::/.test(t) || MEDIA_LINE.test(t)
    || /^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line) || /^(-{3,}|\*{3,})$/.test(t);
}

/** Inline markup. Unclosed markers stay as text. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = ''; } };
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^`([^`]+)`/))) {
      flush(); out.push({ t: 'code', v: m[1] }); i += m[0].length; continue;
    }
    if ((m = rest.match(/^\*\*(.+?)\*\*/))) {
      flush(); out.push({ t: 'strong', c: parseInline(m[1]) }); i += m[0].length; continue;
    }
    if ((m = rest.match(/^\*([^*\s][^*]*?)\*/)) || (m = rest.match(/^_([^_\s][^_]*?)_(?![\w])/))) {
      flush(); out.push({ t: 'em', c: parseInline(m[1]) }); i += m[0].length; continue;
    }
    if ((m = rest.match(/^\[([^\]]+)\]\(\s*([^\s)]+)\s*\)/))) {
      const href = safeUrl(m[2]);
      flush();
      if (href) out.push({ t: 'link', href, c: parseInline(m[1]) });
      else out.push(...parseInline(m[1]));
      i += m[0].length;
      continue;
    }
    text += src[i++];
  }
  flush();
  return out;
}
