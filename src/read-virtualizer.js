/**
 * Windowed Read surface for long Markdown documents.
 *
 * The native renderer starts every top-level block with READ_BLOCK_MARK. Short
 * documents drop the marks and render as one HTML string. Long ones keep each
 * block as a string and mount only the blocks near the viewport, between two
 * spacers whose heights come from measured (cached) or estimated block heights.
 * The scroller therefore always sees the full document height.
 */

export const READ_BLOCK_MARK = '<!--rb-->';

const VIRTUALIZE_MIN_HTML_LENGTH = 300_000;
const VIRTUALIZE_MIN_BLOCKS = 200;
const DEFAULT_BLOCK_HEIGHT = 80;
const MIN_MARGIN = 900;
const LINE_ATTRIBUTE = /data-source-line="(\d+)"/;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function stripReadBlockMarks(html) {
  return html.includes(READ_BLOCK_MARK) ? html.split(READ_BLOCK_MARK).join('') : html;
}

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, dec, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? match;
    const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec, 10);
    try {
      return String.fromCodePoint(code);
    } catch {
      return match;
    }
  });
}

export function shouldVirtualizeRead(html) {
  if (html.length < VIRTUALIZE_MIN_HTML_LENGTH || !html.includes(READ_BLOCK_MARK)) return false;
  let count = 0;
  let from = 0;
  while (count < VIRTUALIZE_MIN_BLOCKS) {
    const idx = html.indexOf(READ_BLOCK_MARK, from);
    if (idx === -1) return false;
    count += 1;
    from = idx + READ_BLOCK_MARK.length;
  }
  return true;
}

/**
 * @param {object} options
 * @param {Window} options.window
 * @param {HTMLElement} options.content Read surface; its children become the window.
 * @param {HTMLElement} options.scroller Element that scrolls `content`.
 * @param {(fragment: DocumentFragment, index: number) => (() => void) | void} [options.onMount]
 *   Runs on a block's nodes before insertion; may return a disposer run on unmount.
 * @param {(nodes: Node[]) => void} [options.onMounted] Runs after nodes are inserted.
 */
export function createReadVirtualizer({ window, content, scroller, onMount, onMounted }) {
  const document = content.ownerDocument;
  const template = document.createElement('template');
  const topSpacer = document.createElement('div');
  const bottomSpacer = document.createElement('div');
  for (const spacer of [topSpacer, bottomSpacer]) {
    spacer.className = 'read-spacer';
    spacer.setAttribute('aria-hidden', 'true');
  }

  let blocks = [];
  let kinds = [];
  let heights = new Float64Array(0);
  let measuredSum = 0;
  let measuredCount = 0;
  let prefix = new Float64Array(1);
  let prefixDirty = true;
  let start = 0;
  let end = 0;
  let mountedBlocks = [];
  let frame = null;
  let disposed = false;
  let updating = false;
  let lastWidth = '';
  let resizeObserver = null;
  let scrollBound = false;
  let layoutTimer = null;
  const layoutListeners = new Set();
  const texts = new Map();
  const lines = new Map();
  let generation = 0;

  const estimate = () => (measuredCount > 0 ? measuredSum / measuredCount : DEFAULT_BLOCK_HEIGHT);
  const heightAt = (index) => (Number.isNaN(heights[index]) ? estimate() : heights[index]);

  const buildPrefix = () => {
    if (!prefixDirty) return;
    const guess = estimate();
    if (prefix.length !== blocks.length + 1) {
      prefix = new Float64Array(blocks.length + 1);
    }
    for (let index = 0; index < blocks.length; index += 1) {
      prefix[index + 1] = prefix[index] + (Number.isNaN(heights[index]) ? guess : heights[index]);
    }
    prefixDirty = false;
  };

  const setHeight = (index, value) => {
    const previous = heights[index];
    if (!Number.isNaN(previous)) {
      if (Math.abs(previous - value) < 0.25) return;
      measuredSum -= previous;
      measuredCount -= 1;
    }
    heights[index] = value;
    measuredSum += value;
    measuredCount += 1;
    prefixDirty = true;
  };

  const notifyLayout = () => {
    if (layoutListeners.size === 0) return;
    window.clearTimeout(layoutTimer);
    layoutTimer = window.setTimeout(() => layoutListeners.forEach((listener) => listener()), 300);
  };

  /** First block index whose bottom edge is below `offset` (document offsets from the first block). */
  const indexAt = (offset) => {
    buildPrefix();
    let low = 0;
    let high = blocks.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (prefix[middle + 1] <= offset) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  const origin = () => (
    topSpacer.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  );

  const markerOf = (nodes) => nodes[0];

  const measureMounted = () => {
    if (mountedBlocks.length === 0) return;
    const tops = mountedBlocks.map((nodes) => markerOf(nodes).getBoundingClientRect().top);
    tops.push(bottomSpacer.getBoundingClientRect().top);
    for (let offset = 0; offset < mountedBlocks.length; offset += 1) {
      const height = tops[offset + 1] - tops[offset];
      if (Number.isFinite(height) && height >= 0) setHeight(start + offset, height);
    }
  };

  const applySpacers = () => {
    buildPrefix();
    topSpacer.style.height = `${prefix[start]}px`;
    bottomSpacer.style.height = `${prefix[blocks.length] - prefix[end]}px`;
  };

  const dropEntries = (entries) => {
    for (const entry of entries) {
      entry.dispose?.();
      entry.forEach((node) => node.remove());
    }
  };

  const createBlock = (index) => {
    const marker = document.createElement('span');
    marker.className = 'read-block-start';
    marker.setAttribute('aria-hidden', 'true');
    template.innerHTML = blocks[index];
    const fragment = template.content;
    const dispose = onMount?.(fragment, index);
    const nodes = [marker, ...fragment.childNodes];
    const entry = nodes;
    entry.dispose = dispose;
    const holder = document.createDocumentFragment();
    nodes.forEach((node) => holder.append(node));
    entry.fragment = holder;
    return entry;
  };

  const mount = (from, to, before) => {
    const entries = [];
    const holder = document.createDocumentFragment();
    for (let index = from; index < to; index += 1) {
      const entry = createBlock(index);
      holder.append(entry.fragment);
      entries.push(entry);
    }
    content.insertBefore(holder, before);
    return entries;
  };

  const referenceTop = () => {
    const scrollerTop = scroller.getBoundingClientRect().top;
    for (const entry of mountedBlocks) {
      const rect = markerOf(entry).getBoundingClientRect();
      if (rect.top >= scrollerTop - 1) return { marker: markerOf(entry), top: rect.top };
    }
    return null;
  };

  const keepReference = (reference) => {
    if (!reference?.marker.isConnected) return;
    const delta = reference.marker.getBoundingClientRect().top - reference.top;
    if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
  };

  const retarget = (nextStart, nextEnd, { measured = false } = {}) => {
    const reference = referenceTop();
    if (!measured) measureMounted();
    let added;
    const keptStart = Math.max(start, nextStart);
    const keptEnd = Math.min(end, nextEnd);
    if (keptStart >= keptEnd) {
      dropEntries(mountedBlocks);
      mountedBlocks = mount(nextStart, nextEnd, bottomSpacer);
      added = mountedBlocks;
    } else {
      dropEntries(mountedBlocks.slice(0, keptStart - start));
      dropEntries(mountedBlocks.slice(keptEnd - start));
      const kept = mountedBlocks.slice(keptStart - start, keptEnd - start);
      const head = mount(nextStart, keptStart, markerOf(kept[0]));
      const tail = mount(keptEnd, nextEnd, bottomSpacer);
      mountedBlocks = [...head, ...kept, ...tail];
      added = [...head, ...tail];
    }
    start = nextStart;
    end = nextEnd;
    applySpacers();
    keepReference(reference);
    onMounted?.(added.flat());
    notifyLayout();
  };

  const update = ({ force = false } = {}) => {
    if (disposed || blocks.length === 0 || updating || content.getClientRects().length === 0) return;
    updating = true;
    try {
      const width = `${content.clientWidth}|${window.getComputedStyle(content).fontSize}`;
      if (lastWidth !== width) {
        if (lastWidth !== '') {
          heights.fill(Number.NaN);
          measuredSum = 0;
          measuredCount = 0;
          prefixDirty = true;
        }
        lastWidth = width;
      }
      const reference = referenceTop();
      measureMounted();
      applySpacers();
      keepReference(reference);
      const viewHeight = scroller.clientHeight || 800;
      const margin = Math.max(MIN_MARGIN, viewHeight * 1.5);
      const viewTop = scroller.scrollTop - origin();
      const wantStart = indexAt(viewTop - margin);
      const wantEnd = Math.min(blocks.length, indexAt(viewTop + viewHeight + margin) + 1);
      const innerStart = indexAt(viewTop - margin / 2);
      const innerEnd = Math.min(blocks.length, indexAt(viewTop + viewHeight + margin / 2) + 1);
      const covered = end > start && start <= innerStart && end >= innerEnd;
      if (force || !covered) retarget(wantStart, wantEnd, { measured: true });
      else notifyLayout();
    } finally {
      updating = false;
    }
  };

  const schedule = () => {
    if (frame !== null || disposed) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      update();
    });
  };

  const textOf = (index) => {
    let text = texts.get(index);
    if (text === undefined) {
      text = decodeEntities(
        blocks[index]
          .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, '')
          .replace(/<\/(?:p|div|li|pre|h[1-6]|td|th)>/gi, '\n')
          .replace(/<[^>]*>/g, ''),
      ).replace(/\n$/, '');
      texts.set(index, text);
    }
    return text;
  };

  const blockElements = (index) => {
    if (index < start || index >= end) return [];
    return mountedBlocks[index - start].slice(1);
  };

  const reveal = (index, { align = 'start', offset = 0 } = {}) => {
    const target = Math.max(0, Math.min(blocks.length - 1, index));
    buildPrefix();
    const viewHeight = scroller.clientHeight || 0;
    const top = origin() + prefix[target] + offset;
    scroller.scrollTop = align === 'center'
      ? Math.max(0, top - viewHeight / 2)
      : Math.max(0, top);
    update({ force: true });
    for (let pass = 0; pass < 2; pass += 1) {
      measureMounted();
      buildPrefix();
      scroller.scrollTop = align === 'center'
        ? Math.max(0, origin() + prefix[target] + offset - viewHeight / 2)
        : Math.max(0, origin() + prefix[target] + offset);
      update({ force: true });
    }
    return blockElements(target);
  };

  const load = (html) => {
    dropEntries(mountedBlocks);
    mountedBlocks = [];
    if (scrollBound) {
      scroller.removeEventListener('scroll', schedule);
      scrollBound = false;
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    const parts = html.split(READ_BLOCK_MARK);
    if (parts[0] === '') parts.shift();
    blocks = parts;
    kinds = [];
    heights = new Float64Array(blocks.length).fill(Number.NaN);
    measuredSum = 0;
    measuredCount = 0;
    prefixDirty = true;
    texts.clear();
    lines.clear();
    start = 0;
    end = 0;
    generation += 1;
    content.replaceChildren(topSpacer, bottomSpacer);
    lastWidth = '';
    update({ force: true });
    scroller.addEventListener('scroll', schedule, { passive: true });
    scrollBound = true;
    if (typeof window.ResizeObserver === 'function') {
      resizeObserver = new window.ResizeObserver(() => schedule());
      resizeObserver.observe(content);
    }
  };

  const api = {
    load,
    update,
    get generation() { return generation; },
    reveal,
    get blockCount() { return blocks.length; },
    blockText: textOf,
    blockElements,
    isMounted: (index) => index >= start && index < end,
    findBlockById(id) {
      const needle = `id="${id.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
      return blocks.findIndex((block) => block.includes(needle));
    },
    blockLine(index) {
      if (!lines.has(index)) {
        const match = LINE_ATTRIBUTE.exec(blocks[index]);
        lines.set(index, match ? Number.parseInt(match[1], 10) : null);
      }
      return lines.get(index);
    },
    /** Source-line anchors for every block, as offsets from `reference`'s top edge. */
    lineAnchors(reference) {
      buildPrefix();
      const base = topSpacer.getBoundingClientRect().top - reference.getBoundingClientRect().top;
      const anchors = [];
      for (let index = 0; index < blocks.length; index += 1) {
        const line = api.blockLine(index);
        if (line) anchors.push({ line, top: base + prefix[index], height: heightAt(index) });
      }
      return anchors;
    },
    /** Block heights for a minimap, merged into at most `maxBars` runs. */
    blockHeights(maxBars = 1500) {
      if (kinds.length !== blocks.length) {
        kinds = blocks.map((block) => (
          /^\s*(?:<[^>]*>)*<h[1-6]\b/.test(block)
            ? 'heading'
            : /^\s*(?:<[^>]*>)*<pre\b/.test(block)
              ? 'code'
              : 'text'
        ));
      }
      const size = Math.max(1, Math.ceil(blocks.length / maxBars));
      const bars = [];
      for (let from = 0; from < blocks.length; from += size) {
        let height = 0;
        let kind = 'text';
        for (let index = from; index < Math.min(blocks.length, from + size); index += 1) {
          height += heightAt(index);
          const entryKind = kinds[index];
          if (entryKind === 'heading') kind = 'heading';
          else if (kind === 'text' && entryKind === 'code') kind = 'code';
        }
        bars.push({ height, kind });
      }
      return bars;
    },
    updateTaskCheckbox(sourceLine, checked) {
      if (!Number.isFinite(sourceLine)) return false;
      const needle = `data-source-line="${sourceLine}"`;
      const blockIndex = blocks.findIndex((block) => block.includes('type="checkbox"') && block.includes(needle));
      if (blockIndex < 0) return false;
      const pattern = new RegExp(`(<input\\b[^>]*${needle}[^>]*>)`, 'i');
      const updated = blocks[blockIndex].replace(pattern, (tag) => {
        const cleaned = tag
          .replace(/\s+checked(?=(?:\s|>))/i, '')
          .replace(/\s+aria-label="[^"]*"/i, ` aria-label="${checked ? 'Mark task incomplete' : 'Mark task complete'}"`);
        return checked ? cleaned.replace(/>$/, ' checked>') : cleaned;
      });
      if (updated === blocks[blockIndex]) return false;
      blocks[blockIndex] = updated;
      texts.delete(blockIndex);
      return true;
    },
    onLayoutChange(listener) {
      layoutListeners.add(listener);
      return () => layoutListeners.delete(listener);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scroller.removeEventListener('scroll', schedule);
      scrollBound = false;
      resizeObserver?.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.clearTimeout(layoutTimer);
      dropEntries(mountedBlocks);
      mountedBlocks = [];
      blocks = [];
      kinds = [];
      layoutListeners.clear();
    },
  };

  return Object.freeze(api);
}
