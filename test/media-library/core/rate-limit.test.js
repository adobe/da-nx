import { expect } from '@esm-bundle/chai';
import { createPacedFetch, createSitePacedFetch } from '../../../nx/blocks/media-library/core/rate-limit.js';

function recordingDelay() {
  const calls = [];
  const clock = { t: 0 };
  const now = () => clock.t;
  const delay = (ms) => {
    calls.push(ms);
    clock.t += ms;
    return Promise.resolve();
  };
  return { calls, delay, now, clock };
}

function fakeTimers() {
  const clock = { t: 0 };
  let timers = [];
  const now = () => clock.t;
  const delay = (ms) => new Promise((resolve) => { timers.push({ at: clock.t + ms, resolve }); });
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  // Delivers every timer due at t, also the ones that should have fired earlier.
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
  return { now, delay, runUntil, runAll, settle };
}

function response(status, headers = {}) {
  return new Response(status === 204 ? null : '{}', { status, headers });
}

describe('createPacedFetch', () => {
  it('keeps at most maxConcurrent requests in flight', async () => {
    const { delay, now } = recordingDelay();
    let active = 0;
    let maxActive = 0;
    const fetchFn = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      active -= 1;
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, maxConcurrent: 4, delay, now });

    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => pacedFetch(`/r/${i}`)));

    expect(results.every((r) => r.status === 200)).to.be.true;
    expect(maxActive).to.equal(4);
  });

  it('spaces request starts by two counted requests, a preflight and the request', async () => {
    const { calls, delay, now } = recordingDelay();
    const fetchFn = async () => response(200);
    const pacedFetch = createPacedFetch({ fetchFn, countedRate: 4, delay, now });

    await Promise.all([pacedFetch('/a'), pacedFetch('/b'), pacedFetch('/c')]);

    expect(calls.filter((ms) => ms === 500).length).to.be.at.least(2);
  });

  it('starts a request without a timer when the last start is older than the interval', async () => {
    const { calls, delay, now, clock } = recordingDelay();
    const fetchFn = async () => response(200);
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    await pacedFetch('/a');
    clock.t += 1000;
    await pacedFetch('/b');
    clock.t += 5000;
    await pacedFetch('/c');

    expect(calls).to.deep.equal([]);
  });

  it('keeps starts apart when timers fire late', async () => {
    const { now, delay, runUntil, runAll, settle } = fakeTimers();
    const starts = [];
    const fetchFn = async (url) => {
      starts.push([url, now()]);
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const all = Promise.all(['/a', '/b', '/c', '/d'].map((url) => pacedFetch(url)));
    await settle();
    await runUntil(1000);
    await runAll();
    await all;

    expect(starts).to.deep.equal([['/a', 0], ['/b', 1000], ['/c', 1500], ['/d', 2000]]);
  });

  it('holds queued requests back until x-retry-after has passed', async () => {
    const { now, delay, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([url, now()]);
      count += 1;
      return count === 1 ? response(429, { 'x-retry-after': '3' }) : response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const all = Promise.all([pacedFetch('/a'), pacedFetch('/b')]);
    await settle();
    await runAll();
    await all;

    expect(starts).to.deep.equal([['/a', 0], ['/a', 3000], ['/b', 3500]]);
  });

  it('holds every request back for 60 s after a network error', async () => {
    const { now, delay, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([url, now()]);
      count += 1;
      if (count === 1) throw new TypeError('Failed to fetch');
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const all = Promise.all([pacedFetch('/a'), pacedFetch('/b')]);
    await settle();
    await runAll();
    await all;

    expect(starts).to.deep.equal([['/a', 0], ['/a', 60000], ['/b', 60500]]);
  });

  it('fails a timed-out request at once and does not hold the other requests back', async () => {
    const { now, delay, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([url, now()]);
      count += 1;
      if (count === 1) throw new DOMException('signal timed out', 'TimeoutError');
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const all = Promise.all([pacedFetch('/a').then((r) => r.status, (e) => e.name), pacedFetch('/b')]);
    await settle();
    await runAll();
    const [outcome] = await all;

    expect(outcome).to.equal('TimeoutError');
    expect(starts).to.deep.equal([['/a', 0], ['/b', 500]]);
  });

  it('retries a 429 after x-retry-after seconds', async () => {
    const { calls, delay, now } = recordingDelay();
    const statuses = [429, 200];
    let count = 0;
    const fetchFn = async () => {
      const status = statuses[count];
      count += 1;
      return response(status, status === 429 ? { 'x-retry-after': '3' } : {});
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const resp = await pacedFetch('/a');

    expect(resp.status).to.equal(200);
    expect(count).to.equal(2);
    expect(calls).to.include(3000);
  });

  it('retries a 429 without retry-after after 60 s', async () => {
    const { calls, delay, now } = recordingDelay();
    const statuses = [429, 200];
    let count = 0;
    const fetchFn = async () => {
      const status = statuses[count];
      count += 1;
      return response(status);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const resp = await pacedFetch('/a');

    expect(resp.status).to.equal(200);
    expect(calls).to.deep.equal([60000]);
  });

  it('retries a network error after 60 s, since a 429 on the preflight shows up that way', async () => {
    const { calls, delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      if (count === 1) throw new TypeError('Failed to fetch');
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const resp = await pacedFetch('/a');

    expect(resp.status).to.equal(200);
    expect(count).to.equal(2);
    expect(calls).to.deep.equal([60000]);
  });

  it('gives up on network errors after three retries, 60 s apart', async () => {
    const { calls, delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      throw new TypeError('Failed to fetch');
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const error = await pacedFetch('/a').catch((e) => e);

    expect(error).to.be.instanceOf(TypeError);
    expect(count).to.equal(4);
    expect(calls).to.deep.equal([60000, 60000, 60000]);
  });

  it('gives up on every queued request within 3 minutes while the site stays down', async () => {
    const { now, delay, runAll, settle } = fakeTimers();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      throw new TypeError('Failed to fetch');
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });
    const settledAt = [];

    const all = Promise.all(Array.from({ length: 10 }, (_, i) => pacedFetch(`/r/${i}`)
      .catch(() => settledAt.push(now()))));
    await settle();
    await runAll();
    await all;

    expect(settledAt).to.have.length(10);
    expect(Math.max(...settledAt)).to.equal(180000);
    expect(count).to.equal(4);
  });

  it('retries a 503 with backoff', async () => {
    const { calls, delay, now } = recordingDelay();
    const statuses = [503, 503, 200];
    let count = 0;
    const fetchFn = async () => {
      const status = statuses[count];
      count += 1;
      return response(status);
    };
    const pacedFetch = createPacedFetch({ fetchFn, retryDelaysMs: [1000, 2000], delay, now });

    const resp = await pacedFetch('/a');

    expect(resp.status).to.equal(200);
    expect(count).to.equal(3);
    expect(calls).to.include.members([1000, 2000]);
  });

  it('returns the last 429 once maxWaitMs has passed', async () => {
    const { delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return response(429);
    };
    const pacedFetch = createPacedFetch({ fetchFn, maxWaitMs: 120000, delay, now });

    const resp = await pacedFetch('/a');

    expect(resp.status).to.equal(429);
    expect(count).to.equal(3);
  });

  it('gives up at once when the site stays paused past the wait the caller allows', async () => {
    const { calls, delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return response(count === 1 ? 429 : 200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    await pacedFetch('/a', {}, { retry: false, maxWaitMs: 0 });
    const error = await pacedFetch('/b', {}, { maxWaitMs: 5000 }).catch((e) => e);

    expect(error instanceof TypeError).to.equal(true);
    expect(count).to.equal(1);
    expect(calls).to.deep.equal([]);
  });

  it('gives up waiting for a free slot once the wait the caller allows has passed', async () => {
    const { now, delay, runUntil, settle } = fakeTimers();
    let releaseSlow;
    const fetchFn = async (url) => {
      if (url === '/slow') await new Promise((resolve) => { releaseSlow = resolve; });
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, maxConcurrent: 1, delay, now });

    const slow = pacedFetch('/slow');
    await settle();
    const quick = pacedFetch('/quick', {}, { maxWaitMs: 200 }).then((r) => r.status, (e) => e.name);
    await settle();
    await runUntil(200);
    const outcome = await Promise.race([quick, settle().then(() => 'still waiting')]);
    releaseSlow();
    await slow;

    expect(outcome).to.equal('TypeError');
  });

  it('rethrows a network error once the retries are used up', async () => {
    const { delay, now } = recordingDelay();
    const fetchFn = async () => { throw new TypeError('Failed to fetch'); };
    const pacedFetch = createPacedFetch({ fetchFn, retryDelaysMs: [10], delay, now });

    let error;
    try {
      await pacedFetch('/a');
    } catch (e) {
      error = e;
    }

    expect(error).to.be.instanceOf(TypeError);
  });

  it('does not retry a write that may have happened when asked not to', async () => {
    const { delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      if (count === 1) throw new TypeError('Failed to fetch');
      return response(503);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const error = await pacedFetch('/a', { method: 'DELETE' }, { retry: false }).catch((e) => e);
    const resp = await pacedFetch('/b', { method: 'DELETE' }, { retry: false });

    expect(error instanceof TypeError).to.equal(true);
    expect(resp.status).to.equal(503);
    expect(count).to.equal(2);
  });

  it('holds the next request back for 60 s after a write fails with a network error', async () => {
    const { calls, delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      if (count === 1) throw new TypeError('Failed to fetch');
      return response(200);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    await pacedFetch('/a', { method: 'POST' }, { retry: false }).catch(() => {});
    const resp = await pacedFetch('/b');

    expect(resp.status).to.equal(200);
    expect(count).to.equal(2);
    expect(calls).to.deep.equal([60000]);
  });

  it('still retries a 429 when asked not to retry, since the server did not run it', async () => {
    const { delay, now } = recordingDelay();
    const statuses = [429, 201];
    let count = 0;
    const fetchFn = async () => {
      const status = statuses[count];
      count += 1;
      return response(status);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const resp = await pacedFetch('/a', { method: 'POST' }, { retry: false });

    expect(resp.status).to.equal(201);
    expect(count).to.equal(2);
  });

  it('does not retry other statuses', async () => {
    const { delay, now } = recordingDelay();
    let count = 0;
    const fetchFn = async () => {
      count += 1;
      return response(404);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });

    const resp = await pacedFetch('/a');

    expect(resp.status).to.equal(404);
    expect(count).to.equal(1);
  });

  it('passes url and options through to fetchFn', async () => {
    const { delay, now } = recordingDelay();
    const seen = [];
    const fetchFn = async (url, opts) => {
      seen.push({ url, opts });
      return response(204);
    };
    const pacedFetch = createPacedFetch({ fetchFn, delay, now });
    const opts = { method: 'POST', body: '{}' };

    await pacedFetch('https://api.aem.live/o/sites/s/source/a.json', opts);

    expect(seen).to.deep.equal([{ url: 'https://api.aem.live/o/sites/s/source/a.json', opts }]);
  });
});

describe('createSitePacedFetch', () => {
  it('holds back only the requests of the site that got a 429', async () => {
    const { now, delay, runAll, settle } = fakeTimers();
    const starts = [];
    let count = 0;
    const fetchFn = async (url) => {
      starts.push([new URL(url).pathname, now()]);
      count += 1;
      return count === 1 ? response(429, { 'x-retry-after': '3' }) : response(200);
    };
    const siteFetch = createSitePacedFetch({ fetchFn, delay, now });

    const all = Promise.all([
      siteFetch('https://api.aem.live/o/sites/one/source/a.json'),
      siteFetch('https://api.aem.live/o/sites/two/source/b.json'),
    ]);
    await settle();
    await runAll();
    await all;

    expect(starts).to.deep.equal([
      ['/o/sites/one/source/a.json', 0],
      ['/o/sites/two/source/b.json', 0],
      ['/o/sites/one/source/a.json', 3000],
    ]);
  });

  it('paces the requests of one site together', async () => {
    const { calls, delay, now } = recordingDelay();
    const fetchFn = async () => response(200);
    const siteFetch = createSitePacedFetch({ fetchFn, delay, now });

    await Promise.all([
      siteFetch('https://api.aem.live/o/sites/one/source/a.json'),
      siteFetch('https://api.aem.live/o/sites/one/source/b.json'),
    ]);

    expect(calls).to.deep.equal([500]);
  });

  it('waits a second after a response near the site limit', async () => {
    const { delay, now } = recordingDelay();
    const starts = [];
    const fetchFn = async () => {
      starts.push(now());
      return response(200, { 'x-ratelimit-rate': '7.0', 'x-ratelimit-limit': '10' });
    };
    const siteFetch = createSitePacedFetch({ fetchFn, delay, now });

    await siteFetch('https://api.aem.live/o/sites/one/source/a.json');
    await siteFetch('https://api.aem.live/o/sites/one/source/b.json');

    expect(starts).to.deep.equal([0, 1000]);
  });
});
