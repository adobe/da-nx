import {
  DA_METADATA_SELECTOR, LOC_IMAGES_KEY, findMetadataRow, parseSelections,
} from './imageSelections.js';
import { LOC_VIDEOS_KEY } from './videoSelections.js';
import { checkSite } from '../../utils/source.js';
import { VALUE_SELECTOR } from '../../dnt/structuredContent.js';

// Data attribute stashing a marked <img>'s original absolute src before it gets relativized
// below - collectMultimodalImageUrls/rewriteContentDaLiveImageUrls (multimodalApi.js) read
// it back so a marked image's real href survives regardless of DNT's own rewriting.
export const LOC_SRC_ATTR = 'data-loc-src';

let globalDntConfig;
const ALT_TEXT_PLACEHOLDER = '*alt-placeholder*';

const isAemHost = (hostname) => /\.(aem|hlx)\.(page|live)$/.test(hostname);

const getHtmlSelector = (blockscope, blockConfig) => {
  const getChildSelector = (indexStr) => {
    if (indexStr === '*' || Number.isNaN(indexStr)) {
      return ' > div';
    }
    const index = Number(indexStr);
    return index > 0 ? ` > div:nth-child(${index})` : ` > div:nth-last-child(${Math.abs(index)})`;
  };

  if (blockscope === 'noblock') {
    return 'body > div';
  }
  const blockSelector = `.${blockscope.toLowerCase().replace(/\s+/g, ' ').trim().replaceAll(' ', '-')}`;
  const column = blockConfig.column.trim();
  const row = blockConfig.row.trim();
  if (column === '*' && row === '*') {
    return blockSelector;
  }
  const rowSelector = getChildSelector(row);
  const columnSelector = getChildSelector(column);
  return `${blockSelector}${rowSelector}${columnSelector}`;
};

const extractPattern = (rule) => {
  const { pattern } = rule;
  let condition = 'exists';
  let match = '*';
  if (pattern && pattern.length > 0) {
    if (pattern !== '*' && pattern.includes('(') && pattern.includes(')')) {
      condition = pattern.substring(0, pattern.indexOf('(')).trim();
      match = (pattern.substring(pattern.indexOf('(') + 1, pattern.indexOf(')')).split('||')).map((item) => item.trim().toLowerCase());
    }
  }
  return { condition, match };
};

const parseDntConfig = (config, reset = false) => {
  if (globalDntConfig && !reset) return globalDntConfig;
  const dntConfig = new Map();

  // Docx Rule Set
  dntConfig.set('docRules', new Map());
  const docRules = dntConfig.get('docRules');

  // Iterate through config doc rules
  config['dnt-doc-rules']?.data.forEach((blockRule) => {
    const blockScopeArray = blockRule.block_scope.split(',');
    blockScopeArray.forEach((blockScope) => {
      const selector = getHtmlSelector(blockScope.trim(), blockRule);
      const patternInfo = extractPattern(blockRule);
      const blockConfig = { ...patternInfo, action: blockRule.action };
      if (docRules.has(selector)) {
        docRules.get(selector).push(blockConfig);
      } else {
        docRules.set(selector, [blockConfig]);
      }
    });
  });

  // Docx Content Set
  dntConfig.set('contentRules', []);

  const docContent = dntConfig.get('contentRules');

  config['dnt-content-rules']?.data.forEach((contentRule) => {
    docContent.push(contentRule.content);
  });

  // Sheet Rule Set
  dntConfig.set('sheetRules', []);
  const sheetRules = dntConfig.get('sheetRules');
  config['dnt-sheet-rules']?.data.forEach((sheetRule) => {
    if (Object.keys(sheetRule).length > 0) {
      sheetRules.push(sheetRule.action === 'dnt-inline' ? sheetRule : extractPattern(sheetRule));
    }
  });

  globalDntConfig = dntConfig;
  return globalDntConfig;
};

function removeDntAttributes(document) {
  const dntEls = document.querySelectorAll('[translate="no"]');
  dntEls.forEach((el) => { el.removeAttribute('translate'); });
}

const setDntAttribute = (el) => {
  el.setAttribute('translate', 'no');
};

const addDntAttribute = (selector, operations, document) => {
  document.querySelectorAll(selector).forEach((element) => {
    operations.forEach((operation) => {
      const dntElement = operation.action === 'dnt-row' ? element.parentNode : element;
      if (operation.condition === 'exists') {
        setDntAttribute(dntElement);
      } else {
        const matchTexts = operation.match;
        const elementText = element.textContent.trim().toLowerCase();
        if (
          (operation.condition === 'except' && !matchTexts.includes(elementText))
          || (operation.condition === 'equals' && matchTexts.includes(elementText))
          || (operation.condition === 'contains' && matchTexts.some((matchText) => elementText.includes(matchText)))
          || (operation.condition === 'beginsWith' && matchTexts.some((matchText) => elementText.startsWith(matchText)))
          || (operation.condition === 'has' && matchTexts.every((matchText) => element.querySelector(matchText)))
        ) {
          setDntAttribute(dntElement);
        }
      }
    });
  });
};

const addDntWrapper = (node, dntContent) => {
  node.innerHTML = node.innerHTML.replaceAll(dntContent, `<span translate="no" class="dnt-text">${dntContent}</span>`);
};

const findAndAddDntWrapper = (document, dntContent) => {
  const contentMatches = document.evaluate(`//text()[contains(., "${dntContent}")]/..`, document, null, 0, null);
  // eslint-disable-next-line no-underscore-dangle
  contentMatches?._value?.nodes.forEach((node) => {
    addDntWrapper(node, dntContent);
  });
};

const processAltText = (document) => {
  const hasPipe = (text) => text && text.includes('|');
  const hasUrl = (text) => text && ['http://', 'https://'].some((matchText) => text.startsWith(matchText));
  const getAltTextDntInfo = (text) => {
    const textHasUrl = hasUrl(text);
    const textHasPipe = hasPipe(text);
    if (textHasUrl && !textHasPipe) {
      return { alt: null, dnt: text };
    }
    if (textHasUrl && textHasPipe) {
      const urlAndAltText = text.split('|');
      if (urlAndAltText.length >= 2) {
        const altText = urlAndAltText[1].trim();
        const altPlaceholder = urlAndAltText[1].replace(altText, ALT_TEXT_PLACEHOLDER);
        const suffix = urlAndAltText.length > 2 ? `|${urlAndAltText.slice(2, urlAndAltText.length).join('|')}` : '';
        return { alt: altText, dnt: `${urlAndAltText[0]}|${altPlaceholder}${suffix}` };
      }
    }
    return { alt: text, dnt: null };
  };

  document.querySelectorAll('a').forEach((element) => {
    if (element.dataset.editAs === 'image') {
      const text = element.textContent;

      const span = document.createElement('span');
      span.setAttribute('translate', 'no');
      span.className = 'dnt-text';
      span.textContent = text;
      element.replaceChildren(span);
      return;
    }

    const elementText = element.textContent;
    const { alt, dnt } = getAltTextDntInfo(element.textContent);
    if (dnt) {
      if (alt) {
        addDntWrapper(element, elementText.substring(0, dnt.indexOf(ALT_TEXT_PLACEHOLDER)));
        const altTextSuffix = elementText.substring(dnt.indexOf(ALT_TEXT_PLACEHOLDER) + alt.length);
        if (altTextSuffix) {
          addDntWrapper(element, altTextSuffix);
        }
      } else setDntAttribute(element);
    }
  });

  document.querySelectorAll('img').forEach((img) => {
    const { alt, dnt } = getAltTextDntInfo(img.getAttribute('alt'));
    if (dnt) {
      img.setAttribute('dnt-alt-content', dnt);
      if (alt) img.setAttribute('alt', alt);
      else img.removeAttribute('alt');
    }
  });
};

function makeHrefsRelative(document) {
  const els = document.querySelectorAll(`[href^="https://main--"]:not(${VALUE_SELECTOR} *)`);
  els.forEach((el) => {
    const url = new URL(el.href);
    el.href = `${url.pathname}${url.search}${url.hash}`;
  });
}

function makeUrlRelative(originalSrc) {
  try {
    const url = new URL(originalSrc);
    return isAemHost(url.hostname) && !url.search ? `.${url.pathname}${url.hash}` : null;
  } catch (e) {
    return null;
  }
}

// markedHrefs: only <img> (not <source> - neither collectMultimodalImageUrls nor
// rewriteContentDaLiveImageUrls look at <source>) gets LOC_SRC_ATTR, and only when marked -
// that's the sole case where losing the absolute src here would silently drop translation.
function makeImagesRelative(document, markedHrefs) {
  const els = document.querySelectorAll(`img[src*="media_"]:not(${VALUE_SELECTOR} *), source[srcset*="media_"]:not(${VALUE_SELECTOR} *)`);
  els.forEach((el) => {
    if (el.nodeName === 'IMG') {
      const relativeSrc = makeUrlRelative(el.src);
      if (relativeSrc) {
        if (markedHrefs?.has(el.src)) el.setAttribute(LOC_SRC_ATTR, el.src);
        el.setAttribute('src', relativeSrc);
      }
    } else {
      const relativeSrc = makeUrlRelative(el.srcset);
      if (relativeSrc) el.setAttribute('srcset', relativeSrc);
    }
  });
}

function makeIconSpans(html) {
  // Regex to match icon segments in text, but NOT inside any HTML attribute values
  const iconRegex = /(?<!\w)(?<!="[^"]*):([a-zA-Z0-9-]+?):/gm;

  return html.replace(iconRegex, (_, iconName) => `<span class="icon icon-${iconName}"></span>`);
}

const addDntInfoToHtml = (html) => {
  const parser = new DOMParser();
  const document = parser.parseFromString(html, 'text/html');

  makeImagesRelative(document, parseSelections(document));
  makeHrefsRelative(document);

  // Match existing content sent to GLaaS
  document.querySelector('header')?.remove();
  document.querySelector('footer')?.remove();
  document.querySelectorAll(DA_METADATA_SELECTOR).forEach(setDntAttribute);

  globalDntConfig.get('docRules').forEach((operations, selector) => {
    const newSelector = selector.startsWith('.* >') ? selector.replace('.* >', 'div[class] >') : selector;
    addDntAttribute(newSelector, operations, document);
  });
  globalDntConfig.get('contentRules').forEach((content) => {
    findAndAddDntWrapper(document, content);
  });

  processAltText(document);
  return document.documentElement.outerHTML;
};

const unwrapDntContent = (document) => {
  document.querySelectorAll('.dnt-text').forEach((dntSpan) => {
    const spanParent = dntSpan.parentNode;
    const textBefore = document.createTextNode(dntSpan.textContent);
    const textAfter = document.createTextNode('');

    spanParent.replaceChild(textAfter, dntSpan);
    spanParent.insertBefore(textBefore, textAfter);
    spanParent.normalize();
  });
};

const resetAltText = (document) => {
  document.querySelectorAll('img[dnt-alt-content]').forEach((img) => {
    img.setAttribute('alt', `${img.getAttribute('dnt-alt-content').replace(ALT_TEXT_PLACEHOLDER, img.getAttribute('alt'))}`);
    img.removeAttribute('dnt-alt-content');
  });
};

function resetIcons(doc) {
  const icons = doc.querySelectorAll(`span.icon:not(${VALUE_SELECTOR} *)`);
  icons.forEach((icon) => {
    const parent = icon.parentElement;
    const iconClass = [...icon.classList].find((cls) => cls.startsWith('icon-'));
    if (!iconClass) return;
    const name = iconClass.split('-').slice(1).join('-');
    const textIcon = doc.createTextNode(`:${name}:`);
    parent.replaceChild(textIcon, icon);
  });
}

function resetHrefs(doc, org, repo) {
  const anchors = doc.querySelectorAll(`[href^="/"]:not(${VALUE_SELECTOR} *)`);
  anchors.forEach((a) => {
    const href = a.getAttribute('href');
    a.href = `https://main--${repo}--${org}.aem.page${href}`;
  });
}

// keepMediaRefs: Helix 6 pages store media bus images as ./media_ refs, so only an image DNT
// stashed (LOC_SRC_ATTR) goes back to its original src there.
function resetImages(doc, org, repo, { keepMediaRefs = false } = {}) {
  const imgs = doc.querySelectorAll(`[src^="./media_"]:not(${VALUE_SELECTOR} *), [srcset^="./media_"]:not(${VALUE_SELECTOR} *)`);
  imgs.forEach((img) => {
    if (img.src) {
      // A marked image whose translation never completed the rewrite (still relative):
      // prefer the stashed original over guessing .aem.live, which would be wrong for an
      // image that was actually on .aem.page (not yet published under that host/ref).
      const originalSrc = img.getAttribute(LOC_SRC_ATTR);
      if (originalSrc || !keepMediaRefs) {
        img.src = originalSrc || img.getAttribute('src').replace('./', `https://main--${repo}--${org}.aem.live/`);
      }
      if (originalSrc) img.removeAttribute(LOC_SRC_ATTR);
    }
    if (img.srcset && !keepMediaRefs) img.srcset = img.getAttribute('srcset').replace('./', `https://main--${repo}--${org}.aem.live/`);
  });
}

function removeLocSelectionsMetadata(document) {
  const daMetadata = document.querySelector(DA_METADATA_SELECTOR);
  [LOC_IMAGES_KEY, LOC_VIDEOS_KEY].forEach((metadataKey) => {
    findMetadataRow(daMetadata, { metadataKey })?.remove();
  });
}

// Selection metadata is source-only; sync/rollout callers preserve it by default.
export async function removeDnt(html, org, repo, { fileType = 'html', stripLocSelections = false } = {}) {
  const parser = new DOMParser();
  const document = parser.parseFromString(html, 'text/html');
  unwrapDntContent(document);
  resetAltText(document);
  resetIcons(document);
  resetHrefs(document, org, repo);
  resetImages(document, org, repo, { keepMediaRefs: await checkSite(org, repo) });
  removeDntAttributes(document);
  if (stripLocSelections) removeLocSelectionsMetadata(document);
  if (fileType === 'json') {
    const { html2json } = await import('../../dnt/json2html.js');
    return html2json(document.documentElement.outerHTML);
  }
  return document.documentElement.outerHTML;
}

export async function addDnt(inputText, config, { fileType = 'html', reset = false, schema } = {}) {
  let html;
  const dntConfig = parseDntConfig(config, reset);

  if (fileType === 'json') {
    const json = JSON.parse(inputText);
    const { json2html } = await import('../../dnt/json2html.js');
    html = json2html(json, dntConfig, { schema });
  }

  if (fileType === 'html') {
    html = makeIconSpans(inputText);
  }
  return addDntInfoToHtml(html);
}
