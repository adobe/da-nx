const DISMISSED_TASKS_PREFIX = 'nx2:chat-ao:dismissed-tasks:';

function getDismissalKey({ scope, episodeId, batchId }) {
  if (!scope || !episodeId) return undefined;
  const key = `${DISMISSED_TASKS_PREFIX}${scope}:${episodeId}`;
  return batchId ? `${key}:${encodeURIComponent(batchId)}` : key;
}

export function loadDismissedTaskIds({
  scope, episodeId, batchId, legacy = false,
}) {
  const key = getDismissalKey({ scope, episodeId, batchId });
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
  scope, episodeId, batchId, taskIds,
}) {
  const key = getDismissalKey({ scope, episodeId, batchId });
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

export function updateTaskBatches({
  batches = [], tasks, turnId, anchorId, label, promptIndex, createdSubjects = [],
}) {
  if (!tasks?.length) return batches;
  const current = batches.find((batch) => batch.id === turnId);
  const owners = new Map();
  batches.forEach((batch) => batch.tasks.forEach((task) => {
    owners.set(String(task.id ?? task.subject), { batch, task });
  }));
  const createdIds = new Set(createdSubjects.flatMap((subject) => {
    const matches = tasks.filter((task) => task.subject === subject);
    const task = matches.find((item) => !owners.has(String(item.id ?? item.subject)))
      ?? matches.find((item) => {
        const old = owners.get(String(item.id ?? item.subject))?.task;
        return old && (old.subject !== item.subject || old.status !== item.status);
      })
      ?? matches.find((item) => current?.tasks.some((old) => (
        String(old.id ?? old.subject) === String(item.id ?? item.subject)
      )))
      ?? matches.at(-1);
    return task ? [String(task.id ?? task.subject)] : [];
  }));
  const updates = new Map();
  tasks.forEach((task) => {
    const id = String(task.id ?? task.subject);
    const currentTask = current?.tasks.find((item) => String(item.id ?? item.subject) === id);
    const owner = currentTask ? { batch: current, task: currentTask } : owners.get(id);
    const recreated = owner && owner.batch.id !== turnId && createdIds.has(id);
    const batchId = !owner || recreated ? turnId : owner.batch.id;
    const items = updates.get(batchId) ?? [];
    items.push(task);
    updates.set(batchId, items);
  });
  const updated = batches.map((batch) => {
    const items = updates.get(batch.id);
    if (!items) return batch;
    const replacements = new Map(items.map((task) => [String(task.id ?? task.subject), task]));
    const oldIds = new Set(batch.tasks.map((task) => String(task.id ?? task.subject)));
    return {
      ...batch,
      tasks: [
        ...batch.tasks.map((task) => replacements.get(String(task.id ?? task.subject)) ?? task),
        ...items.filter((task) => !oldIds.has(String(task.id ?? task.subject))),
      ],
    };
  });
  if (!current && updates.has(turnId)) {
    return [...updated, {
      id: turnId,
      anchorId,
      label,
      tasks: updates.get(turnId),
      ...(promptIndex >= 0 && { promptIndex }),
    }];
  }
  return updated;
}

export function restoreTaskBatches({ messages }) {
  if (messages.some((message) => message.toolCall?.taskBatch)) {
    return messages.flatMap((message) => (
      message.toolCall?.taskBatch ? [message.toolCall.taskBatch] : []
    ));
  }
  return messages.reduce((batches, message, index) => {
    if (!message.toolCall?.tasks) return batches;
    const anchorId = message.toolCall.toolCallId ?? message.toolCall.turnId ?? `history:${index}`;
    return updateTaskBatches({
      batches,
      tasks: message.toolCall.tasks,
      turnId: message.toolCall.turnId ?? anchorId,
      anchorId,
      label: messages.slice(0, index).findLast((item) => item.role === 'user')?.content,
      createdSubjects: message.toolCall.tasks.filter((task) => {
        const previous = batches.flatMap((batch) => batch.tasks)
          .findLast((item) => String(item.id ?? item.subject) === String(task.id ?? task.subject));
        return previous && previous.subject !== task.subject;
      }).map((task) => task.subject),
    });
  }, []);
}
