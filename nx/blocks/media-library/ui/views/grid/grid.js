import { html, LitElement, nothing, repeat } from '../../../../../deps/ml-lit/dist/index.js';
import { virtualize, grid, virtualizerRef } from '../../../../../deps/virtualizer/dist/index.js';
import { loadStyle } from '../../../../../../nx2/utils/utils.js';
import { loadHrefSvg } from '../../../../../../nx2/utils/svg.js';
import {
  getVideoThumbnail,
  isExternalVideoUrl,
  isPdfUrl,
  isFragmentMedia,
  getSubtype,
  isImage,
  isVideo,
} from '../../../core/media.js';
import {
  isExternalUrl,
  getDedupeKey,
  resolveMediaUrl,
  preferPreviewForMediaUrl,
  isPreviewPreferredForMediaUrl,
  isDeliveryStandaloneUrl,
  convertToAemPage,
  isInternalToSite,
} from '../../../core/urls.js';
import {
  optimizeImageUrls, CARD_IMAGE_SIZES, LIST_IMAGE_WIDTHS, LIST_IMAGE_SIZES, getSourceNames,
} from '../../../core/files.js';
import '../../../../../public/sl/components.js';
import {
  createMediaEventHandlers,
  staticTemplates,
  getMediaCardLabel,
} from '../../templates.js';
import { MediaType } from '../../../core/constants.js';
import { getMessage } from '../../../core/messages.js';
import { getMediaResultLabel } from '../../sort.js';
import {
  debugLog, isMediaLibraryPluginMode, getSitePreviewImageUrl,
  checkPreviewImage, checkSiteImageAccess,
} from '../../../core/utils.js';

const style = await loadStyle(import.meta.url);
const nx2 = `${new URL(import.meta.url).origin}/nx2`;
const nx = `${new URL(import.meta.url).origin}/nx`;
const sl = await loadStyle(`${nx2}/styles/styles.css`);
const slComponents = await loadStyle(`${nx2}/public/sl/components.css`);

const ICONS = [
  `${nx}/img/icons/Smock_Copy_18_N.svg`,
  `${nx}/img/icons/S2_Icon_Play_20_N.svg`,
  `${nx}/img/icons/C_Icon_Fragment.svg`,
  `${nx}/img/icons/S2_Icon_AlertCircle_18_N.svg`,
  `${nx}/img/icons/C_Icon_Image_Info.svg`,
  `${nx}/blocks/media-library/assets/Smock_Duplicate_18_N.svg`,
];
const LIST_ICONS = [
  `${nx2}/public/icons/S2_Icon_ArrowDown_20_N.svg`,
  `${nx2}/public/icons/S2_Icon_InfoCircle_20_N.svg`,
];

class NxMediaGrid extends LitElement {
  static properties = {
    mediaData: { type: Array },
    org: { type: String },
    repo: { type: String },
    usePreviewDaLive: { type: Boolean },
    resultsBusy: { type: Boolean },
    pluginMode: { type: Boolean, reflect: true },
    viewMode: { type: String },
    listView: { attribute: false },
    sortKey: { type: String },
    sortDirection: { type: String },
    sortDisabled: { type: Boolean },
    _sourceMedia: { state: true },
  };

  constructor() {
    super();
    this.eventHandlers = createMediaEventHandlers(this);
    this.iconsLoaded = false;
    this.usePreviewDaLive = false;
    this.resultsBusy = false;
    this.sortKey = 'updated';
    this.sortDirection = 'desc';
    this.sortDisabled = false;
    this._loggedPreviewLoad = false;
    this._loggedPreviewError = false;
    this._previewErrorChecks = new Set();
    this._failedPreviewKeys = new Set();
  }

  getVisibleMediaData() {
    return this.mediaData || [];
  }

  getMediaKey(media) {
    const key = media?.url ? getDedupeKey(media.url) : (media?.hash || '');
    return `${key}|${media?.doc ?? ''}`;
  }

  willUpdate(changedProperties) {
    if (changedProperties.has('listView')) this.adoptStyles();
    if (changedProperties.has('mediaData') || changedProperties.has('viewMode')) {
      this.closeSourceInfo();
    }
    const sortChanged = ['sortKey', 'sortDirection']
      .some((key) => changedProperties.has(key) && changedProperties.get(key) !== undefined);
    if (sortChanged) {
      const [first] = this.getVisibleMediaData();
      this._viewAnchorKey = first ? this.getMediaKey(first) : undefined;
      return;
    }
    if (changedProperties.has('mediaData')) {
      this._viewAnchorKey = undefined;
    } else if (changedProperties.has('viewMode')) {
      const scroller = this.shadowRoot.querySelector('#grid-scroller');
      const bounds = scroller?.getBoundingClientRect();
      const visible = this.getVisibleMediaData();
      const candidates = scroller ? [...scroller.querySelectorAll('[data-media-key]')] : [];
      const anchor = candidates.find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom
          && visible.some((media) => this.getMediaKey(media) === element.dataset.mediaKey);
      });
      const previousAnchor = candidates
        .find((element) => element.dataset.mediaKey === this._viewAnchorKey);
      if (anchor && previousAnchor
        && Math.abs(anchor.getBoundingClientRect().top
          - previousAnchor.getBoundingClientRect().top) < 1) return;
      this._viewAnchorKey = anchor?.dataset.mediaKey;
    }
  }

  connectedCallback() {
    super.connectedCallback();
    this.adoptStyles();
  }

  adoptStyles() {
    this.shadowRoot.adoptedStyleSheets = [
      sl, slComponents, style, ...(this.listView ? [this.listView.style] : []),
    ];
  }

  disconnectedCallback() {
    this._viewAnchorKey = undefined;
    clearTimeout(this._sourceCloseTimeout);
    super.disconnectedCallback();
  }

  handleSortChange(key) {
    if (this.sortDisabled) return;
    const initial = ['name', 'type'].includes(key) ? 'asc' : 'desc';
    const toggled = this.sortDirection === 'asc' ? 'desc' : 'asc';
    const direction = key === this.sortKey ? toggled : initial;
    this.dispatchEvent(new CustomEvent('sort-change', { detail: { key, direction } }));
  }

  async showSourceInfo({ event, media, pinned = false }) {
    if (this._sourcePinned && this._sourceMedia !== media && !pinned) return;
    clearTimeout(this._sourceCloseTimeout);
    const anchor = event.currentTarget;
    this._sourcePinned = pinned || (this._sourceMedia === media && this._sourcePinned);
    this._sourceMedia = media;
    await import('../../../../../../nx2/blocks/shared/popover/popover.js');
    await this.updateComplete;
    if (!anchor.isConnected || this._sourceMedia !== media) return;
    this.shadowRoot.querySelector('#media-source-info')?.show({ anchor, placement: 'auto' });
  }

  handleSourceClick({ event, media }) {
    if (this._sourceMedia === media && this._sourcePinned) {
      this.closeSourceInfo();
    } else {
      this.showSourceInfo({ event, media, pinned: true });
    }
  }

  scheduleSourceClose() {
    clearTimeout(this._sourceCloseTimeout);
    if (this._sourcePinned) return;
    this._sourceCloseTimeout = setTimeout(() => {
      if (!this._sourcePinned) this.closeSourceInfo();
    }, 100);
  }

  closeSourceInfo() {
    clearTimeout(this._sourceCloseTimeout);
    this._sourcePinned = false;
    this._sourceMedia = undefined;
    this.shadowRoot?.querySelector('#media-source-info')?.close?.();
  }

  handleKeyDown(e) {
    const scroller = e.currentTarget;
    if (!scroller) return;

    const scrollAmount = 100; // pixels
    const pageScrollAmount = scroller.clientHeight - 50; // leave some overlap

    let handled = false;

    switch (e.key) {
      case 'ArrowDown':
        scroller.scrollBy({ top: scrollAmount, behavior: 'smooth' });
        handled = true;
        break;
      case 'ArrowUp':
        scroller.scrollBy({ top: -scrollAmount, behavior: 'smooth' });
        handled = true;
        break;
      case 'PageDown':
        scroller.scrollBy({ top: pageScrollAmount, behavior: 'smooth' });
        handled = true;
        break;
      case 'PageUp':
        scroller.scrollBy({ top: -pageScrollAmount, behavior: 'smooth' });
        handled = true;
        break;
      case 'Home':
        if (e.ctrlKey || e.metaKey) {
          scroller.scrollTo({ top: 0, behavior: 'smooth' });
          handled = true;
        }
        break;
      case 'End':
        if (e.ctrlKey || e.metaKey) {
          scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
          handled = true;
        }
        break;
      default:
        break;
    }

    if (handled) {
      this._viewAnchorKey = undefined;
      e.preventDefault();
    }
  }

  async updated(changedProperties) {
    if (changedProperties.has('mediaData') && this.mediaData) {
      const keys = new Set(this.mediaData.map((m) => getDedupeKey(m?.url)).filter(Boolean));
      [...this._failedPreviewKeys].forEach((k) => {
        if (!keys.has(k)) this._failedPreviewKeys.delete(k);
      });
    }
    if (this.mediaData?.length > 0 && ((!this.iconsLoaded && changedProperties.has('mediaData'))
      || (changedProperties.has('viewMode') && this.viewMode === 'list'))) {
      this.loadIcons();
      this.iconsLoaded = true;
    }
    const sizer = this.shadowRoot?.querySelector('[virtualizer-sizer]');
    if (sizer) {
      sizer.setAttribute('role', 'presentation');
      sizer.setAttribute('aria-hidden', 'true');
    }
    if (!['viewMode', 'sortKey', 'sortDirection'].some((key) => changedProperties.has(key))) return;
    const anchorKey = this._viewAnchorKey;
    const scroller = this.shadowRoot.querySelector('#grid-scroller');
    const virtualizer = scroller?.[virtualizerRef];
    if (!anchorKey || !virtualizer) return;
    try {
      await virtualizer.layoutComplete;
    } catch (error) {
      if (error === 'disconnected') return;
      throw error;
    }
    if (this._viewAnchorKey !== anchorKey
      || scroller !== this.shadowRoot.querySelector('#grid-scroller')) return;
    const index = this.getVisibleMediaData()
      .findIndex((media) => this.getMediaKey(media) === anchorKey);
    virtualizer.element(index)?.scrollIntoView({
      block: 'start', inline: 'nearest', container: 'nearest',
    });
  }

  render() {
    const visible = this.getVisibleMediaData();
    if (visible.length === 0) {
      return html``;
    }

    const isList = this.viewMode === 'list' && this.listView;
    return html`
      <div class="media-results ${isList ? 'list-view' : ''}"
        role="${isList ? 'table' : nothing}"
        aria-label="${isList ? getMessage('UI_MEDIA_RESULTS') : nothing}"
        aria-rowcount="${isList ? visible.length + 1 : nothing}">
      ${isList ? this.listView.renderListHeader({
    sortKey: this.sortKey,
    sortDirection: this.sortDirection,
    sortDisabled: this.sortDisabled,
    onSort: (key) => this.handleSortChange(key),
  }) : nothing}
      ${repeat([isList ? 'list' : 'grid'], (mode) => mode, () => this.renderScroller({ visible, isList }))}
      ${this.renderSourceInfo()}
      </div>
    `;
  }

  renderSourceButton({ media, aliasesOnly = false }) {
    const hasAliases = getSourceNames(media.originalPath).length > 1;
    const hasSourceInfo = hasAliases || (!aliasesOnly && media.url && this.org && this.repo
      && !isInternalToSite(media.url, this.org, this.repo));
    if (!hasSourceInfo) return nothing;
    const name = getMediaResultLabel({ media, org: this.org, repo: this.repo });
    return html`
      <button type="button" class="icon-button source-info-button"
        aria-label="${getMessage(hasAliases ? 'UI_FILE_NAMES_ARIA' : 'UI_SOURCE_INFO', { name })}"
        aria-controls="media-source-info" aria-expanded="${this._sourceMedia === media}"
        aria-describedby="${this._sourceMedia === media ? 'media-source-info' : nothing}"
        @pointerenter=${(event) => {
    if (event.pointerType !== 'touch') this.showSourceInfo({ event, media });
  }}
        @pointerleave=${() => this.scheduleSourceClose()}
        @focus=${(event) => this.showSourceInfo({ event, media })}
        @blur=${() => this.scheduleSourceClose()}
        @click=${(event) => {
    event.stopPropagation();
    this.handleSourceClick({ event, media });
  }}>
        <svg class="icon ${hasAliases ? 'source-alias-icon' : ''}" viewBox="0 0 20 20" aria-hidden="true">
          <use href="${hasAliases ? '#Smock_Duplicate_18_N' : '#S2_Icon_InfoCircle_20_N'}"></use>
        </svg>
      </button>
    `;
  }

  renderSourceInfo() {
    const media = this._sourceMedia;
    const names = media ? getSourceNames(media.originalPath) : [];
    const hasAliases = names.length > 1;
    return html`
      <nx-popover id="media-source-info" class="source-info" role="tooltip"
        @pointerenter=${() => clearTimeout(this._sourceCloseTimeout)}
        @pointerleave=${() => this.scheduleSourceClose()}
        @close=${() => {
    this._sourcePinned = false;
    this._sourceMedia = undefined;
  }}>
        ${media ? html`
          <p><strong>${getMessage(hasAliases ? 'UI_FILE_NAMES' : 'UI_SOURCE_PATHS')}</strong></p>
          <ul>${(hasAliases ? names : [media.url]).map((name) => html`<li>${name}</li>`)}</ul>
        ` : nothing}
      </nx-popover>
    `;
  }

  renderScroller({ visible, isList }) {
    return html`
      <main
        class="media-main"
        id="grid-scroller"
        style="min-height: 0"
        aria-label="${getMessage('UI_MEDIA_RESULTS')}"
        aria-busy="${this.resultsBusy}"
        role="${isList ? 'rowgroup' : nothing}"
        tabindex="0"
        @keydown=${this.handleKeyDown}
        @scroll=${this.closeSourceInfo}
        @wheel=${() => { this._viewAnchorKey = undefined; }}
        @touchstart=${() => { this._viewAnchorKey = undefined; }}
        @pointerdown=${() => { this._viewAnchorKey = undefined; }}
      >
        ${virtualize({
    items: visible,
    renderItem: (media, index) => (isList ? this.listView.renderMediaRow({
      media,
      org: this.org,
      repo: this.repo,
      index,
      key: this.getMediaKey(media),
      preview: this.renderMediaPreview(media),
      eventHandlers: this.eventHandlers,
      pluginMode: this.pluginMode || isMediaLibraryPluginMode(),
      sourceButton: this.renderSourceButton({ media }),
    }) : this.renderMediaCard(media)),
    keyFunction: (media) => this.getMediaKey(media),
    scroller: true,
    layout: isList ? {} : grid({
      gap: '24px',
      minColumnWidth: '240px',
      maxColumnWidth: '350px',
    }),
  })}
      </main>
    `;
  }

  renderMediaCard(media) {
    if (!media) return html``;

    const handlers = {
      mediaClick: () => this.eventHandlers.handleMediaClick(media),
      copyClick: () => this.eventHandlers.handleMediaCopy(media),
    };
    const pluginMode = isMediaLibraryPluginMode();
    const copyTitle = pluginMode ? getMessage('UI_INSERT_MEDIA') : getMessage('UI_COPY_URL');
    const copyAria = pluginMode ? getMessage('UI_INSERT_MEDIA') : getMessage('UI_COPY_MEDIA_ARIA');
    const usageCount = media.usageCount ?? '-';
    const cardLabel = this.getCardAriaLabel(media, usageCount);
    const openLabel = getMessage('UI_VIEW_MEDIA_DETAILS', { name: getMediaCardLabel(media) });

    return html`
      <div class="media-card" role="listitem" aria-label="${cardLabel}" data-media-key="${this.getMediaKey(media)}">
        <div class="media-preview">
          ${this.renderMediaPreview(media)}
        </div>
        <button
          type="button"
          class="media-open"
          aria-label=${openLabel}
          @click=${handlers.mediaClick}
        ></button>
        <div class="media-info clickable" @click=${handlers.mediaClick}>
          <div class="media-meta">
            <span class="media-label media-used">${usageCount}</span>
            <span class="media-label media-type" title="${getSubtype(media)}">${this.getDisplayTypeText(media)}</span>
          </div>
          <div class="media-actions">
            ${this.renderSourceButton({ media, aliasesOnly: true })}
            <button
              class="icon-button share-button"
              @click=${(e) => { e.stopPropagation(); handlers.copyClick(); }}
              title=${copyTitle}
              aria-label=${copyAria}
            >
              <svg class="icon" viewBox="0 0 20 20">
                <use href="#Smock_Copy_18_N"></use>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  renderMediaPreview(media) {
    const resolvedUrl = resolveMediaUrl(media?.url, this.org, this.repo, this.usePreviewDaLive);
    const isList = this.viewMode === 'list';
    const smallRendition = isList
      && isDeliveryStandaloneUrl(convertToAemPage(resolvedUrl), this.org, this.repo)
      && isImage(resolvedUrl)
      ? optimizeImageUrls(resolvedUrl, LIST_IMAGE_WIDTHS) : null;

    if (this._failedPreviewKeys.has(getDedupeKey(media.url)) || (isList && !smallRendition)) {
      return this.renderMediaPlaceholder(media, resolvedUrl);
    }

    if (isExternalVideoUrl(resolvedUrl)) {
      const thumbnailUrl = getVideoThumbnail(resolvedUrl);
      return html`
        <div class="video-preview-container">
          ${thumbnailUrl ? html`
            <img src="${thumbnailUrl}" alt="Video thumbnail" class="video-thumbnail" loading="lazy" decoding="async">
          ` : this.renderMediaPlaceholder(media, resolvedUrl)}
          <div class="video-overlay">
            <svg class="play-icon" viewBox="0 0 20 20">
              <use href="#S2_Icon_Play_20_N"></use>
            </svg>
          </div>
        </div>
      `;
    }

    if (isFragmentMedia(media)) {
      return this.renderMediaPlaceholder(media, resolvedUrl);
    }

    if (isImage(resolvedUrl) || (media.type === MediaType.IMAGE && isExternalUrl(resolvedUrl))) {
      const optimized = smallRendition || (!isExternalUrl(resolvedUrl)
        ? optimizeImageUrls(resolvedUrl) : null);
      const sizes = isList ? LIST_IMAGE_SIZES : CARD_IMAGE_SIZES;
      if (optimized) {
        return html`
          <picture>
            <source type="image/webp" srcset="${optimized.webpSrcset}" sizes="${sizes}">
            <img
              src="${optimized.fallbackUrl}"
              srcset="${optimized.fallbackSrcset}"
              sizes="${sizes}"
              alt=""
              loading="lazy"
              decoding="async"
              @load=${() => this.logPreviewLoad(resolvedUrl, true)}
              @error=${(e) => this.handleImageLoadError(media, resolvedUrl, e.currentTarget.currentSrc || e.currentTarget.src)}
            >
          </picture>
        `;
      }
      return html`
        <img
          src="${resolvedUrl}"
          alt=""
          loading="lazy"
          decoding="async"
          @load=${() => this.logPreviewLoad(resolvedUrl, true)}
          @error=${(e) => this.handleImageLoadError(media, resolvedUrl, e.currentTarget.currentSrc || e.currentTarget.src)}
        >
      `;
    }

    if (isVideo(resolvedUrl)) {
      return html`
        <div class="video-preview-container">
          <video src="${resolvedUrl}" muted playsinline preload="metadata" loading="lazy" class="video-thumbnail">
            <source src="${resolvedUrl}" type="video/mp4">
          </video>
          <div class="video-overlay">
            <svg class="play-icon" viewBox="0 0 20 20">
              <use href="#S2_Icon_Play_20_N"></use>
            </svg>
          </div>
        </div>
      `;
    }

    return this.renderMediaPlaceholder(media, resolvedUrl);
  }

  renderMediaPlaceholder(media, resolvedUrl) {
    if (isFragmentMedia(media)) {
      return html`
        <div class="placeholder-full fragment-placeholder">
          <svg class="placeholder-icon fragment-icon" viewBox="0 0 60 60">
            <use href="#C_Icon_Fragment"></use>
          </svg>
          <span class="placeholder-label">${getMediaCardLabel(media)}</span>
        </div>
      `;
    }
    if (isPdfUrl(resolvedUrl)) {
      return html`
        <div class="placeholder-full pdf-placeholder">
          <svg class="placeholder-icon" viewBox="0 0 48 48" fill="none">
            <path d="M12 6h16l8 8v26a2 2 0 01-2 2H12a2 2 0 01-2-2V8a2 2 0 012-2z" stroke="currentColor" stroke-width="2"/>
            <path d="M28 6v8h8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <text x="24" y="30" font-size="10" text-anchor="middle" fill="currentColor" font-weight="600">PDF</text>
          </svg>
          <span class="placeholder-label">${getMediaCardLabel(media)}</span>
        </div>
      `;
    }
    if (isVideo(resolvedUrl) || isExternalVideoUrl(resolvedUrl)) {
      return html`
        <div class="placeholder-full video-placeholder">
          <svg class="placeholder-icon" viewBox="0 0 20 20"><use href="#S2_Icon_Play_20_N"></use></svg>
          <span class="placeholder-label">Video</span>
        </div>
      `;
    }
    if (isImage(resolvedUrl) || media.type === MediaType.IMAGE) {
      return html`
        <div class="placeholder-full">
          <svg class="placeholder-icon" viewBox="0 0 20 17"><use href="#C_Icon_Image_Info"></use></svg>
        </div>
      `;
    }
    return staticTemplates.unknownPlaceholder;
  }

  async loadIcons() {
    const existingIcons = this.shadowRoot.querySelectorAll('svg[id], svg [id]');
    const loadedIconIds = Array.from(existingIcons).map((icon) => icon.id);
    const iconPaths = this.viewMode === 'list' ? [...ICONS, ...LIST_ICONS] : ICONS;
    const missingIcons = iconPaths.filter((iconPath) => {
      const iconId = iconPath.split('/').pop().replace('.svg', '');
      return !loadedIconIds.includes(iconId);
    });

    if (missingIcons.length > 0) {
      const icons = (await Promise.all(missingIcons.map(loadHrefSvg)))
        .filter((svg) => svg
          && !this.shadowRoot.getElementById(svg.id || svg.querySelector('[id]')?.id))
        .map((svg) => svg.cloneNode(true));
      this.shadowRoot.append(...icons);
    }
  }

  getDisplayTypeText(media) {
    return getSubtype(media);
  }

  getCardAriaLabel(media, usageDisplay) {
    const name = getMediaCardLabel(media);
    const type = this.getDisplayTypeText(media);
    const parts = [];
    if (name) parts.push(name);
    if (type) parts.push(type);
    if (typeof media.usageCount === 'number') {
      parts.push(getMessage('UI_CARD_REFERENCES', { count: media.usageCount }));
    } else if (usageDisplay && usageDisplay !== '-') {
      parts.push(String(usageDisplay));
    }
    return parts.join(', ') || name || 'Media';
  }

  logPreviewLoad(resolvedUrl, success) {
    if (!this.usePreviewDaLive
      || !isDeliveryStandaloneUrl(convertToAemPage(resolvedUrl), this.org, this.repo)) return;
    const key = success ? '_loggedPreviewLoad' : '_loggedPreviewError';
    if (this[key]) return;
    this[key] = true;
    debugLog(success ? 'A protected preview image loaded' : 'A protected preview image failed to load', {
      host: new URL(resolvedUrl).hostname,
    });
  }

  handleImageLoadError(media, resolvedUrl, imageHref) {
    this.logPreviewLoad(resolvedUrl, false);
    if (!media?.url) return;

    const siteHref = getSitePreviewImageUrl(media, this.org, this.repo);
    if (siteHref && imageHref && !this._previewErrorChecks.has(imageHref)
      && (new URL(imageHref).origin === new URL(resolvedUrl).origin)) {
      this._previewErrorChecks.add(imageHref);
      const check = this.usePreviewDaLive
        ? checkPreviewImage(imageHref)
        : checkSiteImageAccess(siteHref);
      check.then((result) => {
        if (result.authFailed || result.error || result.requiresAuth) {
          this.dispatchEvent(new CustomEvent('preview-access-error', {
            detail: this.usePreviewDaLive ? result : { recheckMedia: media },
            bubbles: true,
            composed: true,
          }));
        }
      });
    }

    if (
      !isExternalUrl(resolvedUrl)
      && !isPreviewPreferredForMediaUrl(media.url)
      && preferPreviewForMediaUrl(media.url)
    ) {
      this.requestUpdate();
      return;
    }

    this._failedPreviewKeys.add(getDedupeKey(media.url));
    this.requestUpdate();
  }
}

customElements.define('nx-media-grid', NxMediaGrid);
