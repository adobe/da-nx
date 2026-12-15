import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { createCopy } from '../../nx/public/loc/copy.js';
import { createVersionStore } from '../../nx/public/loc/versions.js';
import { engine } from '../../nx/public/loc/da-merge.js';

const ORIGIN = 'https://admin.da.live';
const SOURCE = '/org/site/en/page.html';
const CONFIG = { config: { data: [{ key: 'rollout.conflict.behavior', value: 'merge, smart-overwrite' }] } };
const toPage = (main, metadata = '') => `<body><header></header><main><div>${main}</div></main>${metadata}<footer></footer></body>`;
const rowOf = (html, key) => html.match(new RegExp(`<div>${key}</div><div>([^<]*)</div>`))?.[1];
const versionsOf = (html) => decodeURIComponent(rowOf(html, 'syncstate')?.split('|')[2]);

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function createAdmin({
  source, destinations = {}, versions = [], postStatus = 201, listStatus = 200, rawFail,
}) {
  const state = {
    source,
    destinations: { ...destinations },
    versions: [...versions],
    posts: [],
    lists: 0,
    saves: {},
    versionReads: [],
  };
  const versionPath = (id) => `/versionsource/org/site/file-guid/${id}.html`;
  state.addVersion = (id, content, label = 'Auto', timestamp = Date.now()) => {
    state.versions.push({ id, content, label, timestamp });
  };
  state.fetch = async (href, opts = {}) => {
    const path = href.slice(ORIGIN.length);
    if (path.startsWith('/versionlist')) {
      state.lists += 1;
      if (listStatus !== 200) return new Response('', { status: listStatus });
      const entries = [{ users: [], timestamp: 1, path: 'site/en/page.html' }];
      [...state.versions].reverse().forEach((v) => entries.push({
        users: [],
        timestamp: v.timestamp,
        path: 'site/en/page.html',
        label: v.label,
        versionId: `${v.id}.html`,
        url: versionPath(v.id),
      }));
      return json(entries.sort((a, b) => b.timestamp - a.timestamp));
    }
    if (path.startsWith('/versionsource/org/site/file-guid/')) {
      state.versionReads.push(path);
      const id = path.split('/').pop().replace('.html', '');
      const found = state.versions.find((v) => v.id === id);
      return found ? new Response(found.content) : new Response('', { status: 404 });
    }
    if (path.startsWith('/versionsource') && opts.method === 'POST') {
      const { label } = JSON.parse(opts.body);
      state.posts.push({ path, label });
      if (path !== `/versionsource${SOURCE}`) return new Response('', { status: 201 });
      if (postStatus === 201) state.addVersion(`v${state.versions.length + 1}`, state.source, label);
      return new Response('', { status: postStatus });
    }
    if (path === '/source/org/site/.da/translate.json') return json(CONFIG);
    if (path === `/source${SOURCE}` && rawFail !== undefined) {
      if (rawFail === 'reject') throw new TypeError('network');
      return new Response('', { status: rawFail });
    }
    if (path === `/source${SOURCE}`) return new Response(state.source);
    if (opts.method === 'POST' && path.startsWith('/source/')) {
      const dest = path.slice('/source'.length);
      state.saves[dest] = await opts.body.get('data').text();
      state.destinations[dest] = state.saves[dest];
      return new Response('{}');
    }
    if (path.startsWith('/source/')) {
      const found = state.destinations[path.slice('/source'.length)];
      return found === undefined ? new Response('', { status: 404 }) : new Response(found);
    }
    return new Response('', { status: 404 });
  };
  return state;
}

describe('baseline versions', () => {
  let warn;

  beforeEach(() => {
    warn = sinon.stub(console, 'warn');
  });

  afterEach(() => sinon.restore());

  const make = (admin) => createCopy({ fetch: admin.fetch, daOrigin: ORIGIN });
  const dest = (name = 'fr') => `/org/site/${name}/page.html`;
  const urlFor = (name = 'fr', extra = {}) => ({ source: SOURCE, destination: dest(name), ...extra });

  describe('version store', () => {
    it('reuses the newest saved version when its content equals the source', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      admin.addVersion('old', 'older', 'Auto', 10);
      admin.addVersion('new', admin.source, 'Auto', 20);
      const store = createVersionStore({ fetch: admin.fetch, daOrigin: ORIGIN });
      const id = await store.ensure(SOURCE, admin.source);
      expect(id).to.equal('file-guid/new.html');
      expect(admin.posts).to.have.length(0);
    });

    it('creates a version when the newest one differs and returns the matching label entry', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      admin.addVersion('old', 'older', 'Auto', 10);
      admin.addVersion('other', 'other content', 'Rolled out 000000000000', Date.now());
      const store = createVersionStore({ fetch: admin.fetch, daOrigin: ORIGIN });
      const id = await store.ensure(SOURCE, admin.source);
      expect(admin.posts).to.have.length(1);
      expect(admin.posts[0].path).to.equal(`/versionsource${SOURCE}`);
      expect(admin.posts[0].label).to.match(/^Rolled out [0-9a-f]{12}$/);
      expect(id).to.equal('file-guid/v3.html');
    });

    it('returns null when the created version does not hold the given content', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const store = createVersionStore({ fetch: admin.fetch, daOrigin: ORIGIN });
      const id = await store.ensure(SOURCE, toPage('<p>Prepared</p>'));
      expect(id).to.equal(null);
    });

    it('reads a version by its id and returns null on failure', async () => {
      const admin = createAdmin({ source: 'x' });
      admin.addVersion('a', 'content');
      const store = createVersionStore({ fetch: admin.fetch, daOrigin: ORIGIN });
      expect(await store.read(SOURCE, 'file-guid/a.html')).to.equal('content');
      expect(await store.read(SOURCE, 'file-guid/missing.html')).to.equal(null);
      const broken = createVersionStore({ fetch: async () => { throw new Error('network'); }, daOrigin: ORIGIN });
      expect(await broken.read(SOURCE, 'file-guid/a.html')).to.equal(null);
    });

    it('reads versions past the browser cache', async () => {
      const calls = [];
      const fetch = async (href, opts = {}) => {
        calls.push({ href, opts });
        return new Response('content');
      };
      const store = createVersionStore({ fetch, daOrigin: ORIGIN });
      await store.read(SOURCE, 'file-guid/a.html');
      expect(calls).to.have.length(1);
      expect(calls[0].opts.cache).to.equal('no-store');
    });
  });

  describe('rollout copies', () => {
    it('records the reused version id in the destination metadata', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      admin.addVersion('v1', admin.source);
      await make(admin).overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      expect(versionsOf(admin.saves[dest()])).to.equal('file-guid/v1.html');
      expect(admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`)).to.have.length(0);
    });

    it('creates a source version when the newest differs and records its id', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      admin.addVersion('v1', 'stale');
      const url = urlFor();
      await make(admin).overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`)).to.have.length(1);
      expect(versionsOf(admin.saves[dest()])).to.equal('file-guid/v2.html');
    });

    it('lists and creates once for several destinations of one source', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const copy = make(admin);
      await Promise.all(['fr', 'de', 'es'].map((lang) => copy.overwriteCopy(urlFor(lang), 'Proj', { recordBaseline: true })));
      expect(admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`)).to.have.length(1);
      expect(admin.lists).to.equal(2);
      ['fr', 'de', 'es'].forEach((lang) => {
        expect(versionsOf(admin.saves[dest(lang)])).to.equal('file-guid/v1.html');
      });
    });

    it('copies without a version when creating one is forbidden, and does not retry', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), postStatus: 403 });
      const copy = make(admin);
      const first = urlFor('fr');
      await copy.overwriteCopy(first, 'Proj', { recordBaseline: true });
      await copy.overwriteCopy(urlFor('de'), 'Proj', { recordBaseline: true });
      expect(first.status).to.equal('success');
      expect(admin.saves[dest()]).to.include('syncstate');
      expect(admin.saves[dest()]).to.not.include('file-guid');
      expect(admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`)).to.have.length(1);
      expect(warn.called).to.equal(false);
    });

    it('copies without a version when listing fails and warns', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), listStatus: 500 });
      const url = urlFor();
      await make(admin).overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(url.status).to.equal('success');
      expect(admin.saves[dest()]).to.not.include('file-guid');
      expect(admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`)).to.have.length(0);
      expect(warn.calledOnce).to.equal(true);
    });

    it('stores the version through smart overwrite and set sync point', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') } });
      admin.addVersion('v1', admin.source);
      const copy = make(admin);
      const url = urlFor('fr', { sourceContent: admin.source });
      await copy.smartOverwriteCopy(url, 'Proj');
      expect(versionsOf(admin.saves[dest()])).to.equal('file-guid/v1.html');
      const marked = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') } });
      marked.addVersion('v9', marked.source);
      await make(marked).markInSync(urlFor());
      expect(versionsOf(marked.saves[dest()])).to.equal('file-guid/v9.html');
    });

    it('does not create a version for a set sync point preview', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') } });
      await make(admin).markInSync(urlFor(), { dryRun: true });
      expect(admin.lists).to.equal(0);
      expect(admin.posts).to.have.length(0);
    });

    it('embeds the last rollout content in a conflict on the second rollout', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      const copy = make(admin);
      await copy.overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      admin.destinations[dest()] = admin.saves[dest()].replace('<p>B</p>', '<p>B local</p>');
      admin.source = toPage('<p>A</p><p>B global</p><p>B new</p>');
      const url = urlFor('fr', { sourceContent: admin.source });
      await copy.smartOverwriteCopy(url, 'Proj');
      const saved = admin.saves[dest()];
      expect(saved).to.include('<da-diff-base');
      expect(saved).to.match(/<da-diff-base[^>]*><p>B<\/p><\/da-diff-base>/);
      expect(versionsOf(saved)).to.equal('file-guid/v2.html,file-guid/v1.html');
      expect(admin.versionReads.some((p) => p.endsWith('/v1.html'))).to.equal(true);
    });

    it('still copies when the previous version cannot be read', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      const copy = make(admin);
      await copy.overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      admin.versions.length = 0;
      admin.destinations[dest()] = admin.saves[dest()].replace('<p>B</p>', '<p>B local</p>');
      admin.source = toPage('<p>A</p><p>B global</p><p>B new</p>');
      const url = urlFor('fr', { sourceContent: admin.source });
      await copy.smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('success');
      expect(admin.saves[dest()]).to.include('da-diff-deleted');
      expect(admin.saves[dest()]).to.not.include('<da-diff-base');
    });
  });

  describe('destination edits during version resolution', () => {
    const editDuringList = (admin, path, html) => {
      const original = admin.fetch;
      let edited = false;
      admin.fetch = async (href, opts) => {
        if (!edited && href.includes('/versionlist')) {
          edited = true;
          admin.destinations[path] = html;
        }
        return original(href, opts);
      };
    };

    it('keeps an edit made while set sync point resolves the version', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') } });
      admin.addVersion('v1', 'stale');
      editDuringList(admin, dest(), toPage('<p>A local edited</p>'));
      const url = urlFor();
      await make(admin).markInSync(url);
      expect(url.sync).to.equal('marked');
      expect(admin.saves[dest()]).to.include('A local edited');
      expect(versionsOf(admin.saves[dest()])).to.equal('file-guid/v2.html');
    });

    it('keeps an edit made while set sync point finds no usable version', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') }, listStatus: 500 });
      editDuringList(admin, dest(), toPage('<p>A local edited</p>'));
      await make(admin).markInSync(urlFor());
      expect(admin.saves[dest()]).to.include('A local edited');
      expect(admin.saves[dest()]).to.not.include('file-guid');
    });

    it('keeps an edit made while a smart rollout resolves the version', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      await make(admin).overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      admin.source = toPage('<p>A</p><p>B global</p>');
      editDuringList(admin, dest(), admin.saves[dest()].replace('<p>A</p>', '<p>A edited</p>'));
      const url = urlFor('fr', { sourceContent: admin.source });
      await make(admin).smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('success');
      expect(admin.saves[dest()]).to.include('A edited');
      expect(admin.saves[dest()]).to.include('B global');
    });
  });

  describe('destination edits during the previous version read', () => {
    const onVersionRead = (admin, v1, action) => {
      const original = admin.fetch;
      let reads = 0;
      admin.fetch = async (href, opts) => {
        if (href.includes(`/versionsource/org/site/file-guid/${v1}.html`)) {
          reads += 1;
          if (reads === 2) action();
        }
        return original(href, opts);
      };
    };
    const destReads = (admin) => {
      const original = admin.fetch;
      const reads = { count: 0 };
      admin.fetch = async (href, opts = {}) => {
        if (href.endsWith(`/source${dest()}`) && !opts.method) reads.count += 1;
        return original(href, opts);
      };
      return reads;
    };
    const conflicted = async (admin) => {
      await make(admin).overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      admin.destinations[dest()] = admin.saves[dest()].replace('<p>B</p>', '<p>B local</p>');
      admin.source = toPage('<p>A</p><p>B global</p><p>B new</p>');
      return urlFor('fr', { sourceContent: admin.source });
    };

    it('keeps an edit to another block made while the previous version is read', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      const url = await conflicted(admin);
      onVersionRead(admin, 'v1', () => {
        admin.destinations[dest()] = admin.destinations[dest()].replace('<p>A</p>', '<p>A edited</p>');
      });
      await make(admin).smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('success');
      expect(admin.saves[dest()]).to.include('A edited');
      expect(admin.saves[dest()]).to.match(/<da-diff-base[^>]*><p>B<\/p><\/da-diff-base>/);
    });

    it('does not recreate a destination deleted or emptied during the previous version read', async () => {
      const results = [];
      for (const gone of [undefined, '']) {
        const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
        const url = await conflicted(admin);
        const saves = Object.keys(admin.saves).length;
        const before = admin.saves[dest()];
        onVersionRead(admin, 'v1', () => {
          if (gone === undefined) delete admin.destinations[dest()];
          else admin.destinations[dest()] = gone;
        });
        await make(admin).smartOverwriteCopy(url, 'Proj');
        const kept = admin.saves[dest()] === before;
        results.push([url.status, kept, Object.keys(admin.saves).length === saves]);
      }
      expect(results).to.deep.equal([['error', true, true], ['error', true, true]]);
    });

    it('fails cleanly when the destination keeps changing', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      const url = await conflicted(admin);
      const before = admin.saves[dest()];
      const original = admin.fetch;
      let n = 0;
      admin.fetch = async (href, opts = {}) => {
        const res = await original(href, opts);
        if (href.endsWith(`/source${dest()}`) && !opts.method) {
          n += 1;
          admin.destinations[dest()] += `<!-- ${n} -->`;
        }
        return res;
      };
      await make(admin).smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('error');
      expect(url.error).to.include(dest());
      expect(url.error).to.include('changed during the copy');
      expect(admin.saves[dest()]).to.equal(before);
    });

    it('reads the destination only once more when no previous version is read', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      await make(admin).overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      admin.destinations[dest()] = admin.saves[dest()];
      admin.source = toPage('<p>A</p><p>B global</p>');
      const reads = destReads(admin);
      const url = urlFor('fr', { sourceContent: admin.source });
      await make(admin).smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('success');
      expect(admin.saves[dest()]).to.include('B global');
      expect(reads.count).to.equal(1);
    });

    it('reads the previous version once when the engine is rerun', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      const url = await conflicted(admin);
      const v1Reads = () => admin.versionReads.filter((p) => p.endsWith('/v1.html')).length;
      const start = v1Reads();
      const control = createAdmin({ source: toPage('<p>A</p><p>B</p>') });
      const controlUrl = await conflicted(control);
      const controlStart = control.versionReads.filter((p) => p.endsWith('/v1.html')).length;
      await make(control).smartOverwriteCopy(controlUrl, 'Proj');
      const expected = control.versionReads.filter((p) => p.endsWith('/v1.html')).length - controlStart;
      onVersionRead(admin, 'v1', () => {
        admin.destinations[dest()] = admin.destinations[dest()].replace('<p>A</p>', '<p>A edited</p>');
      });
      await make(admin).smartOverwriteCopy(url, 'Proj');
      expect(admin.saves[dest()]).to.include('A edited');
      expect(v1Reads() - start).to.equal(expected);
    });
  });

  describe('prepared sources', () => {
    const expanded = (lang) => toPage(`<p>A ${lang}</p>`);
    const sourcePosts = (admin) => admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`);

    it('creates no version and records no version for placeholder-expanded sources', async () => {
      const admin = createAdmin({ source: toPage('<p>A {{name}}</p>') });
      admin.addVersion('v1', admin.source);
      const copy = make(admin);
      await Promise.all(['fr', 'de'].map((lang) => copy.overwriteCopy(
        urlFor(lang, { sourceContent: expanded(lang) }),
        'Proj',
        { recordBaseline: true },
      )));
      expect(sourcePosts(admin)).to.have.length(0);
      expect(admin.lists).to.equal(0);
      ['fr', 'de'].forEach((lang) => {
        expect(admin.saves[dest(lang)]).to.include('syncstate');
        expect(admin.saves[dest(lang)]).to.not.include('file-guid');
      });
    });

    it('creates no version for an expanded source copied by smart overwrite', async () => {
      const admin = createAdmin({ source: toPage('<p>A {{name}}</p>'), destinations: { [dest()]: toPage('<p>A local</p>') } });
      const url = urlFor('fr', { sourceHtml: expanded('fr') });
      await make(admin).smartOverwriteCopy(url, 'Proj');
      expect(url.status).to.equal('success');
      expect(sourcePosts(admin)).to.have.length(0);
      expect(admin.lists).to.equal(0);
      expect(admin.saves[dest()]).to.not.include('file-guid');
    });

    it('removes a previous version row when an expanded source is recorded', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const copy = make(admin);
      await copy.overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      expect(versionsOf(admin.saves[dest()])).to.equal('file-guid/v1.html');
      await copy.overwriteCopy(urlFor('fr', { sourceContent: expanded('fr') }), 'Proj', { recordBaseline: true });
      expect(admin.saves[dest()]).to.include('syncstate');
      expect(admin.saves[dest()]).to.not.include('file-guid');
    });

    [503, 403, 'reject'].forEach((rawFail) => {
      describe(`failing verification read (${rawFail})`, () => {
        const noVersionCalls = (admin) => {
          expect(admin.lists).to.equal(0);
          expect(admin.versionReads).to.have.length(0);
          expect(sourcePosts(admin)).to.have.length(0);
        };

        it('still saves an overwrite copy without version tracking', async () => {
          const admin = createAdmin({
            source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') }, rawFail,
          });
          const url = urlFor('fr', { sourceContent: expanded('fr') });
          const result = await make(admin).overwriteCopy(url, 'Proj', { recordBaseline: true });
          expect(result.ok).to.equal(true);
          expect(url.status).to.equal('success');
          expect(admin.saves[dest()]).to.include('A fr');
          expect(admin.saves[dest()]).to.include('syncstate');
          expect(admin.saves[dest()]).to.not.include('file-guid');
          noVersionCalls(admin);
        });

        it('still saves a smart overwrite copy without version tracking', async () => {
          const admin = createAdmin({
            source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') }, rawFail,
          });
          const url = urlFor('fr', { sourceHtml: expanded('fr') });
          await make(admin).smartOverwriteCopy(url, 'Proj');
          expect(url.status).to.equal('success');
          expect(admin.saves[dest()]).to.not.include('file-guid');
          noVersionCalls(admin);
        });

        it('removes a previous version row when the verification read fails', async () => {
          const prior = `${toPage('<p>A fr</p>', '<div class="rolloutbase"><div><div>rolloutbaseversion</div><div>file-guid/v1.html</div></div></div>')}`;
          const admin = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: prior }, rawFail });
          const url = urlFor('fr', { sourceContent: expanded('fr') });
          await make(admin).overwriteCopy(url, 'Proj', { recordBaseline: true });
          expect(url.status).to.equal('success');
          expect(admin.saves[dest()]).to.not.include('file-guid');
        });

        it('still sets the sync point without version tracking', async () => {
          const admin = createAdmin({
            source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') }, rawFail,
          });
          const url = urlFor('fr', { sourceContent: toPage('<p>A local</p>') });
          await make(admin).markInSync(url);
          expect(url.status).to.equal('success');
          expect(url.sync).to.equal('marked');
          expect(admin.saves[dest()]).to.include('syncstate');
          expect(admin.saves[dest()]).to.not.include('file-guid');
          noVersionCalls(admin);
        });
      });
    });

    it('keeps a source read failure fatal when no content is supplied', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), rawFail: 503 });
      const url = urlFor();
      const result = await make(admin).overwriteCopy(url, 'Proj', { recordBaseline: true });
      expect(result.ok).to.equal(false);
      expect(admin.saves[dest()]).to.equal(undefined);
    });

    it('still dedupes to one version when the supplied content equals the raw source', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const copy = make(admin);
      await Promise.all(['fr', 'de', 'es'].map((lang) => copy.overwriteCopy(
        urlFor(lang, { sourceContent: admin.source }),
        'Proj',
        { recordBaseline: true },
      )));
      expect(sourcePosts(admin)).to.have.length(1);
      ['fr', 'de', 'es'].forEach((lang) => {
        expect(versionsOf(admin.saves[dest(lang)])).to.equal('file-guid/v1.html');
      });
    });
  });

  describe('engine options', () => {
    it('passes the source version and a lazy version loader, and no baseline version', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      admin.addVersion('v1', admin.source);
      const applyCopy = sinon.spy(engine, 'applyCopy');
      await make(admin).overwriteCopy(urlFor(), 'Proj', { recordBaseline: true });
      const [options] = applyCopy.firstCall.args;
      expect(options.sourceVersion).to.equal('file-guid/v1.html');
      expect(options).to.not.have.any.keys('baselineVersion', 'loadBaselineHtml');
      const reads = admin.versionReads.length;
      expect(await options.loadVersionHtml('file-guid/v1.html')).to.equal(admin.source);
      expect(await options.loadVersionHtml('file-guid/v1.html')).to.equal(admin.source);
      expect(admin.versionReads.slice(reads)).to.deep.equal(['/versionsource/org/site/file-guid/v1.html']);
    });

    it('passes no version options for a prepared source', async () => {
      const admin = createAdmin({ source: toPage('<p>A {{name}}</p>') });
      const applyCopy = sinon.spy(engine, 'applyCopy');
      await make(admin).overwriteCopy(urlFor('fr', { sourceContent: toPage('<p>A fr</p>') }), 'Proj', { recordBaseline: true });
      expect(applyCopy.firstCall.args[0]).to.not.have.any.keys('sourceVersion', 'loadVersionHtml');
    });

    it('passes the source version to set sync point', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>'), destinations: { [dest()]: toPage('<p>A local</p>') } });
      admin.addVersion('v1', admin.source);
      const markInSync = sinon.spy(engine, 'markInSync');
      await make(admin).markInSync(urlFor());
      expect(markInSync.firstCall.args[0]).to.not.have.property('sourceVersion');
      expect(markInSync.secondCall.args[0].sourceVersion).to.equal('file-guid/v1.html');
      expect(markInSync.secondCall.args[0]).to.not.have.property('baselineVersion');
    });
  });

  describe('copies that record no baseline', () => {
    const noVersionCalls = (admin) => {
      expect(admin.lists).to.equal(0);
      expect(admin.posts.filter((p) => p.path === `/versionsource${SOURCE}`)).to.have.length(0);
    };

    it('rolloutCopy', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      await make(admin).rolloutCopy(urlFor(), 'Proj');
      noVersionCalls(admin);
    });

    it('overwrite and merge without recordBaseline', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const copy = make(admin);
      await copy.overwriteCopy(urlFor(), 'Proj', { recordBaseline: false });
      await copy.mergeCopy(urlFor('de'), 'Proj', { recordBaseline: false });
      noVersionCalls(admin);
    });

    it('snapshot destinations', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const snapshot = '/org/site/.snapshots/s1/page.html';
      await make(admin).overwriteCopy(urlFor('x', { destination: snapshot }), 'Proj', { recordBaseline: true });
      noVersionCalls(admin);
    });

    it('non-page paths', async () => {
      const admin = createAdmin({ source: toPage('<p>A</p>') });
      const url = { source: '/org/site/en/data.json', destination: '/org/site/fr/data.json' };
      const original = admin.fetch;
      admin.fetch = async (href, opts) => (href.endsWith('/source/org/site/en/data.json')
        ? new Response('{}')
        : original(href, opts));
      await make(admin).overwriteCopy(url, 'Proj', { recordBaseline: true });
      noVersionCalls(admin);
    });
  });
});
