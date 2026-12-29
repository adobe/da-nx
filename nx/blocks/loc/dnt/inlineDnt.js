export function parseInlineRule({ pattern, action }) {
  if (action !== 'dnt-inline') return null;

  const expression = typeof pattern === 'string' && pattern.trim().match(/^between\((.*)\)$/);
  const delimiters = expression ? expression[1].split(',').map((part) => part.trim()) : [];
  const [open, close] = delimiters;
  if (delimiters.length !== 2 || !open || !close
    || (open !== close && (open.startsWith(close) || close.startsWith(open)))) {
    throw new Error(`Invalid dnt-inline rule "${pattern}": use between(open, close) with two nonempty, non-overlapping delimiters.`);
  }
  return { action, condition: 'between', open, close };
}

function findRanges(text, { open, close }) {
  const ranges = [];
  const starts = [];
  let cursor = 0;

  while (cursor < text.length) {
    if (text[cursor] === '\n' || text[cursor] === '\r') {
      starts.length = 0;
      cursor += 1;
    } else if (starts.length && text.startsWith(close, cursor)) {
      const start = starts.pop();
      cursor += close.length;
      ranges.push({ start, end: cursor });
    } else if (text.startsWith(open, cursor)) {
      starts.push(cursor);
      cursor += open.length;
    } else {
      cursor += 1;
    }
  }
  return ranges;
}

function findContentRanges(text, content) {
  const ranges = [];
  let start = text.indexOf(content);
  while (start !== -1) {
    ranges.push({ start, end: start + content.length });
    start = text.indexOf(content, start + content.length);
  }
  return ranges;
}

const byStartThenLongest = (a, b) => a.start - b.start || b.end - a.end;
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

const removeOverlaps = (ranges) => ranges.reduce((kept, range) => (
  kept.some((other) => overlaps(other, range)) ? kept : [...kept, range]
), []);

const mergeOverlaps = (ranges) => ranges.reduce((merged, range) => {
  const last = merged.at(-1);
  return last && overlaps(last, range)
    ? [...merged.slice(0, -1), { start: last.start, end: Math.max(last.end, range.end) }]
    : [...merged, range];
}, []);

export function addInlineDnt({ root, rules, contentRules = [] }) {
  if (!rules.length) return;

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement.closest('[translate="no"], [data-inner-html], .dnt-text, script, style, code')) {
      nodes.push(node);
    }
  }

  nodes.forEach((node) => {
    const text = node.textContent;
    const inlineRanges = rules.flatMap((rule) => findRanges(text, rule));
    if (!inlineRanges.length) return;

    // Content rules must be applied here; inline spans would split their text.
    const contentRanges = removeOverlaps(contentRules.filter(Boolean)
      .flatMap((content) => findContentRanges(text, content))
      .sort(byStartThenLongest));
    const ranges = mergeOverlaps([
      ...contentRanges,
      ...removeOverlaps(inlineRanges.sort(byStartThenLongest)),
    ].sort(byStartThenLongest));

    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    ranges.forEach(({ start, end }) => {
      fragment.append(doc.createTextNode(text.slice(cursor, start)));
      const span = doc.createElement('span');
      span.className = 'dnt-text';
      span.setAttribute('translate', 'no');
      span.textContent = text.slice(start, end);
      fragment.append(span);
      cursor = end;
    });
    fragment.append(doc.createTextNode(text.slice(cursor)));
    node.replaceWith(fragment);
  });
}
