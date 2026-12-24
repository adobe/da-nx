const FRAGMENT_SELECTOR = 'a[href*="/fragments/"], .fragment a';

/**
 * Whether an href is relative to the page (no scheme, not protocol-relative).
 * @param {string} href
 * @returns {boolean}
 */
export function isRelativeHref(href) {
  const value = href?.trim();
  if (!value) return false;
  return !/^[a-z][a-z\d+.-]*:/i.test(value) && !value.startsWith('//');
}

/**
 * Extracts fragment URLs from image alt attributes in the DOM.
 * @param {Document} dom
 * @returns {string[]}
 */
export function getImageAltFragmentUrls(dom) {
  return [...dom.body.querySelectorAll('img[alt]')]
    .map((img) => {
      const alt = img.getAttribute('alt');
      // Alt fragments are in this format:
      // https://main--bacom--adobecom.hlx.live/fragments/products/modal/videos/adobe-experience-manager/sites/omnichannel-experiences/experience-fragments#xf | Experience Fragment demo video | :play-medium:
      if (alt.includes('/fragments/')) {
        const href = alt.split('|')[0].trim();
        // Skip prose alt text: relative values must look like paths
        if (isRelativeHref(href) && !/^\.{0,2}\/\S*$/.test(href)) return null;
        if (href.includes('/fragments/')) return href;
      }
      return null;
    })
    .filter(Boolean);
}

/**
 * Extracts all fragment URLs (from anchors and image alts) from HTML text.
 * @param {string} html
 * @returns {string[]} Array of fragment hrefs (strings)
 */
export function getFragmentUrls(html) {
  const parser = new DOMParser();
  const dom = parser.parseFromString(html, 'text/html');
  const results = dom.body.querySelectorAll(FRAGMENT_SELECTOR);
  const fragmentUrls = [...results].map((a) => a.getAttribute('href'));
  const imgAltUrls = getImageAltFragmentUrls(dom);
  return [...fragmentUrls, ...imgAltUrls];
}
