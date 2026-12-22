import { html, nothing } from '../../../../../deps/ml-lit/dist/index.js';
import { loadStyle } from '../../../../../../nx2/utils/utils.js';
import { formatDateTime, getMediaActivity } from '../../../core/utils.js';
import { getMessage } from '../../../core/messages.js';
import { getMediaCategoryLabel, getMediaResultLabel } from '../../sort.js';

export const style = await loadStyle(import.meta.url);

const activityMessages = new Map([
  ['ingest', 'UI_ACTIVITY_UPLOADED'],
  ['upload', 'UI_ACTIVITY_UPLOADED'],
  ['reuse', 'UI_ACTIVITY_REUSED'],
]);

export function renderListHeader({
  sortKey, sortDirection, sortDisabled, onSort,
}) {
  const columns = [
    { key: 'name', label: 'UI_COLUMN_NAME', className: '' },
    { key: 'type', label: 'UI_COLUMN_TYPE', className: 'list-type' },
    { key: 'references', label: 'UI_COLUMN_REFERENCES', className: 'list-references' },
    { key: 'updated', label: 'UI_COLUMN_LAST_ACTIVITY', className: 'list-updated' },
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
  media, org, repo, index, key, preview, eventHandlers, pluginMode, sourceButton,
}) {
  const name = getMediaResultLabel({ media, org, repo });
  const typeText = getMediaCategoryLabel({ media, org, repo });
  const activity = getMediaActivity(media);
  const date = activity.timestamp ? new Date(activity.timestamp) : undefined;
  const activityAction = getMessage(activityMessages.get(activity.operation) || 'UI_ACTIVITY_LOGGED');
  const activityText = activity.user
    ? getMessage('UI_ACTIVITY_BY', { action: activityAction, user: activity.user }) : activityAction;
  const activityDate = date ? formatDateTime(date) : '';
  const unavailableActivity = getMessage('UI_ACTIVITY_UNAVAILABLE');
  const action = getMessage(pluginMode ? 'UI_INSERT_MEDIA' : 'UI_COPY_MEDIA_ARIA');
  const references = media.usageCount ?? '-';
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
        <span class="source-info-slot">${sourceButton}</span>
        <button type="button" class="icon-button share-button" title="${action}" aria-label="${action}"
          @click=${() => eventHandlers.handleMediaCopy(media)}>
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><use href="#Smock_Copy_18_N"></use></svg>
        </button>
      </div>
      <span class="list-type" role="cell">${typeText}</span>
      <span class="list-references" role="cell" aria-label="${references === '-' ? nothing : getMessage('UI_CARD_REFERENCES', { count: references })}">${references}</span>
      <span class="list-updated" role="cell" title="${date ? `${activityText}\n${activityDate}` : unavailableActivity}">
        ${date ? html`
          <span class="list-activity-action">${activityText}</span>
          <time class="list-activity-date" datetime="${date.toISOString()}">${activityDate}</time>
        ` : unavailableActivity}
      </span>
    </div>
  `;
}
