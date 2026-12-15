export function extractTaskList(metadata) {
  if (metadata?.type !== 'task_list_update' || !Array.isArray(metadata.items)) return undefined;
  return metadata.items
    .filter((task) => task && typeof task.subject === 'string')
    .map((task) => ({
      ...task,
      status: ['pending', 'in_progress', 'completed'].includes(task.status) ? task.status : 'pending',
    }));
}
