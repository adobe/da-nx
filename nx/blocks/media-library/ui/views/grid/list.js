import { html, nothing } from '../../../../../deps/ml-lit/dist/index.js';
import { loadStyle } from '../../../../../../nx2/utils/utils.js';
import { getSourceNames } from '../../../core/files.js';
import { isInternalToSite } from '../../../core/urls.js';
import { formatDateTime, getCanonicalMediaTimestamp } from '../../../core/utils.js';
import { getMessage } from '../../../core/messages.js';
import { getMediaCategoryLabel, getMediaResultLabel } from '../../sort.js';
import '../../../../../../nx2/blocks/shared/popover/popover.js';

export const style = await loadStyle(import.meta.url);

export function renderListHeader({
  sortKey, sortDirection, sortDisabled, onSort,
}) {
  const columns = [
    { key: 'name', label: 'UI_COLUMN_NAME', className: '' },
    { key: 'type', label: 'UI_COLUMN_TYPE', className: 'list-type' },
    { key: 'references', label: 'UI_COLUMN_REFERENCES', className: 'list-references' },
    { key: 'updated', label: 'UI_COLUMN_UPDATED', className: 'list-updated' },
  ];
  return html`
    <div class="list-header media-row-columns" role="row" aria-rowindex="1">
      ${columns.map(({ key, label, className }) => {
    const active = sortKey === key;
    const direction = sortDirection === 'asc' ? 'ascending' : 'descending';
    const title = sortDisabled ? getMessage('UI_SORT_LOADING')
      : getMessage('UI_SORT_BY', { column: getMessage(label) });
    return html`
          <span role="columnheader" class="${className}" aria-sort="${active ? direction : 'none'}">
            <button type="button" class="list-sort" data-sort-key="${key}"
              ?disabled=${sortDisabled} title="${title}"
              @click=${() => onSort(key)}>
              ${getMessage(label)}
              <svg class="icon sort-icon ${!active ? 'inactive' : ''} ${active && sortDirection === 'asc' ? 'ascending' : ''}"
                aria-hidden="true" viewBox="0 0 20 20">
                <use href="#S2_Icon_ArrowDown_20_N"
                  transform=${active ? nothing : 'translate(10 2) scale(.5 .8)'}></use>
                <use href=${active ? nothing : '#S2_Icon_ArrowDown_20_N'}
                  transform="translate(10 18) scale(-.5 -.8)"></use>
              </svg>
            </button>
          </span>
        `;
  })}
    </div>
  `;
}

export function renderMediaRow({
  media, org, repo, index, key, preview, eventHandlers, pluginMode, sourceMedia,
  onSourceShow, onSourceLeave, onSourceClick,
}) {
  const name = getMediaResultLabel({ media, org, repo });
  const typeText = getMediaCategoryLabel({ media, org, repo });
  const timestamp = getCanonicalMediaTimestamp(media);
  const date = timestamp ? new Date(timestamp) : undefined;
  const updated = date && Number.isFinite(date.getTime()) ? formatDateTime(date) : '-';
  const action = getMessage(pluginMode ? 'UI_INSERT_MEDIA' : 'UI_COPY_MEDIA_ARIA');
  const references = media.usageCount ?? '-';
  const hasAliases = getSourceNames(media.originalPath).length > 1;
  const hasSourceInfo = hasAliases
    || (media.url && org && repo && !isInternalToSite(media.url, org, repo));
  return html`
    <div class="media-row media-row-columns" role="row" aria-rowindex="${index + 2}" data-media-key="${key}">
      <div class="list-name-cell" role="cell">
        <button type="button" class="media-open list-open"
          aria-label="${getMessage('UI_VIEW_MEDIA_DETAILS', { name })}"
          @click=${() => eventHandlers.handleMediaClick(media)}>
          <span class="list-thumbnail" aria-hidden="true">${preview}</span>
          <span class="list-name-context">
            <span class="list-name" title="${name}">${name}</span>
            <span class="list-compact-meta">${typeText}</span>
          </span>
        </button>
        <span class="source-info-slot">
        ${hasSourceInfo ? html`<button type="button" class="icon-button source-info-button"
          aria-label="${getMessage('UI_SOURCE_INFO', { name })}"
          aria-controls="media-source-info" aria-expanded="${sourceMedia === media}"
          aria-describedby="${sourceMedia === media ? 'media-source-info' : nothing}"
          @pointerenter=${(event) => {
    if (event.pointerType !== 'touch') onSourceShow({ event, media });
  }}
          @pointerleave=${onSourceLeave}
          @focus=${(event) => onSourceShow({ event, media })}
          @blur=${onSourceLeave}
          @click=${(event) => onSourceClick({ event, media })}>
          <svg class="icon ${hasAliases ? 'source-alias-icon' : ''}" viewBox="0 0 20 20" aria-hidden="true">
            <use href="${hasAliases ? '#Smock_Duplicate_18_N' : '#S2_Icon_InfoCircle_20_N'}"></use>
          </svg>
        </button>` : nothing}
        </span>
        <button type="button" class="icon-button share-button" title="${action}" aria-label="${action}"
          @click=${() => eventHandlers.handleMediaCopy(media)}>
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><use href="#Smock_Copy_18_N"></use></svg>
        </button>
      </div>
      <span class="list-type" role="cell">${typeText}</span>
      <span class="list-references" role="cell" aria-label="${getMessage('UI_CARD_REFERENCES', { count: references })}">${references}</span>
      <span class="list-updated" role="cell" title="${getMessage('UI_INDEXED_UPDATED')}">${updated}</span>
    </div>
  `;
}

export function renderSourceInfo({ media, onEnter, onLeave, onClose }) {
  const names = media ? getSourceNames(media.originalPath) : [];
  const hasAliases = names.length > 1;
  return html`
    <nx-popover id="media-source-info" class="source-info" role="tooltip"
      @pointerenter=${onEnter} @pointerleave=${onLeave} @close=${onClose}>
      ${media ? html`
        <p><strong>${getMessage(hasAliases ? 'UI_SOURCE_NAMES' : 'UI_SOURCE_PATHS')}</strong></p>
        <ul>${(hasAliases ? names : [media.url]).map((name) => html`<li>${name}</li>`)}</ul>
      ` : nothing}
    </nx-popover>
  `;
}
