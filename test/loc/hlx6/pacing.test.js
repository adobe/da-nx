import { expect } from '@esm-bundle/chai';
import { createLimiter } from '../../../nx2/utils/rate-limit.js';
import { withRetry } from '../../../nx/blocks/loc/utils/source.js';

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

describe('loc source pacing', () => {
  describe('withRetry', () => {
    it('counts each call as two requests, as each also costs a preflight', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      const starts = [];
      const task = async () => {
        starts.push(clock.now());
        return new Response('ok', { status: 200 });
      };
      await withRetry(task, { limit });
      await withRetry(task, { limit });
      expect(starts).to.deep.equal([0, 400]);
    });

    it('retries a network error and a 429 once the site pause ends', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      const starts = [];
      const task = async () => {
        starts.push(clock.now());
        if (starts.length === 1) throw new TypeError('Failed to fetch');
        if (starts.length === 2) return new Response('', { status: 429, headers: { 'retry-after': '30' } });
        return new Response('ok', { status: 200 });
      };
      const resp = await withRetry(task, { limit });
      expect(resp.status).to.equal(200);
      expect(starts).to.deep.equal([0, 60000, 90000]);
    });

    it('waits out a 503 for that call only, without holding back the site', async () => {
      const clock = timerClock();
      const limit = createLimiter({ rate: 5, ...clock });
      const starts = [];
      const task = (name, statuses) => async () => {
        starts.push([name, clock.now()]);
        return new Response('', { status: statuses.shift() });
      };
      const done = Promise.all([
        withRetry(task('a', [503, 200]), { limit, wait: clock.wait }),
        withRetry(task('b', [200]), { limit, wait: clock.wait }),
      ]);
      const resps = await clock.runUntil(done);
      expect(resps.map(({ status }) => status)).to.deep.equal([200, 200]);
      expect(starts).to.deep.equal([['a', 0], ['b', 400], ['a', 5000]]);
    });

    it('stops waiting out a 503 once the call is cancelled', async () => {
      const limit = createLimiter({ rate: 1000 });
      const controller = new AbortController();
      const started = performance.now();
      setTimeout(() => controller.abort(), 20);
      let error;
      try {
        await withRetry(async () => new Response('', { status: 503 }), { limit, signal: controller.signal });
      } catch (e) {
        error = e;
      }
      expect(error.name).to.equal('AbortError');
      expect(performance.now() - started).to.be.below(1000);
    });

    it('retries a 503 and a list result with status 429', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      const results = [
        new Response('', { status: 503 }),
        { ok: false, items: [], status: 429 },
        { ok: true, items: [{ name: 'a' }], status: 200 },
      ];
      const starts = [];
      const result = await withRetry(async () => {
        starts.push(clock.now());
        return results.shift();
      }, { limit, wait: clock.wait });
      expect(starts).to.deep.equal([0, 5000, 65000]);
      expect(result.ok).to.equal(true);
    });

    it('stops after four tries when 503s and 429s alternate', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      let count = 0;
      const resp = await withRetry(async () => {
        count += 1;
        return new Response('', { status: count % 2 ? 503 : 429 });
      }, { limit, wait: clock.wait });
      expect(resp.status).to.equal(429);
      expect(count).to.equal(4);
    });

    it('gives up after four tries, says the site may be rate limited and stays paused', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      let count = 0;
      const failing = async () => {
        count += 1;
        throw new TypeError('Failed to fetch');
      };
      let error;
      try {
        await withRetry(failing, { limit });
      } catch (e) {
        error = e;
      }
      expect(error.message).to.equal(
        'No answer from the AEM API. The site may be rate limited, try again in a few minutes.',
      );
      expect(error.cause instanceof TypeError).to.equal(true);
      expect(count).to.equal(4);
      expect(limit.pausedFor()).to.equal(60000);

      count = 0;
      const throttled = async () => {
        count += 1;
        return new Response('', { status: 429 });
      };
      const resp = await withRetry(throttled, { limit });
      expect(resp.status).to.equal(429);
      expect(count).to.equal(4);
    });

    it('does not retry or pause after a cancelled request', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      let count = 0;
      let error;
      try {
        await withRetry(async () => {
          count += 1;
          throw new DOMException('The operation was aborted.', 'AbortError');
        }, { limit });
      } catch (e) {
        error = e;
      }
      expect(error.name).to.equal('AbortError');
      expect(count).to.equal(1);
      expect(limit.pausedFor()).to.equal(0);
    });

    it('does not retry other failures', async () => {
      const clock = fakeClock();
      const limit = createLimiter({ rate: 5, ...clock });
      let count = 0;
      const resp = await withRetry(async () => {
        count += 1;
        return new Response('', { status: 404 });
      }, { limit });
      expect(resp.status).to.equal(404);
      expect(count).to.equal(1);
    });
  });
});
