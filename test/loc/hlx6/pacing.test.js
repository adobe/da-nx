import { expect } from '@esm-bundle/chai';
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
    it('returns a 429 without retrying it, since daFetch retries 429s', async () => {
      let count = 0;
      const resp = await withRetry(async () => {
        count += 1;
        return new Response('', { status: 429 });
      });
      expect(resp.status).to.equal(429);
      expect(count).to.equal(1);
    });

    it('throws a network error at once instead of retrying it', async () => {
      let count = 0;
      const failing = async () => {
        count += 1;
        throw new TypeError('Failed to fetch');
      };
      let error;
      try {
        await withRetry(failing);
      } catch (e) {
        error = e;
      }
      expect(error instanceof TypeError).to.equal(true);
      expect(error.message).to.equal('Failed to fetch');
      expect(count).to.equal(1);
    });

    it('waits out a 503 for that call only, without holding back other calls', async () => {
      const clock = timerClock();
      const starts = [];
      const task = (name, statuses) => async () => {
        starts.push([name, clock.now()]);
        return new Response('', { status: statuses.shift() });
      };
      const done = Promise.all([
        withRetry(task('a', [503, 200]), { wait: clock.wait }),
        withRetry(task('b', [200]), { wait: clock.wait }),
      ]);
      const resps = await clock.runUntil(done);
      expect(resps.map(({ status }) => status)).to.deep.equal([200, 200]);
      expect(starts).to.deep.equal([['a', 0], ['b', 0], ['a', 5000]]);
    });

    it('stops waiting out a 503 once the call is cancelled', async () => {
      const controller = new AbortController();
      const started = performance.now();
      setTimeout(() => controller.abort(), 20);
      let error;
      try {
        await withRetry(async () => new Response('', { status: 503 }), { signal: controller.signal });
      } catch (e) {
        error = e;
      }
      expect(error.name).to.equal('AbortError');
      expect(performance.now() - started).to.be.below(1000);
    });

    it('retries a 503 and returns a list result with status 429', async () => {
      const clock = fakeClock();
      const results = [
        new Response('', { status: 503 }),
        { ok: false, items: [], status: 429 },
        { ok: true, items: [{ name: 'a' }], status: 200 },
      ];
      const starts = [];
      const result = await withRetry(async () => {
        starts.push(clock.now());
        return results.shift();
      }, { wait: clock.wait });
      expect(starts).to.deep.equal([0, 5000]);
      expect(result.status).to.equal(429);
    });

    it('returns the last 503 after four tries', async () => {
      const clock = fakeClock();
      const starts = [];
      const resp = await withRetry(async () => {
        starts.push(clock.now());
        return new Response('', { status: 503 });
      }, { wait: clock.wait });
      expect(resp.status).to.equal(503);
      expect(starts).to.deep.equal([0, 5000, 25000, 85000]);
    });

    it('does not retry a cancelled request', async () => {
      let count = 0;
      let error;
      try {
        await withRetry(async () => {
          count += 1;
          throw new DOMException('The operation was aborted.', 'AbortError');
        });
      } catch (e) {
        error = e;
      }
      expect(error.name).to.equal('AbortError');
      expect(count).to.equal(1);
    });

    it('does not retry other failures', async () => {
      let count = 0;
      const resp = await withRetry(async () => {
        count += 1;
        return new Response('', { status: 404 });
      });
      expect(resp.status).to.equal(404);
      expect(count).to.equal(1);
    });
  });
});
