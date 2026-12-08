const MAX_PAUSE_MS = 60000;
const MAX_PAUSES = 2;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createLimiter({
  budget, windowMs, wait = sleep, now = () => Date.now(),
}) {
  const starts = [];
  let pausedUntil = 0;

  const delayFor = (cost) => {
    const time = now();
    while (starts.length && starts[0].at <= time - windowMs) starts.shift();
    const used = starts.reduce((sum, start) => sum + start.cost, 0);
    const windowDelay = starts.length && used + cost > budget ? starts[0].at + windowMs - time : 0;
    return Math.max(pausedUntil - time, windowDelay);
  };

  const limit = async (task, { cost }) => {
    for (let delay = delayFor(cost); delay > 0; delay = delayFor(cost)) {
      // eslint-disable-next-line no-await-in-loop
      await wait(delay);
    }
    starts.push({ at: now(), cost });
    return task();
  };

  limit.pause = (ms) => { pausedUntil = Math.max(pausedUntil, now() + ms); };

  return limit;
}

const pauseFor = (result) => {
  const seconds = Number(result?.headers?.get?.('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, MAX_PAUSE_MS) : MAX_PAUSE_MS;
};

// A 429 on the preflight reaches the page as a TypeError, so both pause the limiter.
export async function withPauses(limit, task, { cost, onWait, pauses = MAX_PAUSES }) {
  const outcome = await limit(task, { cost })
    .then((result) => ({ result }), (error) => ({ error }));
  const limited = outcome.error instanceof TypeError || outcome.result?.status === 429;
  if (!limited || !pauses) {
    if (outcome.error) throw outcome.error;
    return outcome.result;
  }
  const ms = outcome.error ? MAX_PAUSE_MS : pauseFor(outcome.result);
  limit.pause(ms);
  onWait?.(Math.ceil(ms / 1000));
  return withPauses(limit, task, { cost, onWait, pauses: pauses - 1 });
}
