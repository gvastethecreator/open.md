import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { createDocumentFind, findTextMatches } from './document-find.js';

describe('document find', () => {
  it('finds literal case-insensitive text with exact Unicode offsets', () => {
    expect(findTextMatches('A [b]. a [B].', '[b].')).toEqual([{ start: 2, end: 6 }, { start: 9, end: 13 }]);
    expect(findTextMatches('😀 Écho éCHO', 'écho')).toEqual([{ start: 3, end: 7 }, { start: 8, end: 12 }]);
    expect(findTextMatches('unchanged', '')).toEqual([]);
    expect(findTextMatches('unchanged', 'missing')).toEqual([]);
  });

  it('works without CSS.highlights, formats singular/zero status, opens details, and supports F3', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
      <div id="scroller">
        <main id="surface"><details><summary>Item</summary><p>alpha</p></details></main>
      </div>
      <div id="panel" hidden>
        <input type="text">
        <span role="status"></span>
        <button data-find-action="previous"></button>
        <button data-find-action="next"></button>
        <button data-find-action="close"></button>
      </div>
    </body></html>`);
    const panel = dom.window.document.querySelector('#panel');
    const scroller = dom.window.document.querySelector('#scroller');
    const surface = dom.window.document.querySelector('#surface');
    const details = dom.window.document.querySelector('details');
    const input = panel.querySelector('input');
    const status = panel.querySelector('[role="status"]');

    const find = createDocumentFind({
      window: dom.window,
      panel,
      scroller,
      observeRoot: surface,
      getSurface: () => surface,
    });
    find.open();
    input.value = 'missing';
    input.dispatchEvent(new dom.window.Event('input'));
    expect(status.textContent).toBe('No matches');

    input.value = 'alpha';
    input.dispatchEvent(new dom.window.Event('input'));
    expect(status.textContent).toBe('1 of 1 match');
    expect(details.open).toBe(true);

    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'F3', bubbles: true }));
    expect(status.textContent).toBe('1 of 1 match');
    find.dispose();
  });
});
