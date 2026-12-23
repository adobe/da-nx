import { expect } from '@esm-bundle/chai';
import { createSitePacedFetch } from '../../../nx/blocks/media-library/core/rate-limit.js';

function recordingDelay() {
  const calls = [];
  const clock = { t: 0 };
  const now = () => clock.t;
  const wait = (ms) => {
    calls.push(ms);
    clock.t += ms;
    return Promise.resolve();
  };
  return { calls, wait, now, clock };
}

function fakeTimers() {
  const clock = { t: 0 };
  let timers = [];
  const now = () => clock.t;
  const wait = (ms, signal) => new Promise((resolve, reject) => {
    const timer = { at: clock.t + ms, resolve };
    timers.push(timer);
    signal?.addEventListener('abort', () => {
      timers = timers.filter((t) => t !== timer);
      reject(signal.reason);
    }, { once: true });
  });
  const timeout = (ms) => {
    const controller = new AbortController();
    wait(ms).then(() => controller.abort(new DOMException('signal timed out', 'TimeoutError')));
    return controller.signal;
  };
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  const runUntil = async (t) => {
    clock.t = t;
    const due = timers.filter((timer) => timer.at <= t);
    timers = timers.filter((timer) => timer.at > t);
    due.forEach((timer) => timer.resolve());
    await settle();
  };
  const runAll = async () => {
    while (timers.length) {
      await runUntil(Math.max(clock.t, Math.min(...timers.map((timer) => timer.at))));
    }
  };
  return {
    now, wait, timeout, runUntil, runAll, settle,
  };
}

function response(status, headers = {}) {
  return new Response(status === 204 ? null : '{}', { status, headers });
}

const href = (name, site = 'one') => `https://api.aem.live/o/sites/${site}/source/${name}.json`;

describe('createSitePacedFetch', () => {
  it('paces the requests of one site together', async () => {
    const { calls, wait, now } = recordingDelay();
    const fetchFn = async () => response(200);
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    await Promise.all([siteFetch(href('a')), siteFetch(href('b'))]);

    expect(calls).to.deep.equal([500]);
  });

  it('holds back only the requests of the site that got a 429', async () => {
    const { now, wait, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([new URL(url).pathname, now()]);
      count += 1;
      return count === 1 ? response(429, { 'retry-after': '3' }) : response(200);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const all = Promise.all([siteFetch(href('a')), siteFetch(href('b', 'two'))]);
    await settle();
    await runAll();
    await all;

    expect(starts).to.deep.equal([
      ['/o/sites/one/source/a.json', 0],
      ['/o/sites/two/source/b.json', 0],
      ['/o/sites/one/source/a.json', 3000],
    ]);
  });

  it('waits a second after a response near the site limit', async () => {
    const { wait, now } = recordingDelay();
    const starts = [];
    const fetchFn = async () => {
      starts.push(now());
      return response(200, { 'x-ratelimit-rate': '7.0', 'x-ratelimit-limit': '10' });
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    await siteFetch(href('a'));
    await siteFetch(href('b'));

    expect(starts).to.deep.equal([0, 1000]);
  });

  it('tries a request three times, a minute apart, while the site stays rate limited', async () => {
    const { now, wait, timeout, runAll, settle } = fakeTimers();
    const starts = [];
    const fetchFn = async () => {
      starts.push(now());
      return response(429, { 'retry-after': '60' });
    };
    const siteFetch = createSitePacedFetch({
      fetchFn, wait, now, timeout,
    });

    const resp = siteFetch(href('a'));
    await settle();
    await runAll();

    expect((await resp).status).to.equal(429);
    expect(starts).to.deep.equal([0, 60000, 120000]);
  });

  it('gives up on every queued request within 3 minutes while the site stays rate limited', async () => {
    const { now, wait, timeout, runAll, settle } = fakeTimers();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return response(429, { 'retry-after': '60' });
    };
    const siteFetch = createSitePacedFetch({
      fetchFn, wait, now, timeout,
    });
    const settledAt = [];

    const all = Promise.all(Array.from({ length: 10 }, (_, i) => siteFetch(href(`r${i}`))
      .catch(() => settledAt.push(now()))));
    await settle();
    await runAll();
    await all;

    expect(settledAt).to.have.length(10);
    expect(Math.max(...settledAt)).to.be.at.most(180000);
    expect(count).to.equal(3);
  });

  it('gives up at once when the site stays paused past the wait the caller allows', async () => {
    const {
      now, wait, timeout, runAll, settle,
    } = fakeTimers();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return count === 1 ? response(429, { 'retry-after': '60' }) : response(200);
    };
    const siteFetch = createSitePacedFetch({
      fetchFn, wait, now, timeout,
    });

    const first = siteFetch(href('a'));
    await settle();
    const error = await siteFetch(href('b'), { method: 'HEAD' }, { maxWaitMs: 5000 })
      .catch((e) => e);
    const countAtGiveUp = count;
    await runAll();
    await first;

    expect(error.name).to.equal('AbortError');
    expect(countAtGiveUp).to.equal(1);
  });

  it('gives up a waiting request at once when another request pauses the site past its wait', async () => {
    const {
      now, wait, timeout, runAll, settle,
    } = fakeTimers();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return count === 1 ? response(429, { 'retry-after': '60' }) : response(200);
    };
    const siteFetch = createSitePacedFetch({
      fetchFn, wait, now, timeout,
    });

    const first = siteFetch(href('a'));
    const second = siteFetch(href('b'), { method: 'HEAD' }, { maxWaitMs: 5000 })
      .then((r) => r.status, (e) => [e.name, now(), count]);
    await settle();
    const outcome = await Promise.race([second, settle().then(() => 'still waiting')]);
    await runAll();
    await first;

    expect(outcome).to.deep.equal(['AbortError', 0, 1]);
  });

  it('gives up waiting for a free slot once the wait the caller allows has passed', async () => {
    const {
      now, wait, timeout, runUntil, runAll, settle,
    } = fakeTimers();
    let openGate;
    const gate = new Promise((resolve) => { openGate = resolve; });
    const fetchFn = async (url) => {
      if (url.includes('slow')) await gate;
      return response(200);
    };
    const siteFetch = createSitePacedFetch({
      fetchFn, wait, now, timeout,
    });

    const slow = [1, 2, 3, 4].map((i) => siteFetch(href(`slow${i}`)));
    await settle();
    const quick = siteFetch(href('quick'), { method: 'HEAD' }, { maxWaitMs: 200 })
      .then((r) => r.status, (e) => e.name);
    await settle();
    await runUntil(200);
    const outcome = await Promise.race([quick, settle().then(() => 'still waiting')]);
    openGate();
    await runAll();
    await Promise.all(slow);

    expect(outcome).to.equal('TimeoutError');
  });

  it('fails a request the caller aborts at once and does not hold the other requests back', async () => {
    const { now, wait, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([new URL(url).pathname, now()]);
      count += 1;
      if (count === 1) throw new DOMException('signal timed out', 'TimeoutError');
      return response(200);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const all = Promise.all([
      siteFetch(href('a')).then((r) => r.status, (e) => e.name),
      siteFetch(href('b')),
    ]);
    await settle();
    await runAll();
    const [outcome] = await all;

    expect(outcome).to.equal('TimeoutError');
    expect(starts).to.deep.equal([
      ['/o/sites/one/source/a.json', 0],
      ['/o/sites/one/source/b.json', 500],
    ]);
  });

  it('sends a write that fails on the network once', async () => {
    const { wait, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      throw new TypeError('Failed to fetch');
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const error = await siteFetch(href('a'), { method: 'PUT' }).catch((e) => e);

    expect(error.cause instanceof TypeError).to.equal(true);
    expect(count).to.equal(1);
  });

  it('resends a read once after a network error, without a pause', async () => {
    const { now, wait, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([new URL(url).pathname, now()]);
      count += 1;
      if (count === 1) throw new TypeError('Failed to fetch');
      return response(200);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const resp = siteFetch(href('a'));
    await settle();
    await runAll();

    expect((await resp).status).to.equal(200);
    expect(starts).to.deep.equal([
      ['/o/sites/one/source/a.json', 0],
      ['/o/sites/one/source/a.json', 500],
    ]);
  });

  it('gives up on a read after a second network error', async () => {
    const { wait, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      throw new TypeError('Failed to fetch');
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const error = await siteFetch(href('a'), { method: 'HEAD' }).catch((e) => e);

    expect(error.cause instanceof TypeError).to.equal(true);
    expect(count).to.equal(2);
  });

  it('counts the first send of a resent read against the wait the caller allows', async () => {
    const {
      now, wait, timeout, runAll, settle,
    } = fakeTimers();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      await wait(150);
      throw new TypeError('Failed to fetch');
    };
    const siteFetch = createSitePacedFetch({
      fetchFn, wait, now, timeout,
    });
    let settledAt;

    const outcome = siteFetch(href('a'), { method: 'HEAD' }, { maxWaitMs: 200 })
      .then((r) => r.status, (e) => e.name)
      .finally(() => { settledAt = now(); });
    await settle();
    await runAll();

    expect(await outcome).to.equal('TimeoutError');
    expect(settledAt).to.equal(200);
    expect(count).to.equal(1);
  });

  it('does not hold the next request back after a network error', async () => {
    const { now, wait, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([new URL(url).pathname, now()]);
      count += 1;
      if (count === 1) throw new TypeError('Failed to fetch');
      return response(200);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const first = siteFetch(href('a'), { method: 'PUT' }).catch((e) => e);
    await settle();
    const resp = siteFetch(href('b'));
    await settle();
    await runAll();
    await first;

    expect((await resp).status).to.equal(200);
    expect(starts).to.deep.equal([
      ['/o/sites/one/source/a.json', 0],
      ['/o/sites/one/source/b.json', 500],
    ]);
  });

  it('still retries a 429 on a write, since the server did not run it', async () => {
    const { now, wait, runAll, settle } = fakeTimers();
    const statuses = [429, 201];
    let count = 0;
    const fetchFn = async () => {
      const status = statuses[count];
      count += 1;
      return response(status);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const resp = siteFetch(href('a'), { method: 'POST' });
    await settle();
    await runAll();

    expect((await resp).status).to.equal(201);
    expect(count).to.equal(2);
  });

  it('does not retry a 503', async () => {
    const { wait, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return response(503);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });

    const resp = await siteFetch(href('a'));

    expect(resp.status).to.equal(503);
    expect(count).to.equal(1);
  });

  it('passes url and options through to fetchFn', async () => {
    const { wait, now } = recordingDelay();
    const seen = [];
    const fetchFn = async (url, opts) => {
      seen.push({ url, opts });
      return response(204);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, wait, now });
    const opts = { method: 'POST', body: '{}' };

    await siteFetch(href('a'), opts);

    expect(seen).to.deep.equal([{ url: href('a'), opts }]);
  });
});
