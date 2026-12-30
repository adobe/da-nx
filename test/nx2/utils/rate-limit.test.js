import { expect } from '@esm-bundle/chai';
import {
  createLimiter, withRetry, pacedFetch, getSitePause, sleep,
} from '../../../nx2/utils/rate-limit.js';
import { AEM_API, HLX_ADMIN } from '../../../nx2/utils/utils.js';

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
  it('spaces starts by the rate', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const starts = [];
    for (let i = 0; i < 4; i += 1) {
      await limit(async () => { starts.push(clock.t); });
    }
    expect(starts).to.deep.equal([0, 200, 400, 600]);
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

  it('tells its pause listeners how long a new pause holds, until they unsubscribe', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const pauses = [];
    const unsubscribe = limit.onPause((ms) => pauses.push(ms));
    limit.pause(30000);
    unsubscribe();
    limit.pause(60000);
    expect(pauses).to.deep.equal([30000]);
  });

  it('keeps the pause and tells the other listeners when one of them throws', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    const pauses = [];
    limit.onPause(() => { throw new Error('gone'); });
    limit.onPause((ms) => pauses.push(ms));
    limit.pause(30000);
    expect(pauses).to.deep.equal([30000]);
    expect(limit.pausedFor()).to.equal(30000);
  });

  it('gives up at once when a pause would hold the start past the deadline', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    limit.pause(60000);
    let ran = false;
    let error;
    try {
      await limit(async () => { ran = true; }, { deadline: 30000 });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('WaitTooLong');
    expect(error?.waitMs).to.equal(60000);
    expect(ran).to.equal(false);
    expect(clock.t).to.equal(0);
  });

  it('waits out a pause that ends before the deadline', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    limit.pause(30000);
    const starts = [];
    await limit(async () => { starts.push(clock.t); }, { deadline: 30000 });
    expect(starts).to.deep.equal([30000]);
  });

  it('gives up when no slot frees before the deadline, and lets the next call have it', async () => {
    const limit = createLimiter({ rate: 1000, maxInFlight: 1 });
    let finish;
    const busy = limit(() => new Promise((resolve) => { finish = resolve; }));
    const start = Date.now();
    const error = await limit(async () => {}, { deadline: start + 50 }).catch((e) => e);
    expect(error?.name).to.equal('WaitTooLong');
    expect(Date.now() - start).to.be.below(1000);
    finish();
    await busy;
    let ran = false;
    await limit(async () => { ran = true; });
    expect(ran).to.equal(true);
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
    limit.onPause((ms) => pauses.push(ms));
    const responses = [tooMany(), new Response('ok')];
    const resp = await withRetry(async () => {
      starts.push(clock.t);
      return responses.shift();
    }, { limit });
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

  it('throws a TypeError at once, without pausing the site or trying again', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    let calls = 0;
    let error;
    try {
      await withRetry(async () => {
        calls += 1;
        throw new TypeError('Failed to fetch');
      }, { limit });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('TypeError');
    expect(calls).to.equal(1);
    expect(clock.t).to.equal(0);
    expect(limit.pausedFor()).to.equal(0);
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

  it('gives up without another try when the pause of a 429 ends after the deadline', async () => {
    const clock = fakeClock();
    const limit = createLimiter({ rate: 5, wait: clock.wait, now: clock.now });
    let calls = 0;
    let error;
    try {
      await withRetry(async () => {
        calls += 1;
        return tooMany();
      }, { limit, deadline: 30000 });
    } catch (e) {
      error = e;
    }
    expect(error?.name).to.equal('WaitTooLong');
    expect(error?.waitMs).to.equal(60000);
    expect(calls).to.equal(1);
    expect(clock.t).to.equal(0);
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

describe('pacedFetch', () => {
  let originalFetch;
  let sent;
  let respond;
  let count = 0;

  const newSite = () => {
    count += 1;
    return { org: 'org', site: `paced-${count}` };
  };
  const siteUrl = ({ org, site }) => `${AEM_API}/${org}/sites/${site}/source/index.html`;

  beforeEach(() => {
    originalFetch = window.fetch;
    sent = [];
    respond = async () => new Response('ok');
    window.fetch = async (url, opts) => {
      sent.push({ url: url.toString(), opts, at: Date.now() });
      return respond(url, opts);
    };
  });

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it('paces the requests to one Helix 6 site on the API', async () => {
    const url = siteUrl(newSite());
    await pacedFetch({ url });
    await pacedFetch({ url });
    expect(sent.length).to.equal(2);
    expect(sent[1].at - sent[0].at).to.be.at.least(190);
  });

  it('sends other URLs at once', async () => {
    const urls = [
      `${HLX_ADMIN}/status/org/site/main/index`,
      `${AEM_API}/org/source/`,
      'https://example.com/foo',
      'https://example.com/foo',
    ];
    for (const url of urls) {
      await pacedFetch({ url });
    }
    expect(sent.length).to.equal(4);
    expect(sent[3].at - sent[0].at).to.be.below(100);
  });

  it('sends the request with its options', async () => {
    const opts = { method: 'POST', body: 'x' };
    await pacedFetch({ url: siteUrl(newSite()), opts });
    expect(sent[0].opts).to.equal(opts);
  });

  it('tries a 429 again after its retry-after, also for a POST', async () => {
    const responses = [new Response('', { status: 429, headers: { 'retry-after': '1' } }), new Response('ok')];
    respond = async () => responses.shift();
    const resp = await pacedFetch({ url: siteUrl(newSite()), opts: { method: 'POST' } });
    expect(resp.status).to.equal(200);
    expect(sent.length).to.equal(2);
    expect(sent[1].at - sent[0].at).to.be.at.least(990);
  });

  it('answers a 429 without sending when the site stays paused past maxWaitMs', async () => {
    const url = siteUrl(newSite());
    respond = async () => tooMany();
    const first = await pacedFetch({ url, maxWaitMs: 1000 });
    const second = await pacedFetch({ url, maxWaitMs: 1000 });
    expect(first.status).to.equal(429);
    expect(sent.length).to.equal(1);
    expect(second.status).to.equal(429);
    expect(Number(second.headers.get('retry-after'))).to.be.within(59, 60);
  });

  it('lets a request that is running finish after maxWaitMs', async () => {
    respond = (url, opts) => new Promise((resolve, reject) => {
      opts?.signal?.addEventListener('abort', () => reject(opts.signal.reason));
      setTimeout(() => resolve(new Response('ok')), 100);
    });
    const resp = await pacedFetch({ url: siteUrl(newSite()), maxWaitMs: 20 });
    expect(resp.status).to.equal(200);
  });

  it('stops waiting when the signal of its options aborts', async () => {
    const url = siteUrl(newSite());
    respond = async () => tooMany();
    await pacedFetch({ url, maxWaitMs: 1000 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const start = Date.now();
    const error = await pacedFetch({ url, opts: { signal: controller.signal } }).catch((e) => e);
    expect(error?.name).to.equal('AbortError');
    expect(Date.now() - start).to.be.below(1000);
    expect(sent.length).to.equal(1);
  });

  it('shares the pause of a 429 with getSitePause for that site only, whatever its case', async () => {
    const { org, site } = newSite();
    const pause = getSitePause({ org: org.toUpperCase(), site: site.toUpperCase() });
    const pauses = [];
    pause.onPause((ms) => pauses.push(ms));
    respond = async () => tooMany();
    await pacedFetch({ url: siteUrl({ org, site }), maxWaitMs: 1000 });
    expect(pause.pausedFor()).to.be.within(59000, 60000);
    expect(pauses.length).to.equal(1);
    expect(pauses[0]).to.be.within(59000, 60000);
    expect(getSitePause(newSite()).pausedFor()).to.equal(0);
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
