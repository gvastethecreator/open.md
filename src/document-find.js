export function findTextMatches(text, query) {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  return [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
}

export function createDocumentFind({ window, panel, scroller, getSurface, observeRoot }) {
  const document = panel.ownerDocument;
  const input = panel.querySelector('input');
  const status = panel.querySelector('[role="status"]');
  let matches = [];
  let textNodes = [];
  let activeRange = null;
  let index = -1;
  let previousFocus = null;
  let timer = null;
  let virtual = null;
  let virtualCache = null;

  const supportsHighlightApi = () => Boolean(
    window.CSS?.highlights && typeof window.Highlight === 'function',
  );

  const clearHighlights = () => {
    if (!supportsHighlightApi()) return;
    window.CSS.highlights.delete('document-find-matches');
    window.CSS.highlights.delete('document-find-current');
  };

  const createMatchRange = (entries, match) => {
    const first = match && entries.find((entry) => entry.end > match.start);
    const last = match && entries.find((entry) => entry.end >= match.end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(first.node, match.start - first.start);
    range.setEnd(last.node, match.end - last.start);
    return range;
  };

  const walkText = (roots) => {
    const nodes = [];
    let text = '';
    let lastBlock = null;
    const add = (node) => {
      const parent = node.parentElement;
      if (parent?.closest('button, select, script, style, [hidden], .hidden, [aria-hidden="true"]')) return;
      const block = parent?.closest('p, div, li, pre, h1, h2, h3, h4, h5, h6, td, th') ?? null;
      if (lastBlock && block !== lastBlock) text += '\n';
      lastBlock = block;
      nodes.push({ node, start: text.length, end: text.length + node.data.length });
      text += node.data;
    };
    for (const root of roots) {
      if (root.nodeType === 3) {
        add(root);
        continue;
      }
      if (root.nodeType !== 1) continue;
      const walker = document.createTreeWalker(root, window.NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) add(node);
    }
    return { nodes, text };
  };

  // Windowed Read keeps most blocks as strings: match over their text, then locate the
  // n-th match inside the mounted block when it is shown.
  const windowedMatches = (source) => {
    const key = `${source.generation}:${input.value}`;
    if (virtualCache?.key !== key) {
      const found = [];
      if (input.value) {
        for (let block = 0; block < source.blockCount; block += 1) {
          findTextMatches(source.blockText(block), input.value)
            .forEach((_, nth) => found.push({ block, nth }));
        }
      }
      virtualCache = { key, found };
    }
    return virtualCache.found;
  };

  const collect = () => {
    const surface = getSurface();
    virtual = surface?.readVirtual || null;
    if (!surface) return { nodes: [], matches: [] };
    if (virtual) return { nodes: [], matches: windowedMatches(virtual) };
    const { nodes, text } = walkText([surface]);
    return { nodes, matches: findTextMatches(text, input.value) };
  };

  const revealCollapsedAncestors = (range) => {
    let ancestor = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    while (ancestor && ancestor !== scroller) {
      if (ancestor.tagName === 'DETAILS') ancestor.open = true;
      ancestor = ancestor.parentElement;
    }
  };

  const highlightVisibleMatches = () => {
    if (!supportsHighlightApi() || matches.length === 0) return;
    const ranges = [];
    if (virtual) {
      const seenBlocks = new Map();
      for (const item of matches) {
        if (!virtual.isMounted(item.block)) continue;
        let local = seenBlocks.get(item.block);
        if (!local) {
          const walked = walkText(virtual.blockElements(item.block));
          local = {
            nodes: walked.nodes,
            found: findTextMatches(walked.text, input.value),
          };
          seenBlocks.set(item.block, local);
        }
        const candidate = local.found[Math.min(item.nth, local.found.length - 1)];
        const range = createMatchRange(local.nodes, candidate);
        if (range) ranges.push(range);
        if (ranges.length >= 1000) break;
      }
    } else {
      for (const item of matches.slice(0, 1000)) {
        const range = createMatchRange(textNodes, item);
        if (range) ranges.push(range);
      }
    }
    if (ranges.length > 0) {
      window.CSS.highlights.set('document-find-matches', new window.Highlight(...ranges));
    }
  };

  const show = (scroll = false) => {
    clearHighlights();
    activeRange = null;
    if (index >= 0) {
      let match = matches[index];
      let entries = textNodes;
      if (virtual) {
        if (!virtual.isMounted(match.block) && scroll) virtual.reveal(match.block, { align: 'center' });
        const local = virtual.isMounted(match.block)
          ? walkText(virtual.blockElements(match.block))
          : null;
        const found = local ? findTextMatches(local.text, input.value) : [];
        entries = local?.nodes || [];
        match = found[Math.min(match.nth, found.length - 1)];
      }
      highlightVisibleMatches();
      activeRange = createMatchRange(entries, match);
      if (activeRange) {
        revealCollapsedAncestors(activeRange);
        if (supportsHighlightApi()) {
          window.CSS.highlights.set('document-find-current', new window.Highlight(activeRange));
        }
      }
      if (scroll && activeRange && scroller && typeof activeRange.getBoundingClientRect === 'function') {
        const matchRect = activeRange.getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        scroller.scrollTop += matchRect.top - viewport.top - (scroller.clientHeight - matchRect.height) / 2;
      }
    } else if (matches.length > 0) {
      highlightVisibleMatches();
    }

    if (!input.value) status.textContent = 'Type to find';
    else if (matches.length === 0) status.textContent = 'No matches';
    else if (matches.length === 1) status.textContent = '1 of 1 match';
    else status.textContent = `${index + 1} of ${matches.length} matches`;
  };

  const updateMatches = () => {
    const result = collect();
    matches = result.matches;
    textNodes = result.nodes;
    index = matches.length ? Math.min(Math.max(0, index), matches.length - 1) : -1;
  };

  const refresh = ({ scroll = false } = {}) => {
    if (panel.hidden) return;
    if (!getSurface()) {
      close();
      return;
    }
    updateMatches();
    show(scroll);
  };
  const move = (direction) => {
    updateMatches();
    if (matches.length) index = (index + direction + matches.length) % matches.length;
    show(true);
  };
  const close = () => {
    if (panel.hidden) return;
    observer.disconnect();
    window.clearTimeout(timer);
    panel.hidden = true;
    clearHighlights();
    const surface = getSurface();
    const editor = activeRange?.startContainer.parentElement?.closest('[contenteditable="true"]');
    if (editor?.isConnected && surface?.contains(editor)) {
      editor.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(activeRange);
    } else if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    else surface?.focus({ preventScroll: true });
  };
  const onInput = () => {
    index = 0;
    refresh({ scroll: true });
  };
  const onKey = (event) => {
    if (panel.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    } else if (event.key === 'F3') {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Enter' && panel.contains(event.target)) {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    }
  };
  const onClick = (event) => {
    const action = event.target.closest('[data-find-action]')?.dataset.findAction;
    if (action === 'close') close();
    else if (action) move(action === 'previous' ? -1 : 1);
  };
  const observer = new window.MutationObserver(() => {
    if (panel.hidden) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => refresh(), 100);
  });
  input.addEventListener('input', onInput);
  window.addEventListener('keydown', onKey);
  panel.addEventListener('click', onClick);

  return {
    open() {
      if (!getSurface()) return;
      if (panel.hidden) previousFocus = document.activeElement;
      panel.hidden = false;
      if (observeRoot) {
        observer.observe(observeRoot, { childList: true, characterData: true, subtree: true });
      }
      input.focus();
      input.select();
      refresh();
    },
    refresh,
    close,
    dispose() {
      observer.disconnect();
      window.clearTimeout(timer);
      close();
      input.removeEventListener('input', onInput);
      window.removeEventListener('keydown', onKey);
      panel.removeEventListener('click', onClick);
    },
  };
}
