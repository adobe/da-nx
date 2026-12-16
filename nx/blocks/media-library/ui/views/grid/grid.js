import { html, LitElement } from '../../../../../deps/ml-lit/dist/index.js';
import { virtualize, grid } from '../../../../../deps/virtualizer/dist/index.js';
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
} from '../../../core/urls.js';
import { optimizeImageUrls, CARD_IMAGE_SIZES } from '../../../core/files.js';
import '../../../../../public/sl/components.js';
import {
  createMediaEventHandlers,
  staticTemplates,
  getMediaCardLabel,
} from '../../templates.js';
import { MediaType } from '../../../core/constants.js';
import { getMessage } from '../../../core/messages.js';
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
];

class NxMediaGrid extends LitElement {
  static properties = {
    mediaData: { type: Array },
    org: { type: String },
    repo: { type: String },
    usePreviewDaLive: { type: Boolean },
    resultsBusy: { type: Boolean },
    pluginMode: { type: Boolean, reflect: true },
  };

  constructor() {
    super();
    this.eventHandlers = createMediaEventHandlers(this);
    this.iconsLoaded = false;
    this.usePreviewDaLive = false;
    this.resultsBusy = false;
    this._loggedPreviewLoad = false;
    this._loggedPreviewError = false;
    this._previewErrorChecks = new Set();
    /** Thumbnail `error` → hide card (same browser load; no extra request). */
    this._failedPreviewKeys = new Set();
  }

  getVisibleMediaData() {
    if (!this.mediaData?.length) return [];
    return this.mediaData.filter((m) => {
      const k = m?.url ? getDedupeKey(m.url) : '';
      if (!k) return true;
      return !this._failedPreviewKeys.has(k);
    });
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [sl, slComponents, style];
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
      e.preventDefault();
    }
  }

  updated(changedProperties) {
    if (changedProperties.has('mediaData') && this.mediaData) {
      const keys = new Set(this.mediaData.map((m) => getDedupeKey(m?.url)).filter(Boolean));
      [...this._failedPreviewKeys].forEach((k) => {
        if (!keys.has(k)) this._failedPreviewKeys.delete(k);
      });
    }
    if (changedProperties.has('mediaData') && this.mediaData?.length > 0 && !this.iconsLoaded) {
      this.loadIcons();
      this.iconsLoaded = true;
    }
    const sizer = this.shadowRoot?.querySelector('[virtualizer-sizer]');
    if (sizer) {
      sizer.setAttribute('role', 'presentation');
      sizer.setAttribute('aria-hidden', 'true');
    }
  }

  render() {
    const visible = this.getVisibleMediaData();
    if (visible.length === 0) {
      return html``;
    }

    return html`
      <main
        class="media-main"
        id="grid-scroller"
        aria-label="${getMessage('UI_MEDIA_RESULTS')}"
        aria-busy="${this.resultsBusy}"
        tabindex="0"
        @keydown=${this.handleKeyDown}
      >
        ${virtualize({
    items: visible,
    renderItem: (media) => this.renderMediaCard(media),
    keyFunction: (media) => {
      const key = media?.url ? getDedupeKey(media.url) : (media?.hash || '');
      const doc = media?.doc ?? '';
      return `${key}|${doc}`;
    },
    scroller: true,
    layout: grid({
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
      <div class="media-card" role="listitem" aria-label="${cardLabel}">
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

    if (isExternalVideoUrl(resolvedUrl)) {
      const thumbnailUrl = getVideoThumbnail(resolvedUrl);
      return html`
        <div class="video-preview-container">
          ${thumbnailUrl ? html`
            <img src="${thumbnailUrl}" alt="Video thumbnail" class="video-thumbnail" loading="lazy" decoding="async">
          ` : html`
            <div class="placeholder-full video-placeholder">
              <svg class="placeholder-icon" viewBox="0 0 20 20">
                <use href="#S2_Icon_Play_20_N"></use>
              </svg>
              <span class="placeholder-label">Video</span>
            </div>
          `}
          <div class="video-overlay">
            <svg class="play-icon" viewBox="0 0 20 20">
              <use href="#S2_Icon_Play_20_N"></use>
            </svg>
          </div>
        </div>
      `;
    }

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

    if (isImage(resolvedUrl) || (media.type === MediaType.IMAGE && isExternalUrl(resolvedUrl))) {
      const optimized = !isExternalUrl(resolvedUrl) ? optimizeImageUrls(resolvedUrl) : null;
      if (optimized) {
        return html`
          <picture>
            <source type="image/webp" srcset="${optimized.webpSrcset}" sizes="${CARD_IMAGE_SIZES}">
            <img
              src="${optimized.fallbackUrl}"
              srcset="${optimized.fallbackSrcset}"
              sizes="${CARD_IMAGE_SIZES}"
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

    return staticTemplates.unknownPlaceholder;
  }

  async loadIcons() {
    const existingIcons = this.shadowRoot.querySelectorAll('svg[id]');
    const loadedIconIds = Array.from(existingIcons).map((icon) => icon.id);
    const missingIcons = ICONS.filter((iconPath) => {
      const iconId = iconPath.split('/').pop().replace('.svg', '');
      return !loadedIconIds.includes(iconId);
    });

    if (missingIcons.length > 0) {
      const icons = (await Promise.all(missingIcons.map(loadHrefSvg)))
        .filter(Boolean)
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
            detail: result.requiresAuth ? { recheckMedia: media } : result,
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
