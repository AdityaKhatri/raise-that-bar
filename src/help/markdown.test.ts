import { describe, expect, it } from 'vitest';
import { mediaKind, parseInline, parseMarkdown, safeUrl } from './markdown';

describe('help markdown', () => {
  it('parses headings, paragraphs and lists', () => {
    const md = '# Title\n\nOne line\nsame paragraph.\n\n- a\n- **b**\n  continued\n\n1. first\n2. second';
    expect(parseMarkdown(md)).toEqual([
      { t: 'h', level: 1, c: [{ t: 'text', v: 'Title' }] },
      { t: 'p', c: [{ t: 'text', v: 'One line same paragraph.' }] },
      { t: 'list', ordered: false, items: [[{ t: 'text', v: 'a' }], [{ t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' continued' }]] },
      { t: 'list', ordered: true, items: [[{ t: 'text', v: 'first' }], [{ t: 'text', v: 'second' }]] },
    ]);
  });

  it('parses do / dont / tip boxes with blocks inside, and leaves unknown ones as text', () => {
    const [box, other] = parseMarkdown(':::do\n- eat\n:::\n\n:::nope\n');
    expect(box).toEqual({ t: 'box', kind: 'do', c: [{ t: 'list', ordered: false, items: [[{ t: 'text', v: 'eat' }]] }] });
    expect(other).toEqual({ t: 'p', c: [{ t: 'text', v: ':::nope' }] });
  });

  it('media on its own line: image, video file or YouTube, with a caption', () => {
    const blocks = parseMarkdown('![Good](meal.jpg "A caption")\n\n![Clip](/help/clip.mp4)\n\n![YT](https://youtu.be/abcdefghijk)');
    expect(blocks).toEqual([
      { t: 'media', kind: 'image', src: 'meal.jpg', alt: 'Good', caption: 'A caption' },
      { t: 'media', kind: 'video', src: '/help/clip.mp4', alt: 'Clip', caption: '' },
      { t: 'media', kind: 'youtube', src: 'https://youtu.be/abcdefghijk', alt: 'YT', caption: '' },
    ]);
    expect(mediaKind('https://www.youtube.com/shorts/abcdefghijk')).toBe('youtube');
    expect(mediaKind('a.WEBM')).toBe('video');
  });

  it('inline: bold, italic, code, links, and unclosed markers stay text', () => {
    expect(parseInline('**b** *i* `c` [x](https://e.com) [t](help:meals) 2 * 3')).toEqual([
      { t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' ' },
      { t: 'em', c: [{ t: 'text', v: 'i' }] }, { t: 'text', v: ' ' },
      { t: 'code', v: 'c' }, { t: 'text', v: ' ' },
      { t: 'link', href: 'https://e.com', c: [{ t: 'text', v: 'x' }] }, { t: 'text', v: ' ' },
      { t: 'link', href: 'help:meals', c: [{ t: 'text', v: 't' }] }, { t: 'text', v: ' 2 * 3' },
    ]);
  });

  it('drops unsafe URLs: links keep their text, media is left out', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('data:text/html,x')).toBeNull();
    expect(safeUrl('//evil.com/x')).toBeNull();
    expect(safeUrl('/help/a.png')).toBe('/help/a.png');
    expect(parseInline('[click](javascript:alert(1))')).toEqual([{ t: 'text', v: 'click' }, { t: 'text', v: ')' }]);
    expect(parseMarkdown('![x](javascript:void)')).toEqual([]);
    const blocks = JSON.stringify(parseMarkdown('![x](javascript:alert(1)) and [y](data:text/html,1)'));
    expect(blocks).not.toContain('"link"');
    expect(blocks).not.toContain('"media"');
  });
});
