import { describe, expect, it } from 'vitest';
import { READ_BLOCK_MARK, shouldVirtualizeRead, stripReadBlockMarks } from './read-virtualizer.js';

describe('read virtualizer helpers', () => {
  it('drops block marks from short documents', () => {
    const html = `${READ_BLOCK_MARK}<h1>A</h1>\n${READ_BLOCK_MARK}<p>B</p>\n`;
    expect(stripReadBlockMarks(html)).toBe('<h1>A</h1>\n<p>B</p>\n');
    expect(stripReadBlockMarks('<p>plain</p>')).toBe('<p>plain</p>');
  });

  it('windows only long marked documents', () => {
    const block = `${READ_BLOCK_MARK}<p>${'x'.repeat(1000)}</p>\n`;
    expect(shouldVirtualizeRead(block.repeat(400))).toBe(true);
    expect(shouldVirtualizeRead(block.repeat(10))).toBe(false);
    expect(shouldVirtualizeRead('<p>x</p>'.repeat(100_000))).toBe(false);
  });
});
