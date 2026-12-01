const DISMISSED_TASKS_PREFIX = 'nx2:chat-ao:dismissed-tasks:';

function getDismissalKey({ scope, episodeId, sourceId }) {
  if (!scope || !episodeId) return undefined;
  const key = `${DISMISSED_TASKS_PREFIX}${scope}:${episodeId}`;
  return sourceId ? `${key}:${encodeURIComponent(sourceId)}` : key;
}

export function loadDismissedTaskIds({
  scope, episodeId, sourceId, legacy = false,
}) {
  const key = getDismissalKey({ scope, episodeId, sourceId });
  if (!key) return [];
  try {
    const saved = localStorage.getItem(key)
      ?? (legacy ? localStorage.getItem(getDismissalKey({ scope, episodeId })) : null);
    const ids = JSON.parse(saved);
    return Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : [];
  } catch {
    return [];
  }
}

export function saveDismissedTaskIds({
  scope, episodeId, sourceId, taskIds,
}) {
  const key = getDismissalKey({ scope, episodeId, sourceId });
  if (!key) return false;
  try {
    localStorage.setItem(key, JSON.stringify(taskIds));
    return true;
  } catch {
    return false;
  }
}

export function extractTaskList(metadata) {
  if (metadata?.type !== 'task_list_update' || !Array.isArray(metadata.items)) return undefined;
  return metadata.items
    .filter((task) => task && typeof task.subject === 'string')
    .map((task) => ({
      ...task,
      status: ['pending', 'in_progress', 'completed'].includes(task.status) ? task.status : 'pending',
    }));
}
