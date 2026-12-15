import { source, fromPath } from '../../utils/api.js';

export class Queue {
  constructor(callback, maxConcurrent = 500, onError = null, throttle = null) {
    this.queue = [];
    this.activeCount = 0;
    this.maxConcurrent = maxConcurrent;
    this.throttle = throttle;
    this.callback = callback;

    this.push = this.push.bind(this);
    this.processQueue = this.processQueue.bind(this);
    this.processItem = this.processItem.bind(this);
    this.onError = onError;
  }

  async push(data) {
    this.queue.push(data);
    await this.processQueue();
  }

  async processQueue() {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const item = this.queue.shift();
      await this.processItem(item);
    }
  }

  async processItem(item) {
    this.activeCount += 1;
    try {
      await this.callback(item);
    } catch (e) {
      if (this.onError) {
        this.onError(item, e);
      } else {
        throw e;
      }
    } finally {
      if (this.throttle) {
        await new Promise((resolve) => {
          setTimeout(() => { resolve(); }, this.throttle);
        });
      }
      this.activeCount -= 1;
      await this.processQueue();
    }
  }
}

async function getChildren(path, { limit, signal } = {}) {
  const files = [];
  const folders = [];
  let continuationToken = null;
  let error;

  do {
    const opts = { ...fromPath(path), continuationToken };
    const list = () => source.list(opts);
    let result;
    try {
      // A Helix 6 list goes straight to the API: preflight and call count as two requests.
      result = limit ? await limit(list, { signal, cost: 2 }) : await list();
    } catch (e) {
      if (e?.name !== 'AbortError') error = { path, status: 0 };
      break;
    }
    if (!result.ok) {
      error = { path, status: result.status };
      break;
    }

    result.items.forEach((child) => {
      if (!child.name) {
        // eslint-disable-next-line no-console
        console.log(`This folder has a child with an empty name: ${child.path}`);
        return;
      }
      if (child.ext) {
        files.push(child);
      } else {
        folders.push(child.path);
      }
    });

    continuationToken = result.continuationToken;
  } while (continuationToken);

  return { files, folders, error };
}

function calculateCrawlTime(startTime) {
  const crawlTime = Date.now() - startTime;
  return String(crawlTime / 1000).substring(0, 4);
}

/**
 * Assign the project to an employee.
 * @param {Object} options - The crawl options.
 * @param {string|string[]} options.path - The parent path(s) to crawl.
 * @param {Object[]} options.files - Optional array of file objects to include in the crawl.
 * @param {function} options.callback - The callback to run when a file is found.
 * @param {number} options.concurrent - The amount of concurrent requests for the callback queue.
 * @param {number} options.throttle - How much to throttle the crawl.
 * @param {function} [options.limit] - Runs each list request: (task, { signal, cost }) => result.
 */
export function crawl({
  path, files: initialFiles = [], callback, concurrent, throttle = 100, limit,
}) {
  let time;
  let isCanceled = false;
  const files = [...initialFiles];
  const errors = [];
  const listErrors = [];
  const controller = new AbortController();
  const folders = Array.isArray(path) ? [...path] : [path];
  const inProgress = [];
  const startTime = Date.now();
  const queue = new Queue(callback, concurrent, (item, err) => errors.push({ item, err }));

  const results = new Promise((resolve) => {
    if (callback && initialFiles.length > 0) {
      Promise.allSettled(initialFiles.map((file) => queue.push(file)));
    }

    const interval = setInterval(async () => {
      if (folders.length > 0) {
        inProgress.push(true);
        const currentPath = folders.pop();
        const children = await getChildren(currentPath, { limit, signal: controller.signal });
        if (children.error) listErrors.push(children.error);
        files.push(...children.files);
        folders.push(...children.folders);
        if (callback && children.files.length > 0) {
          await Promise.allSettled(children.files.map((file) => queue.push(file)));
        }
        inProgress.pop();
      }
      if ((inProgress.length === 0 && folders.length === 0) || isCanceled) {
        time = calculateCrawlTime(startTime);
        clearInterval(interval);
        resolve(files);
      }
    }, throttle);
  });

  const getDuration = () => {
    if (time) return time;
    return calculateCrawlTime(startTime);
  };

  const getCallbackErrors = () => errors;

  const getListErrors = () => listErrors;

  const cancelCrawl = () => {
    isCanceled = true;
    controller.abort();
  };
  return {
    results, getDuration, cancelCrawl, getCallbackErrors, getListErrors,
  };
}
