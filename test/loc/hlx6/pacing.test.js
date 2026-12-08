import { expect } from '@esm-bundle/chai';
import { createLimiter, withRetry } from '../../../nx/blocks/loc/utils/source.js';

function fakeClock() {
  let time = 0;
  return {
    now: () => time,
    wait: async (ms) => { time += ms; },
  };
}

function timerClock() {
  let time = 0;
  const timers = [];
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  return {
    now: () => time,
    wait: (ms) => new Promise((resolve) => { timers.push({ at: time + ms, resolve }); }),
    async runUntil(done) {
      let finished = false;
      const finish = () => { finished = true; };
      done.then(finish, finish);
      while (!finished) {
        // eslint-disable-next-line no-await-in-loop
        await settle();
        if (timers.length) {
          timers.sort((a, b) => a.at - b.at);
          const next = timers.shift();
          time = Math.max(time, next.at);
          next.resolve();
        }
      }
      return done;
    },
  };
}

const tick = () => new Promise((resolve) => { setTimeout(resolve, 5); });

describe('loc source pacing', () => {
  describe('createLimiter', () => {
    it('never runs more than maxInFlight tasks at once', async () => {
      const limit = createLimiter({ maxInFlight: 2, minIntervalMs: 0 });
      let active = 0;
      let peak = 0;
      const task = async () => {
        active += 1;
        peak = Math.max(peak, active);
        await tick();
        active -= 1;
        return 'done';
      };
      const results = await Promise.all(Array.from({ length: 6 }, () => limit(task)));
      expect(results).to.deep.equal(Array(6).fill('done'));
      expect(peak).to.equal(2);
    });

    it('spaces task starts by minIntervalMs', async () => {
      const clock = timerClock();
      const limit = createLimiter({ maxInFlight: 4, minIntervalMs: 125, ...clock });
      const starts = [];
      const done = Promise.all(Array.from({ length: 4 }, () => limit(async () => {
        starts.push(clock.now());
      })));
      await clock.runUntil(done);
      expect(starts).to.deep.equal([0, 125, 250, 375]);
    });

    it('keeps spacing starts when a pause ends', async () => {
      const clock = timerClock();
      const limit = createLimiter({ maxInFlight: 4, minIntervalMs: 125, ...clock });
      const starts = [];
      const done = Promise.all(Array.from({ length: 13 }, () => limit(async () => {
        starts.push(clock.now());
        if (starts.length === 1) limit.pause(5000);
      })));
      await clock.runUntil(done);
      expect(starts).to.have.length(13);
      expect(starts.slice(1).every((start) => start >= 5000)).to.equal(true);
      const gaps = starts.slice(1).map((start, i) => start - starts[i]);
      expect(Math.min(...gaps)).to.be.at.least(125);
    });

    it('gives the start slot of a request cancelled while queued to the next one', async () => {
      const clock = timerClock();
      const limit = createLimiter({ maxInFlight: 4, minIntervalMs: 125, ...clock });
      const starts = [];
      const controller = new AbortController();
      const task = (name) => async () => { starts.push([name, clock.now()]); };
      const done = Promise.allSettled([
        limit(task('first')),
        limit(task('cancelled'), { signal: controller.signal }),
        limit(task('next')),
      ]);
      controller.abort();
      const results = await clock.runUntil(done);
      expect(results.map(({ status }) => status)).to.deep.equal(['fulfilled', 'rejected', 'fulfilled']);
      expect(results[1].reason.name).to.equal('AbortError');
      expect(starts).to.deep.equal([['first', 0], ['next', 125]]);
    });

    it('holds new starts while paused', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      limit.pause(1000);
      let start;
      await limit(async () => { start = clock.now(); });
      expect(start).to.equal(1000);
    });
  });

  describe('withRetry', () => {
    const delays = [5000, 20000, 60000];

    it('pauses the site for 60 s after a network error (how a 429 on the preflight surfaces)', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      const starts = [];
      const task = async () => {
        starts.push(clock.now());
        if (starts.length === 1) throw new TypeError('Failed to fetch');
        return new Response('ok', { status: 200 });
      };
      const resp = await withRetry(task, { limiter, delays });
      expect(resp.status).to.equal(200);
      expect(starts).to.deep.equal([0, 60000]);
    });

    it('pauses the site for retry-after on a readable 429', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      const starts = [];
      const task = async () => {
        starts.push(clock.now());
        if (starts.length === 1) return new Response('', { status: 429, headers: { 'retry-after': '30' } });
        return new Response('ok', { status: 200 });
      };
      const resp = await withRetry(task, { limiter, delays });
      expect(resp.status).to.equal(200);
      expect(starts).to.deep.equal([0, 30000]);
    });

    it('pauses the site for 60 s on a 429 without a usable retry-after', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      const starts = [];
      const task = async () => {
        starts.push(clock.now());
        if (starts.length === 1) return new Response('', { status: 429, headers: { 'retry-after': '0' } });
        return new Response('ok', { status: 200 });
      };
      await withRetry(task, { limiter, delays });
      expect(starts).to.deep.equal([0, 60000]);
    });

    it('retries a 503 after the first delay', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      const starts = [];
      const task = async () => {
        starts.push(clock.now());
        return new Response('', { status: starts.length === 1 ? 503 : 200 });
      };
      await withRetry(task, { limiter, delays });
      expect(starts).to.deep.equal([0, 5000]);
    });

    it('pauses the site after a 429 or a network error it does not retry', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      const resp = await withRetry(async () => new Response('', { status: 429, headers: { 'retry-after': '60' } }), {
        limiter, delays: [],
      });
      expect(resp.status).to.equal(429);
      let error;
      try {
        await withRetry(async () => { throw new TypeError('Failed to fetch'); }, { limiter, delays: [] });
      } catch (e) {
        error = e;
      }
      expect(error.cause instanceof TypeError).to.equal(true);
      let start;
      await limiter(async () => { start = clock.now(); });
      expect(start).to.equal(120000);
    });

    it('retries a 503 and a list result with status 429', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      const results = [
        new Response('', { status: 503 }),
        { ok: false, items: [], status: 429 },
        { ok: true, items: [{ name: 'a' }], status: 200 },
      ];
      let count = 0;
      const result = await withRetry(async () => {
        count += 1;
        return results.shift();
      }, { limiter, delays });
      expect(count).to.equal(3);
      expect(result.ok).to.equal(true);
    });

    it('gives up after the configured delays', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      let count = 0;
      const failing = async () => {
        count += 1;
        throw new TypeError('Failed to fetch');
      };
      let error;
      try {
        await withRetry(failing, { limiter, delays });
      } catch (e) {
        error = e;
      }
      expect(error.message).to.equal(
        'No answer from the AEM API. The site may be rate limited, try again in a few minutes.',
      );
      expect(error.cause instanceof TypeError).to.equal(true);
      expect(count).to.equal(delays.length + 1);

      count = 0;
      const throttled = async () => {
        count += 1;
        return new Response('', { status: 429 });
      };
      const resp = await withRetry(throttled, { limiter, delays });
      expect(resp.status).to.equal(429);
      expect(count).to.equal(delays.length + 1);
    });

    it('does not retry or pause after a cancelled request', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      let count = 0;
      let error;
      try {
        await withRetry(async () => {
          count += 1;
          throw new DOMException('The operation was aborted.', 'AbortError');
        }, { limiter, delays });
      } catch (e) {
        error = e;
      }
      expect(error.name).to.equal('AbortError');
      expect(count).to.equal(1);
      let start;
      await limiter(async () => { start = clock.now(); });
      expect(start).to.equal(0);
    });

    it('does not retry other failures', async () => {
      const clock = fakeClock();
      const limiter = createLimiter({ maxInFlight: 4, minIntervalMs: 0, ...clock });
      let count = 0;
      const resp = await withRetry(async () => {
        count += 1;
        return new Response('', { status: 404 });
      }, { limiter, delays });
      expect(resp.status).to.equal(404);
      expect(count).to.equal(1);
    });
  });
});
