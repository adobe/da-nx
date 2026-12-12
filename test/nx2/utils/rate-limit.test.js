import { expect } from '@esm-bundle/chai';
import {
  createLimiter, withRetry, getSiteLimiter, sleep,
} from '../../../nx2/utils/rate-limit.js';
import { HLX_ADMIN } from '../../../nx2/utils/utils.js';

function fakeClock() {
  const clock = { t: 0 };
  clock.now = () => clock.t;
  clock.wait = async (ms) => { clock.t += ms; };
  return clock;
}

const tooMany = () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
const rated = (rate) => new Response('', {
  headers: { 'x-ratelimit-rate': rate, 'x-ratelimit-limit': '10' },
});

describe('createLimiter', () => {
  it('spaces starts by the cost of each request', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const starts = [];
    for (const cost of [1, 2, 1, 1]) {
      await limit(async () => { starts.push(clock.t); }, { cost });
    }
    expect(starts).to.deep.equal([0, 200, 600, 800]);
  });

  it('waits at least a second after a result whose site rate reaches 70% of the limit', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const starts = [];
    for (const rate of ['7.0', '6.9', '1.0']) {
      await limit(async () => {
        starts.push(clock.t);
        return rated(rate);
      });
    }
    await limit(async () => { starts.push(clock.t); });
    expect(starts).to.deep.equal([0, 1000, 1200, 1400]);
  });

  it('keeps its pace on a low rate reading and on results without readable rate headers', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const results = [
      rated('0.1'),
      new Response('', { headers: { 'x-ratelimit-rate': '9' } }),
      { ok: true, headers: { 'x-ratelimit-rate': '9', 'x-ratelimit-limit': '10' } },
      { ok: true, items: [] },
      undefined,
    ];
    const starts = [];
    for (const result of results) {
      await limit(async () => {
        starts.push(clock.t);
        return result;
      });
    }
    expect(starts).to.deep.equal([0, 200, 400, 600, 800]);
  });

  it('caps the requests in flight', async () => {
    const clock = fakeClock();
    const limit = createLimiter({
      rate: 1000, maxInFlight: 2, wait: clock.wait, now: clock.now,
    });
    let active = 0;
    let maxActive = 0;
    const task = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      active -= 1;
    };
    await Promise.all([1, 2, 3, 4, 5].map(() => limit(task)));
    expect(maxActive).to.equal(2);
  });

  it('holds new starts during a pause, also for tasks already waiting', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    limit.pause(60000);
    expect(limit.pausedFor()).to.equal(60000);
    const starts = [];
    await Promise.all([1, 2].map(() => limit(async () => { starts.push(clock.t); })));
    expect(starts).to.deep.equal([60000, 60200]);
    expect(limit.pausedFor()).to.equal(0);
  });

  it('never runs a task whose signal aborts right after it gets a slot', async () => {
    const controller = new AbortController();
    const limit = createLimiter();
    let ran = false;
    const pending = limit(async () => { ran = true; }, { signal: controller.signal });
    controller.abort();
    let error;
    try {
      await pending;
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(ran).to.equal(false);
  });

  it('never runs a task whose signal aborts while it waits', async () => {
    const controller = new AbortController();
    const clock = fakeClock();
    const wait = async (ms) => {
      controller.abort();
      await clock.wait(ms);
    };
    const limit = createLimiter({ rate: 5, wait, now: clock.now });
    limit.pause(1000);
    let ran = false;
    let error;
    try {
      await limit(async () => { ran = true; }, { signal: controller.signal });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(ran).to.equal(false);
  });

  it('settles at once when the signal aborts during a pause', async () => {
    const controller = new AbortController();
    const limit = createLimiter();
    limit.pause(5000);
    const start = Date.now();
    setTimeout(() => controller.abort(), 20);
    let error;
    try {
      await limit(async () => {}, { signal: controller.signal });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(Date.now() - start).to.be.below(1000);
  });

  it('removes its abort listener when a wait ends', async () => {
    const { signal } = new AbortController();
    const listeners = new Set();
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = (type, fn, opts) => {
      listeners.add(fn);
      add(type, fn, opts);
    };
    signal.removeEventListener = (type, fn, opts) => {
      listeners.delete(fn);
      remove(type, fn, opts);
    };
    const limit = createLimiter();
    limit.pause(30);
    await limit(async () => {}, { signal });
    expect(listeners.size).to.equal(0);
  });

  it('settles at once when the signal aborts while waiting for a slot', async () => {
    const controller = new AbortController();
    const limit = createLimiter({ rate: 1000, maxInFlight: 1 });
    let finish;
    const busy = limit(() => new Promise((resolve) => { finish = resolve; }));
    let ran = false;
    const waiting = limit(async () => { ran = true; }, { signal: controller.signal })
      .catch((e) => e.name);
    controller.abort();
    expect(await waiting).to.equal('AbortError');
    finish();
    await busy;
    await limit(async () => {});
    expect(ran).to.equal(false);
  });
});

describe('sleep', () => {
  it('resolves after the wait', async () => {
    const start = Date.now();
    await sleep(30);
    expect(Date.now() - start).to.be.at.least(25);
  });

  it('settles at once when the signal aborts', async () => {
    const controller = new AbortController();
    const start = Date.now();
    setTimeout(() => controller.abort(), 20);
    let error;
    try {
      await sleep(5000, controller.signal);
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(Date.now() - start).to.be.below(1000);
  });
});

describe('withRetry', () => {
  it('pauses the limiter for retry-after on a 429 and tries again', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const starts = [];
    const pauses = [];
    const responses = [tooMany(), new Response('ok')];
    const resp = await withRetry(async () => {
      starts.push(clock.t);
      return responses.shift();
    }, { limit, onPause: (ms) => pauses.push(ms) });
    expect(resp.status).to.equal(200);
    expect(starts).to.deep.equal([0, 60000]);
    expect(pauses).to.deep.equal([60000]);
  });

  it('pauses 60 s on a 429 whose headers it can\'t read', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const starts = [];
    const responses = [{ status: 429, headers: { 'retry-after': '5' } }, new Response('ok')];
    const resp = await withRetry(async () => {
      starts.push(clock.t);
      return responses.shift();
    }, { limit });
    expect(resp.status).to.equal(200);
    expect(starts).to.deep.equal([0, 60000]);
  });

  it('reports a pause the call has to wait for, also when another call started it', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const pauses = [];
    limit.pause(30000);
    const resp = await withRetry(async () => new Response('ok'), {
      limit,
      onPause: (ms) => pauses.push(ms),
    });
    expect(resp.status).to.equal(200);
    expect(pauses).to.deep.equal([30000]);
    expect(clock.t).to.equal(30000);
  });

  it('does not report a pause once the signal has aborted', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const controller = new AbortController();
    controller.abort();
    limit.pause(30000);
    const pauses = [];
    let error;
    try {
      await withRetry(async () => new Response('ok'), {
        limit,
        signal: controller.signal,
        onPause: (ms) => pauses.push(ms),
      });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(pauses).to.deep.equal([]);
  });

  it('treats a TypeError as a rate limit and waits 60 s before trying again', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const starts = [];
    let calls = 0;
    const resp = await withRetry(async () => {
      starts.push(clock.t);
      calls += 1;
      if (calls === 1) throw new TypeError('Failed to fetch');
      return new Response('ok');
    }, { limit });
    expect(resp.status).to.equal(200);
    expect(starts).to.deep.equal([0, 60000]);
  });

  it('returns the last 429 once the retries are used up', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    let calls = 0;
    const resp = await withRetry(async () => {
      calls += 1;
      return tooMany();
    }, { limit, retries: 2 });
    expect(resp.status).to.equal(429);
    expect(calls).to.equal(3);
    expect(limit.pausedFor()).to.equal(60000);
  });

  it('throws the last TypeError once the retries are used up', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    let calls = 0;
    let error;
    try {
      await withRetry(async () => {
        calls += 1;
        throw new TypeError('Failed to fetch');
      }, { limit, retries: 2 });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('TypeError');
    expect(calls).to.equal(3);
    expect(clock.t).to.be.at.least(120000);
    expect(limit.pausedFor()).to.equal(60000);
  });

  it('holds a queued call for the pause of a 429 that comes back after the pacing interval', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, maxInFlight: 1, wait: clock.wait, now: clock.now });
    const starts = [];
    const first = withRetry(async () => {
      clock.t += 500;
      return tooMany();
    }, { limit, retries: 0 });
    const second = limit(async () => { starts.push(clock.t); });
    await Promise.all([first, second]);
    expect(starts).to.deep.equal([60500]);
  });

  it('holds a queued call for the pause of a TypeError that comes after the pacing interval', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, maxInFlight: 1, wait: clock.wait, now: clock.now });
    const starts = [];
    const first = withRetry(async () => {
      clock.t += 500;
      throw new TypeError('Failed to fetch');
    }, { limit, retries: 0 }).catch(() => {});
    const second = limit(async () => { starts.push(clock.t); });
    await Promise.all([first, second]);
    expect(starts).to.deep.equal([60500]);
  });

  it('returns other errors at once', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    let calls = 0;
    const resp = await withRetry(async () => {
      calls += 1;
      return new Response('', { status: 500 });
    }, { limit });
    expect(resp.status).to.equal(500);
    expect(calls).to.equal(1);
    expect(clock.t).to.equal(0);
  });

  it('stops when the signal aborts during the pause', async () => {
    const controller = new AbortController();
    const clock = fakeClock();
    const wait = async (ms) => {
      controller.abort();
      await clock.wait(ms);
    };
    const limit = createLimiter({ rate: 5, wait, now: clock.now });
    let calls = 0;
    let error;
    try {
      await withRetry(async () => {
        calls += 1;
        return tooMany();
      }, { limit, signal: controller.signal });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('AbortError');
    expect(calls).to.equal(1);
  });
});

describe('getSiteLimiter', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = window.fetch;
    window.fetch = async (url) => {
      const href = url.toString();
      if (href === `${HLX_ADMIN}/ping/org/hlx6-site`) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (href === `${HLX_ADMIN}/ping/org/down-site`) throw new TypeError('Failed to fetch');
      return new Response('');
    };
  });

  afterEach(() => {
    window.fetch = originalFetch;
    localStorage.removeItem('hlx6-upgrade');
  });

  it('shares one limiter per Helix 6 site', async () => {
    const first = await getSiteLimiter({ org: 'org', site: 'hlx6-site' });
    const second = await getSiteLimiter({ org: 'org', site: 'hlx6-site' });
    expect(first).to.be.a('function');
    expect(second).to.equal(first);
  });

  it('returns nothing for a legacy DA site', async () => {
    expect(await getSiteLimiter({ org: 'org', site: 'legacy-site' })).to.equal(undefined);
  });

  it('treats a failed site check as a legacy DA site', async () => {
    expect(await getSiteLimiter({ org: 'org', site: 'down-site' })).to.equal(undefined);
  });
});

describe('rate-limit.js in a worker', () => {
  it('loads without window, so a worker can pace its requests', async () => {
    const moduleHref = new URL('../../../nx2/utils/rate-limit.js', import.meta.url).href;
    const source = `import { createLimiter } from '${moduleHref}'; postMessage(typeof createLimiter);`;
    const blobHref = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(blobHref, { type: 'module' });
    const loaded = await new Promise((resolve) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (e) => {
        e.preventDefault();
        resolve('error');
      };
    });
    worker.terminate();
    URL.revokeObjectURL(blobHref);

    expect(loaded).to.equal('function');
  });
});
