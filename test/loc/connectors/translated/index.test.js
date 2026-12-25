import { expect } from '@esm-bundle/chai';
import {
  connect, isConnected, sendAllLanguages, getStatusAll, saveItems, cancelTranslation,
  serviceOptions, saveLangConcurrency,
} from '../../../../nx/blocks/loc/connectors/translated/index.js';
import { addDnt } from '../../../../nx/blocks/loc/dnt/dnt.js';
import { DA_TRANSLATE } from '../../../../nx2/utils/utils.js';

// Dynamic-expression import so @web/dev-server-import-maps does not rewrite it.
const imsPath = '../../../../nx2/utils/ims.js';
const { setMockIms, resetMockIms } = await import(imsPath);

const org = 'acme';
const site = 'site1';
const proxyOrigin = `${DA_TRANSLATE}/translate/translated/${org}/${site}`;
const statusUrl = `https://da-etc.adobeaem.workers.dev/${org}/sites/${site}/integrations/translated/status?env=prod`;

let calls;
let origFetch;

const baseService = (overrides = {}) => ({
  org, site, serviceType: 'test_connectors', orderId: 'order-1', orderGroup: 'group-1', ...overrides,
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

const makeUrls = (n) => Array.from({ length: n }, (_, i) => ({
  daBasePath: `/p${i}`, content: `<html>${i}</html>`, ext: 'html',
}));

const echoRequests = (opts) => json(JSON.parse(opts.body).flatMap((order, i) => (
  order.target_languages.map((lang, j) => ({
    id: (i + 1) * 100 + j, id_content: order.id_content, target_language: lang, status: 'analyzing',
  }))
)));

const SHEET = {
  ':type': 'sheet', total: 1, offset: 0, limit: 1, data: [{ key: 'greeting', text: 'Hello' }],
};
const sheetHtml = () => addDnt(JSON.stringify(SHEET), {}, { fileType: 'json' });

const request = (overrides) => ({
  id: 1, id_order: 'o1', id_content: '/p0', target_language: 'fr', status: 'delivered', ...overrides,
});

function installFetch(handler) {
  calls = [];
  origFetch = window.fetch;
  window.fetch = async (url, opts = {}) => {
    const u = url.toString();
    calls.push({
      url: u, method: opts.method, headers: opts.headers, body: opts.body && JSON.parse(opts.body),
    });
    if (u.includes('/integrations/translated/status')) return json({ connected: true });
    return handler(u, opts);
  };
}

const lastCall = (path) => calls.filter((c) => c.url.endsWith(path)).pop();

describe('translated connector', () => {
  beforeEach(() => {
    resetMockIms();
    sessionStorage.clear();
    installFetch(() => json({}));
  });
  afterEach(() => {
    if (origFetch) window.fetch = origFetch;
    origFetch = null;
    sessionStorage.clear();
  });

  describe('isConnected / connect', () => {
    it('is connected when da-etc has a key and an IMS session exists', async () => {
      expect(await isConnected(baseService())).to.equal(true);
      expect(calls.some((c) => c.url === statusUrl)).to.equal(true);
    });

    it('is not connected without an IMS session', async () => {
      setMockIms({ anonymous: true });
      expect(await isConnected(baseService())).to.equal(false);
    });

    it('reports a failed connection', async () => {
      window.fetch = async () => json({ connected: false });
      const messages = [];
      expect(await connect(baseService(), (m) => messages.push(m))).to.equal(false);
      expect(messages[0].text).to.equal('Connection to Translated failed.');
    });
  });

  describe('serviceOptions', () => {
    it('lists enabled service types', async () => {
      installFetch(() => json([
        { name: 'professional', human_enabled: true, machine_enabled: false },
        { name: 'off', human_enabled: false, machine_enabled: false },
        { name: 'machine', human_enabled: false, machine_enabled: true },
      ]));
      const items = await serviceOptions[0].fetch(baseService());

      expect(serviceOptions[0].key).to.equal('serviceType');
      expect(items.map((i) => i.value)).to.deep.equal(['professional', 'machine']);
      expect(calls.at(-1).url).to.equal(`${proxyOrigin}/v2/symbol/service-type-names`);
    });

    it('returns an empty list on failure', async () => {
      installFetch(() => json({ message: 'nope' }, 400));
      expect(await serviceOptions[0].fetch(baseService())).to.deep.equal([]);
    });

    it('declares free-text context fields', () => {
      const fields = serviceOptions.filter((option) => !option.fetch)
        .map(({ key, type }) => ({ key, type }));
      expect(fields).to.deep.equal([
        { key: 'orderId', type: 'text' },
        { key: 'orderGroup', type: 'text' },
        { key: 'instructions', type: 'textarea' },
        { key: 'references', type: 'text' },
        { key: 'screenshot', type: 'text' },
        { key: 'purchaseOrder', type: 'text' },
        { key: 'costCenter', type: 'text' },
      ]);
    });

    it('marks only the order id and order group as required', () => {
      const required = serviceOptions.filter((option) => option.required).map(({ key }) => key);
      expect(required).to.deep.equal(['orderId', 'orderGroup']);
      serviceOptions.filter((option) => option.required)
        .forEach(({ label }) => expect(label).to.not.contain('optional'));
    });

    it('lists the service type and required fields before optional ones', () => {
      const keys = serviceOptions.map(({ key }) => key);
      expect(keys.slice(0, 3)).to.deep.equal(['serviceType', 'orderId', 'orderGroup']);
      serviceOptions.slice(3).forEach(({ required }) => expect(required).to.not.equal(true));
    });
  });

  describe('sendAllLanguages', () => {
    let messages;
    let saved;
    let saves;
    let actions;
    let options;
    let langs;

    beforeEach(() => {
      messages = [];
      saved = 0;
      saves = [];
      actions = {
        sendMessage: (m) => messages.push(m),
        saveState: async (props, saveOptions) => {
          saved += 1;
          saves.push({ service: { ...props?.options?.service }, saveOptions });
        },
      };
      options = { 'source.language': { code: 'en-US' }, service: {} };
      langs = [{ code: 'fr-FR', name: 'French' }, { code: 'de-DE', name: 'German' }];
    });

    const echoItems = (opts) => json(JSON.parse(opts.body).map((_, i) => ({ id: `item-${i}` })));

    const submitHandler = (languages = ['en-US', 'fr-FR', 'de-DE'], handlers = {}) => (url, opts) => {
      if (url.endsWith('/v2/symbol/languages')) {
        return handlers.languages?.(opts) ?? json(languages.map((key) => ({ key, value: key })));
      }
      if (url.endsWith('/v2/order-items')) return handlers.orderItems?.(opts) ?? echoItems(opts);
      if (url.endsWith('/v2/orders')) return handlers.orders?.(opts) ?? json({ id: 'intake-1' });
      return handlers.translate?.(opts) ?? echoRequests(opts);
    };

    const called = (path) => calls.some((c) => c.url === `${proxyOrigin}${path}`);

    const send = (service = baseService(), urls = makeUrls(2)) => sendAllLanguages({
      title: 'Proj', service, options, langs, urls, actions,
    });

    it('submits sheets as DNT HTML', async () => {
      installFetch(submitHandler());
      const content = await sheetHtml();
      await send(baseService(), [{ daBasePath: '/sheet', content, ext: 'json' }]);

      const [order] = lastCall('/v2/translate').body;
      expect(order.content_type).to.equal('text/html');
      expect(order.content).to.equal(content);
      expect(order.content.trim().startsWith('<')).to.equal(true);
    });

    it('submits one order per page for all languages and records the request ids', async () => {
      installFetch(submitHandler());
      await send();

      const call = lastCall('/v2/translate');
      expect(call.body).to.have.length(2);
      expect(call.body[0]).to.include({
        id_content: 'order-1:/p0', source_language: 'en-US', service_type: 'test_connectors', content_type: 'text/html',
      });
      expect(call.body[0].target_languages).to.deep.equal(['fr-FR', 'de-DE']);
      expect(call.body[0]).to.include({ id_order: 'order-1:/p0', id_order_group: 'group-1' });
      expect(call.headers['x-idempotency-id']).to.be.a('string');
      expect(call.headers['x-api-key']).to.equal(undefined);

      expect(JSON.parse(options.service.requestIds.value)).to.deep.equal({
        'fr-FR': [100, 200], 'de-DE': [101, 201],
      });
      expect(langs.map((l) => l.translation)).to.deep.equal([
        { status: 'created', sent: 2 }, { status: 'created', sent: 2 },
      ]);
      expect(saved).to.equal(2);
      expect(options.service.pendingSubmission).to.equal(undefined);
      expect(messages.at(-1)).to.equal(undefined);
      expect(messages.some((m) => m?.type === 'error')).to.equal(false);
    });

    it('creates order items, submits, then confirms the order in that order', async () => {
      installFetch(submitHandler());
      await send();

      const paths = calls.map((c) => c.url)
        .filter((url) => url.startsWith(proxyOrigin) && !url.endsWith('/v2/symbol/languages'))
        .map((url) => url.slice(proxyOrigin.length));
      expect(paths).to.deep.equal(['/v2/order-items', '/v2/translate', '/v2/orders']);
      expect(messages.filter(Boolean).map((m) => m.text)).to.deep.equal([
        'Creating 2 order items in Translated.',
        'Sending 2 items to Translated.',
        'Confirming order with 2 items in Translated.',
      ]);
    });

    describe('order items', () => {
      it('creates one item per page named after its id_content', async () => {
        installFetch(submitHandler());
        await send();

        const call = lastCall('/v2/order-items');
        expect(call.method).to.equal('POST');
        expect(call.body).to.deep.equal([
          { name: 'order-1:/p0', external_id: '/p0' },
          { name: 'order-1:/p1', external_id: '/p1' },
        ]);
      });

      it('creates no items when a page path is too long', async () => {
        installFetch(submitHandler());
        await send(baseService(), [{ daBasePath: `/${'x'.repeat(255)}`, content: '<html></html>', ext: 'html' }]);

        expect(called('/v2/order-items')).to.equal(false);
        expect(messages.at(-1).type).to.equal('error');
      });

      it('links each order to its item id', async () => {
        installFetch(submitHandler());
        await send();

        expect(lastCall('/v2/translate').body.map((o) => o.id_tos_order_item))
          .to.deep.equal(['item-0', 'item-1']);
      });

      it('stops without submitting when item creation fails', async () => {
        installFetch(submitHandler(undefined, {
          orderItems: () => json({ error: true, message: 'invalid item' }, 400),
        }));
        await send();

        expect(called('/v2/translate')).to.equal(false);
        expect(called('/v2/orders')).to.equal(false);
        expect(saved).to.equal(0);
        expect(langs.every((l) => l.translation === undefined)).to.equal(true);
        expect(messages.at(-1)).to.deep.equal({ text: 'Could not create Translated order items: invalid item', type: 'error' });
      });

      it('stops when fewer item ids come back than pages sent', async () => {
        installFetch(submitHandler(undefined, { orderItems: () => json([{ id: 'item-0' }]) }));
        await send();

        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({ text: 'Could not create Translated order items: Unexpected response', type: 'error' });
      });

      it('stops when an item has no id', async () => {
        installFetch(submitHandler(undefined, { orderItems: () => json([{ id: 'item-0' }, {}]) }));
        await send();

        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1).type).to.equal('error');
      });

      it('stops when the response is not a list', async () => {
        installFetch(submitHandler(undefined, { orderItems: () => json({ items: [] }) }));
        await send();

        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1).text).to.equal('Could not create Translated order items: Unexpected response');
      });
    });

    describe('order confirmation', () => {
      const withNow = async (iso, fn) => {
        const realNow = Date.now;
        Date.now = () => Date.parse(iso);
        try {
          await fn();
        } finally {
          Date.now = realNow;
        }
      };

      it('confirms the created items with the order name and idempotency key', async () => {
        installFetch(submitHandler());
        await withNow('2026-12-14T10:00:30Z', () => sendAllLanguages({
          title: ' Spring launch ', service: baseService(), options, langs, urls: makeUrls(2), actions,
        }));

        const call = lastCall('/v2/orders');
        expect(call.method).to.equal('POST');
        expect(call.body).to.deep.equal({
          item_ids: ['item-0', 'item-1'],
          name: 'Spring launch, 2026-12-14 10:00 UTC',
          external_id: lastCall('/v2/translate').headers['x-idempotency-id'],
        });
      });

      it('leaves out a blank title from the order name', async () => {
        installFetch(submitHandler());
        await withNow('2026-12-14T10:00:00Z', () => sendAllLanguages({
          title: '  ', service: baseService(), options, langs, urls: makeUrls(2), actions,
        }));

        expect(lastCall('/v2/orders').body.name).to.equal('2026-12-14 10:00 UTC');
      });

      it('trims the order name to 255 characters', async () => {
        installFetch(submitHandler());
        await sendAllLanguages({
          title: 't'.repeat(255), service: baseService(), options, langs, urls: makeUrls(2), actions,
        });

        expect(lastCall('/v2/orders').body.name).to.equal('t'.repeat(255));
      });

      it('keeps the first send time in the order name on a retry', async () => {
        const service = baseService();
        options.service = service;
        let orderAttempts = 0;
        installFetch(submitHandler(undefined, {
          orders: () => {
            orderAttempts += 1;
            return orderAttempts === 1 ? json({ error: true, message: 'bad' }, 400) : json({ id: 'intake-1' });
          },
        }));
        await withNow('2026-12-14T10:00:00Z', () => send(service));
        await withNow('2026-12-14T11:30:00Z', () => send(service));

        const names = calls.filter((c) => c.url.endsWith('/v2/orders')).map((c) => c.body.name);
        expect(names).to.deep.equal(['Proj, 2026-12-14 10:00 UTC', 'Proj, 2026-12-14 10:00 UTC']);
      });

      it('retries a 5xx when confirming', async () => {
        let attempts = 0;
        installFetch(submitHandler(undefined, {
          orders: () => {
            attempts += 1;
            return attempts === 1 ? json({ error: true, message: 'down' }, 503) : json({});
          },
        }));
        await send();

        expect(calls.filter((c) => c.url.endsWith('/v2/orders'))).to.have.length(2);
        expect(langs[0].translation.status).to.equal('created');
      });

      const confirmFails = (status, message = 'nope') => submitHandler(undefined, {
        orders: () => json({ error: true, message }, status),
      });

      it('records nothing when confirming fails and keeps the pending submission', async () => {
        installFetch(confirmFails(400, 'bad order'));
        await send(baseService({ orgId: 'org1' }));

        expect(langs.every((l) => l.translation === undefined)).to.equal(true);
        expect(options.service.requestIds).to.equal(undefined);
        expect(options.service.link).to.equal(undefined);
        expect(options.service.pendingSubmission).to.not.equal(undefined);
        expect(saved).to.equal(1);
        expect(messages.at(-1)).to.deep.equal({ text: 'Could not confirm the Translated order: bad order.', type: 'error' });
      });

      [
        [404, 'Some pages expired before the order was confirmed. Send the project again.'],
        [409, 'The held requests expired. Send the project again.'],
        [422, 'Some pages already belong to another order. Send the project again to create a new order.'],
      ].forEach(([status, hint]) => {
        it(`tells the user to send again on a ${status}`, async () => {
          installFetch(confirmFails(status));
          await send();

          expect(messages.at(-1)).to.deep.equal({
            text: `Could not confirm the Translated order: nope. ${hint}`,
            type: 'error',
          });
        });
      });

      it('reuses the items and key when retrying after confirming failed', async () => {
        const service = baseService();
        options.service = service;
        let orderAttempts = 0;
        installFetch(submitHandler(undefined, {
          orders: () => {
            orderAttempts += 1;
            return orderAttempts === 1 ? json({ error: true, message: 'bad' }, 400) : json({ id: 'intake-1' });
          },
        }));
        await send(service);
        await send(service);

        const itemCalls = calls.filter((c) => c.url.endsWith('/v2/order-items'));
        const [firstSubmit, secondSubmit] = calls.filter((c) => c.url.endsWith('/v2/translate'));
        const [firstOrder, secondOrder] = calls.filter((c) => c.url.endsWith('/v2/orders'));
        expect(itemCalls).to.have.length(1);
        expect(secondSubmit.headers['x-idempotency-id']).to.equal(firstSubmit.headers['x-idempotency-id']);
        expect(secondSubmit.body.map((o) => o.id_tos_order_item))
          .to.deep.equal(firstSubmit.body.map((o) => o.id_tos_order_item));
        expect(secondOrder.body).to.deep.equal(firstOrder.body);
        expect(options.service.pendingSubmission).to.equal(undefined);
        expect(langs[0].translation.status).to.equal('created');
      });

      [404, 409, 422].forEach((status) => {
        it(`starts over with new items after a ${status}`, async () => {
          const service = baseService();
          options.service = service;
          let orderAttempts = 0;
          let itemBatch = 0;
          installFetch(submitHandler(undefined, {
            orderItems: (opts) => {
              itemBatch += 1;
              return json(JSON.parse(opts.body).map((_, i) => ({ id: `batch${itemBatch}-${i}` })));
            },
            orders: () => {
              orderAttempts += 1;
              return orderAttempts === 1 ? json({ error: true, message: 'gone' }, status) : json({ id: 'intake-1' });
            },
          }));
          await send(service);

          expect(options.service.pendingSubmission).to.equal(undefined);
          expect(saves.at(-1).service.pendingSubmission).to.equal(undefined);

          await send(service);

          const [firstSubmit, secondSubmit] = calls.filter((c) => c.url.endsWith('/v2/translate'));
          expect(calls.filter((c) => c.url.endsWith('/v2/order-items'))).to.have.length(2);
          expect(secondSubmit.headers['x-idempotency-id']).to.not.equal(firstSubmit.headers['x-idempotency-id']);
          expect(secondSubmit.body[0].id_tos_order_item).to.equal('batch2-0');
          expect(lastCall('/v2/orders').body.item_ids).to.deep.equal(['batch2-0', 'batch2-1']);
        });
      });

      it('does not confirm when the submission fails', async () => {
        installFetch(submitHandler(undefined, { translate: () => json({ error: true, message: 'bad' }, 400) }));
        await send();

        expect(called('/v2/orders')).to.equal(false);
      });
    });

    it('sends origin AEM-EDS on every order', async () => {
      installFetch(submitHandler());
      await send();

      const { body } = lastCall('/v2/translate');
      expect(body.map((order) => order.origin)).to.deep.equal(['AEM-EDS', 'AEM-EDS']);
    });

    describe('order id', () => {
      it('combines the trimmed order id with each page path', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderId: { value: '  PO-42-batch ' } }));

        const { body } = lastCall('/v2/translate');
        expect(body.map((order) => order.id_order)).to.deep.equal(['PO-42-batch:/p0', 'PO-42-batch:/p1']);
      });

      it('refuses pages whose order id plus path exceed 255 characters', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderId: 'o'.repeat(250) }), [{ daBasePath: '/long/page/path', content: '<html></html>', ext: 'html' }]);

        expect(called('/v2/order-items')).to.equal(false);
        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({
          text: 'Translated limits page paths to 255 characters including the Order ID: /long/page/path',
          type: 'error',
        });
      });

      it('refuses an order id containing ":/"', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderId: 'PO:/42' }));

        expect(called('/v2/order-items')).to.equal(false);
        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({ text: 'Order ID can\'t contain ":/".', type: 'error' });
      });

      it('requires an order id', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderId: '   ' }));

        expect(called('/v2/order-items')).to.equal(false);
        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({ text: 'Order ID is required in the project options.', type: 'error' });
      });

      it('requires an order id when the option is missing', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderId: undefined }));

        expect(called('/v2/order-items')).to.equal(false);
        expect(messages.at(-1).text).to.equal('Order ID is required in the project options.');
      });

      it('refuses an order id over 255 characters', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderId: 'o'.repeat(256) }));

        expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({ text: 'Order ID must be 255 characters or fewer.', type: 'error' });
      });
    });

    describe('order group', () => {
      it('sends the trimmed order group on every order', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderGroup: { value: '  spring-launch ' } }));

        const { body } = lastCall('/v2/translate');
        expect(body.map((order) => order.id_order_group)).to.deep.equal(['spring-launch', 'spring-launch']);
      });

      it('requires an order group', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderGroup: '   ' }));

        expect(called('/v2/order-items')).to.equal(false);
        expect(called('/v2/translate')).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({ text: 'Order group ID is required in the project options.', type: 'error' });
      });

      it('requires an order group when the option is missing', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderGroup: undefined }));

        expect(called('/v2/order-items')).to.equal(false);
        expect(messages.at(-1).text).to.equal('Order group ID is required in the project options.');
      });

      it('refuses an order group over 255 characters', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderGroup: 'g'.repeat(256) }));

        expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
        expect(messages.at(-1)).to.deep.equal({ text: 'Order group ID must be 255 characters or fewer.', type: 'error' });
      });

      it('links to the group in TranslationOS when an org ID is configured', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderGroup: 'Proj 1', orgId: 'org/1' }));

        expect(options.service.link).to.equal(
          'https://os.translated.com/orgs/org%2F1/request-groups/id_order_group/Proj%201',
        );
      });

      it('adds no link without an org ID', async () => {
        installFetch(submitHandler());
        await send(baseService({ orderGroup: 'Proj 1' }));

        expect(options.service.link).to.equal(undefined);
      });

      it('adds no link when the submission fails', async () => {
        installFetch(submitHandler(undefined, { translate: () => json({ error: true, message: 'nope' }, 400) }));
        await send(baseService({ orderGroup: 'Proj 1', orgId: { value: 'org1' } }));

        expect(options.service.link).to.equal(undefined);
      });
    });

    it('accepts language codes in any case and sends Translated casing', async () => {
      installFetch(submitHandler(['en-US', 'fr-CA', 'de-DE']));
      options['source.language'] = { code: 'EN-us' };
      langs = [{ code: 'fr-ca', name: 'French (Canada)' }, { code: 'de-DE', name: 'German' }];
      await send();

      const call = lastCall('/v2/translate');
      expect(call.body[0].source_language).to.equal('en-US');
      expect(call.body[0].target_languages).to.deep.equal(['fr-CA', 'de-DE']);
      expect(JSON.parse(options.service.requestIds.value)).to.deep.equal({
        'fr-ca': [100, 200], 'de-DE': [101, 201],
      });
      expect(langs[0].translation.status).to.equal('created');
    });

    it('defaults the source language to en-US when none is configured', async () => {
      installFetch(submitHandler());
      delete options['source.language'];
      await send();

      expect(lastCall('/v2/translate').body[0].source_language).to.equal('en-US');
      expect(langs[0].translation.status).to.equal('created');
    });

    it('refuses unsupported language codes and makes no submission', async () => {
      installFetch(submitHandler());
      langs = [{ code: 'fr', name: 'French' }, { code: 'de-DE', name: 'German' }];
      await send();

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(langs[0].translation).to.equal(undefined);
      expect(messages.at(-1).type).to.equal('error');
      expect(messages.at(-1).text).to.contain('fr');
    });

    it('still submits when the language lookup fails', async () => {
      installFetch(submitHandler(undefined, { languages: () => json({ message: 'nope' }, 400) }));
      await send();

      expect(lastCall('/v2/translate').body).to.have.length(2);
    });

    it('creates no translation objects when the submission fails', async () => {
      installFetch(submitHandler(undefined, {
        translate: () => json({ error: true, message: 'bad service type' }, 400),
      }));
      await send();

      expect(langs.every((l) => l.translation === undefined)).to.equal(true);
      expect(options.service.requestIds).to.equal(undefined);
      expect(saved).to.equal(1);
      expect(messages.at(-1).type).to.equal('error');
      expect(messages.at(-1).text).to.contain('bad service type');
    });

    it('treats a response missing a language as a failed submission', async () => {
      installFetch(submitHandler(undefined, {
        translate: (opts) => json([{ id: 1, id_content: JSON.parse(opts.body)[0].id_content, target_language: 'fr-FR' }]),
      }));
      await send();

      expect(langs.every((l) => l.translation === undefined)).to.equal(true);
      expect(options.service.requestIds).to.equal(undefined);
      expect(options.service.pendingSubmission).to.not.equal(undefined);
      expect(messages.at(-1)).to.deep.equal({ text: 'Translated submission failed: Unexpected response', type: 'error' });
    });

    describe('duplicate submission protection', () => {
      const failThenSucceed = () => {
        let attempts = 0;
        return submitHandler(undefined, {
          translate: (opts) => {
            attempts += 1;
            return attempts === 1 ? json({ error: true, message: 'bad gateway' }, 400) : echoRequests(opts);
          },
        });
      };
      const submits = () => calls.filter((c) => c.url.endsWith('/v2/translate'));
      const pending = () => JSON.parse(options.service.pendingSubmission.value);

      it('persists the idempotency key before sending', async () => {
        installFetch(submitHandler());
        await send();

        const [first] = saves;
        expect(first.saveOptions).to.deep.equal({ waitForSave: true });
        const stored = JSON.parse(first.service.pendingSubmission.value);
        const call = lastCall('/v2/translate');
        expect(call.headers['x-idempotency-id']).to.equal(stored.key);
        expect(saves[1].service.pendingSubmission).to.equal(undefined);
      });

      it('reuses the key when retrying the same submission', async () => {
        const service = baseService();
        options.service = service;
        installFetch(failThenSucceed());
        await send(service);
        const stored = pending();

        await send(service);

        const [first, second] = submits();
        expect(second.headers['x-idempotency-id']).to.equal(first.headers['x-idempotency-id']);
        expect(second.headers['x-idempotency-id']).to.equal(stored.key);
        expect(options.service.pendingSubmission).to.equal(undefined);
      });

      it('uses a new key when the pages or languages changed', async () => {
        const service = baseService();
        options.service = service;
        installFetch(failThenSucceed());
        await send(service);

        await send(service, makeUrls(3));

        const [first, second] = submits();
        expect(second.headers['x-idempotency-id']).to.not.equal(first.headers['x-idempotency-id']);
      });

      it('uses a new key when the order id changed', async () => {
        const service = baseService({ orderId: 'first' });
        options.service = service;
        installFetch(failThenSucceed());
        await send(service);

        service.orderId = 'second';
        await send(service);

        const [first, second] = submits();
        expect(second.headers['x-idempotency-id']).to.not.equal(first.headers['x-idempotency-id']);
        expect(second.body[0].id_order).to.equal('second:/p0');
      });

      it('uses a new key when the stored one is close to expiring', async () => {
        const service = baseService();
        options.service = service;
        installFetch(failThenSucceed());
        await send(service);
        const stored = pending();
        stored.createdAt -= 4 * 24 * 60 * 60 * 1000;
        options.service.pendingSubmission = { value: JSON.stringify(stored) };

        await send(service);

        const [first, second] = submits();
        expect(second.headers['x-idempotency-id']).to.not.equal(first.headers['x-idempotency-id']);
      });

      it('retries a 425 with the same key', async () => {
        let attempts = 0;
        installFetch(submitHandler(undefined, {
          translate: (opts) => {
            attempts += 1;
            return attempts === 1 ? json({ error: true, message: 'too early' }, 425) : echoRequests(opts);
          },
        }));
        await send();

        const [first, second] = submits();
        expect(submits()).to.have.length(2);
        expect(second.headers['x-idempotency-id']).to.equal(first.headers['x-idempotency-id']);
        expect(langs[0].translation.status).to.equal('created');
      });

      it('does not send when the key cannot be saved first', async () => {
        installFetch(submitHandler());
        actions.saveState = async () => { throw new Error('DA is down'); };
        await send();

        expect(submits()).to.have.length(0);
        expect(messages.at(-1).type).to.equal('error');
        expect(messages.at(-1).text).to.contain('DA is down');
      });
    });

    it('errors without a service type and makes no submission', async () => {
      await send(baseService({ serviceType: undefined }));

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(langs[0].translation).to.equal(undefined);
      expect(messages.at(-1).type).to.equal('error');
    });

    it('refuses submissions over the per-call request limit', async () => {
      await send(baseService(), makeUrls(2501));

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(messages.at(-1).type).to.equal('error');
    });

    it('sends the per-page order id as id_content', async () => {
      installFetch(submitHandler());
      await send(baseService({ orderId: 'PO-42' }));

      const { body } = lastCall('/v2/translate');
      expect(body.map((o) => o.id_content)).to.deep.equal(['PO-42:/p0', 'PO-42:/p1']);
      body.forEach((o) => expect(o.id_content).to.equal(o.id_order));
    });

    it('refuses pages whose id_content exceeds the vendor limit', async () => {
      await send(baseService(), [{ daBasePath: `/${'x'.repeat(260)}`, content: '<html></html>', ext: 'html' }]);

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(langs[0].translation).to.equal(undefined);
      expect(messages.at(-1).type).to.equal('error');
    });

    it('errors when not connected', async () => {
      setMockIms({ anonymous: true });
      await send();
      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(messages.at(-1).type).to.equal('error');
    });

    it('omits context when no context fields are set', async () => {
      installFetch(submitHandler());
      await send(baseService({ instructions: '  ', references: '' }));

      expect(lastCall('/v2/translate').body[0]).to.not.have.property('context');
    });

    it('sends instructions, reference and screenshot URLs as order context', async () => {
      installFetch(submitHandler());
      await send(baseService({
        instructions: ' Keep product names in English. ',
        references: { value: 'https://example.com/glossary' },
        screenshot: 'https://example.com/shot.png',
      }));

      const { body } = lastCall('/v2/translate');
      body.forEach((order) => expect(order.context).to.deep.equal({
        instructions: 'Keep product names in English.',
        references: 'https://example.com/glossary',
        screenshot: 'https://example.com/shot.png',
      }));
    });

    it('refuses a non-https context URL and makes no submission', async () => {
      installFetch(submitHandler());
      await send(baseService({ screenshot: 'http://example.com/shot.png' }));

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(langs[0].translation).to.equal(undefined);
      expect(messages.at(-1)).to.deep.equal({ text: 'Screenshot URL must be an https:// URL.', type: 'error' });
    });

    it('refuses a context URL that does not parse', async () => {
      installFetch(submitHandler());
      await send(baseService({ references: 'example.com/glossary' }));

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(messages.at(-1).text).to.equal('Reference URL must be an https:// URL.');
    });

    it('omits billing fields when empty', async () => {
      installFetch(submitHandler());
      await send(baseService({ purchaseOrder: ' ', costCenter: '' }));

      const [order] = lastCall('/v2/translate').body;
      expect(order).to.not.have.property('purchase_order');
      expect(order).to.not.have.property('cost_attribution_label');
    });

    it('sends trimmed purchase order and cost center on every order', async () => {
      installFetch(submitHandler());
      await send(baseService({ purchaseOrder: ' PO-123 ', costCenter: { value: 'Marketing' } }));

      lastCall('/v2/translate').body.forEach((order) => {
        expect(order.purchase_order).to.equal('PO-123');
        expect(order.cost_attribution_label).to.equal('Marketing');
      });
    });

    it('refuses a billing field over 250 characters', async () => {
      installFetch(submitHandler());
      await send(baseService({ costCenter: 'x'.repeat(251) }));

      expect(calls.some((c) => c.url.endsWith('/v2/translate'))).to.equal(false);
      expect(messages.at(-1)).to.deep.equal({ text: 'Cost Center must be 250 characters or fewer.', type: 'error' });
    });

    it('sends the signed-in user as requested_by', async () => {
      setMockIms({ email: 'author@example.com' });
      installFetch(submitHandler());
      await send();

      lastCall('/v2/translate').body.forEach((order) => {
        expect(order.requested_by).to.equal('author@example.com');
      });
    });

    it('omits requested_by when the profile has no email', async () => {
      setMockIms({ email: null });
      installFetch(submitHandler());
      await send();

      expect(lastCall('/v2/translate').body[0]).to.not.have.property('requested_by');
    });
  });

  describe('getStatusAll', () => {
    const service = () => baseService({
      requestIds: { value: JSON.stringify({ fr: [1, 2], de: [3, 4] }) },
    });
    let saved;
    let actions;

    beforeEach(() => {
      saved = 0;
      actions = { sendMessage: () => {}, saveState: async () => { saved += 1; } };
    });

    const run = async (requests, langs) => {
      installFetch(() => json(requests));
      await getStatusAll({
        service: service(), langs, urls: makeUrls(2), actions,
      });
    };

    it('maps vendor states per language and counts translated pages', async () => {
      const langs = [
        { code: 'fr', translation: { status: 'created', sent: 2 } },
        { code: 'de', translation: { status: 'created', sent: 2 } },
      ];
      await run([
        request({ id: 1, id_content: '/p0', status: 'delivered' }),
        request({ id: 2, id_content: '/p1', status: 'in progress' }),
        request({ id: 3, id_content: '/p0', target_language: 'de', status: 'delivered' }),
        request({ id: 4, id_content: '/p1', target_language: 'de', status: 'invoiced' }),
      ], langs);

      expect(langs[0].translation).to.deep.include({ status: 'in progress', translated: 1 });
      expect(langs[1].translation).to.deep.include({ status: 'translated', translated: 2 });
      expect(calls.filter((c) => c.url.endsWith('/v2/status'))).to.have.length(1);
      expect(calls.at(-1).body).to.deep.include({ id_request: [1, 2, 3, 4] });
      expect(saved).to.equal(1);
    });

    it('treats missing requests as created', async () => {
      const langs = [{ code: 'fr', translation: { status: 'created', sent: 2 } }];
      await run([request({ id_content: '/p0', status: 'delivered' })], langs);

      expect(langs[0].translation).to.deep.include({ status: 'created', translated: 1 });
    });

    it('uses the newest request per page', async () => {
      const langs = [{ code: 'fr', translation: { status: 'created', sent: 1 } }];
      installFetch(() => json([
        request({ id: 1, id_content: '/p0', status: 'failed' }),
        request({ id: 9, id_content: '/p0', status: 'delivered' }),
      ]));
      await getStatusAll({
        service: service(), langs, urls: makeUrls(1), actions,
      });

      expect(langs[0].translation.status).to.equal('translated');
    });

    it('marks a language as error when any page failed', async () => {
      const langs = [{ code: 'fr', translation: { status: 'in progress', sent: 2 } }];
      await run([
        request({ id: 1, id_content: '/p0', status: 'delivered' }),
        request({ id: 2, id_content: '/p1', status: 'failed' }),
      ], langs);

      expect(langs[0].translation.status).to.equal('error');
    });

    it('reports a single failure as one message', async () => {
      const messages = [];
      actions.sendMessage = (msg) => messages.push(msg);
      const langs = [{ code: 'fr', name: 'French', translation: { status: 'in progress', sent: 2 } }];
      await run([
        request({ id: 1, id_content: '/p0', status: 'delivered' }),
        request({ id: 2, id_content: '/p1', status: 'failed delivery', error_message: 'bad html' }),
      ], langs);

      expect(messages.at(-1)).to.deep.equal({
        type: 'error',
        text: 'Translated reported a failure: French — /p1: bad html',
      });
    });

    it('lists multiple failures across languages in language order', async () => {
      const messages = [];
      actions.sendMessage = (msg) => messages.push(msg);
      const langs = [
        { code: 'fr', name: 'French', translation: { status: 'in progress', sent: 2 } },
        { code: 'de', name: 'German', translation: { status: 'in progress', sent: 2 } },
      ];
      await run([
        request({ id: 1, id_content: '/p0', status: 'failed' }),
        request({ id: 2, id_content: '/p1', status: 'failed delivery' }),
        request({ id: 3, id_content: '/p0', target_language: 'de', status: 'cancelled' }),
        request({ id: 4, id_content: '/p1', target_language: 'de', status: 'delivered' }),
      ], langs);

      expect(messages.at(-1)).to.deep.equal({
        type: 'error',
        text: 'Translated reported 3 failures:',
        items: [
          'French — /p0: failed',
          'French — /p1: failed delivery',
          'German — 1 of 2 pages cancelled in TranslationOS',
        ],
      });
    });

    it('clears the message when nothing failed', async () => {
      const messages = [];
      actions.sendMessage = (msg) => messages.push(msg);
      const langs = [{ code: 'fr', translation: { status: 'created', sent: 2 } }];
      await run([request({ id_content: '/p0', status: 'delivered' })], langs);

      expect(messages.at(-1)).to.equal(undefined);
    });

    it('marks a language as cancelled when all pages are cancelled', async () => {
      const langs = [{ code: 'fr', translation: { status: 'created', sent: 2 } }];
      await run([
        request({ id: 1, id_content: '/p0', status: 'cancelled' }),
        request({ id: 2, id_content: '/p1', status: 'cancelled' }),
      ], langs);

      expect(langs[0].translation.status).to.equal('cancelled');
    });

    it('skips complete and cancelled languages without calling the vendor', async () => {
      const langs = [
        { code: 'fr', translation: { status: 'complete' } },
        { code: 'de', translation: { status: 'cancelled' } },
      ];
      await run([], langs);

      expect(calls).to.have.length(0);
    });

    it('only queries the request ids of active languages', async () => {
      const langs = [
        { code: 'fr', translation: { status: 'created', sent: 2 } },
        { code: 'de', translation: { status: 'complete' } },
      ];
      await run([request({ id_content: '/p0', status: 'delivered' })], langs);

      expect(lastCall('/v2/status').body).to.deep.include({ id_request: [1, 2] });
    });

    it('skips the status call when no request ids are recorded', async () => {
      const langs = [{ code: 'it', translation: { status: 'created', sent: 2 } }];
      await run([], langs);

      expect(calls.some((c) => c.url.endsWith('/v2/status'))).to.equal(false);
      expect(langs[0].translation.status).to.equal('created');
      expect(saved).to.equal(1);
    });

    it('reports a failed status call without saving', async () => {
      const messages = [];
      actions.sendMessage = (msg) => messages.push(msg);
      const langs = [{ code: 'fr', translation: { status: 'created', sent: 2 } }];
      installFetch(() => json({ message: 'down' }, 400));
      await getStatusAll({
        service: service(), langs, urls: makeUrls(2), actions,
      });

      expect(langs[0].translation.status).to.equal('created');
      expect(messages.at(-1).type).to.equal('error');
      expect(messages.at(-1).text).to.match(/^Could not check Translated status: /);
      expect(saved).to.equal(0);
    });

    it('does not mark an unknown vendor state as done', async () => {
      const langs = [{ code: 'fr', translation: { status: 'created', sent: 1 } }];
      installFetch(() => json([request({ id_content: '/p0', status: 'mystery' })]));
      await getStatusAll({
        service: service(), langs, urls: makeUrls(1), actions,
      });

      expect(langs[0].translation.status).to.equal('created');
    });
  });

  describe('saveItems', () => {
    const service = () => baseService({ requestIds: { value: JSON.stringify({ fr: [1, 2] }) } });

    it('saves delivered content and flags the rest as errors', async () => {
      installFetch(() => json([
        request({ id_content: 'Proj:/p0', status: 'delivered', translated_content: '<main>bonjour</main>' }),
        request({ id: 2, id_content: 'Proj:/p1', status: 'in progress' }),
      ]));
      const urls = makeUrls(2);
      const saved = [];
      await saveItems({
        org,
        site,
        service: service(),
        lang: { code: 'fr' },
        urls,
        saveFn: async (url) => { saved.push(url.daBasePath); url.status = 'success'; },
      });

      expect(saved).to.deep.equal(['/p0']);
      expect(urls[0].status).to.equal('success');
      expect(urls[1].status).to.equal('error');
      expect(urls[1].error).to.equal('Translation is not ready (status: in progress).');
      expect(calls.at(-1).body).to.deep.include({ id_request: [1, 2], fetch_content: true });
    });

    it('matches a differently cased language code', async () => {
      installFetch(() => json([request({
        id_content: 'Proj:/p0', target_language: 'fr-CA', translated_content: '<main>salut</main>',
      })]));
      const urls = makeUrls(1);
      await saveItems({
        org,
        site,
        service: baseService({ requestIds: { value: JSON.stringify({ 'fr-ca': [1] }) } }),
        lang: { code: 'fr-ca' },
        urls,
        saveFn: async (url) => { url.status = 'success'; },
      });

      expect(urls[0].status).to.equal('success');
    });

    it('converts a translated sheet back to JSON', async () => {
      installFetch(async () => json([request({
        id_content: 'Proj:/p0', translated_content: await sheetHtml(),
      })]));
      const urls = [{ daBasePath: '/p0', ext: 'json' }];
      await saveItems({
        org,
        site,
        service: service(),
        lang: { code: 'fr' },
        urls,
        saveFn: async (url) => { url.status = 'success'; },
      });

      expect(urls[0].status).to.equal('success');
      expect(JSON.parse(urls[0].sourceContent).data).to.deep.equal(SHEET.data);
    });

    it('leaves urls untouched when no request ids are recorded', async () => {
      const urls = makeUrls(1);
      await saveItems({
        org, site, service: service(), lang: { code: 'de' }, urls, saveFn: async () => {},
      });

      expect(calls).to.have.length(0);
      expect(urls[0].status).to.equal(undefined);
    });

    it('flags urls as errors when the lookup fails', async () => {
      installFetch(() => json({ message: 'down' }, 400));
      const urls = makeUrls(1);
      await saveItems({
        org, site, service: service(), lang: { code: 'fr' }, urls, saveFn: async () => {},
      });

      expect(urls[0].status).to.equal('error');
      expect(urls[0].error).to.match(/^Could not fetch translations: /);
    });

    it('flags a url without a matching request', async () => {
      installFetch(() => json([]));
      const urls = makeUrls(1);
      await saveItems({
        org, site, service: service(), lang: { code: 'fr' }, urls, saveFn: async () => {},
      });

      expect(urls[0]).to.include({ status: 'error', error: 'No translation request found.' });
    });

    it('flags a url as an error when saving throws', async () => {
      installFetch(() => json([
        request({ id_content: '/p0', translated_content: '<main>x</main>' }),
      ]));
      const urls = makeUrls(1);
      await saveItems({
        org,
        site,
        service: service(),
        lang: { code: 'fr' },
        urls,
        saveFn: async () => { throw new Error('boom'); },
      });

      expect(urls[0]).to.include({ status: 'error', error: 'boom' });
    });

    it('saves two languages at a time', () => {
      expect(saveLangConcurrency).to.equal(2);
    });
  });

  describe('cancelTranslation', () => {
    const service = () => baseService({ requestIds: { value: JSON.stringify({ fr: [7, 8] }) } });
    const lang = () => ({ code: 'fr', name: 'French', translation: { status: 'created' } });
    let messages;
    const sendMessage = (m) => messages.push(m);

    beforeEach(() => { messages = []; });

    it('cancels requests that have not started', async () => {
      installFetch((u) => (u.endsWith('/v2/status')
        ? json([request({ id: 7, status: 'bucketing' }), request({ id: 8, id_content: '/p1', status: 'upload' })])
        : json({ status: 'cancelled' })));
      const l = lang();
      const result = await cancelTranslation({ service: service(), lang: l, sendMessage });

      expect(result).to.deep.equal({ ok: true });
      expect(l.translation.status).to.equal('cancelled');
      expect(lastCall('/v2/status').body).to.deep.include({ id_request: [7, 8] });
      expect(lastCall('/v2/translate/cancel').body).to.deep.equal({ id: [7, 8] });
    });

    it('matches a differently cased language code', async () => {
      installFetch((u) => json(u.endsWith('/v2/status') ? [request({ id: 7, target_language: 'fr-CA', status: 'bucketing' })] : {}));
      const l = { code: 'fr-ca', name: 'French', translation: { status: 'created' } };
      const result = await cancelTranslation({
        service: baseService({ requestIds: { value: JSON.stringify({ 'fr-ca': [7] }) } }), lang: l, sendMessage,
      });

      expect(result).to.deep.equal({ ok: true });
      expect(lastCall('/v2/translate/cancel').body).to.deep.equal({ id: [7] });
    });

    it('refuses when translation already started and does not call cancel', async () => {
      installFetch(() => json([request({ status: 'in progress' })]));
      const l = lang();
      const result = await cancelTranslation({ service: service(), lang: l, sendMessage });

      expect(result).to.deep.equal({ ok: false });
      expect(l.translation.status).to.equal('created');
      expect(calls.some((c) => c.url.endsWith('/cancel'))).to.equal(false);
      expect(messages.at(-1).type).to.equal('error');
    });

    it('reports a vendor rejection', async () => {
      installFetch((u) => (u.endsWith('/v2/status')
        ? json([request({ status: 'bucketing' })])
        : json({ message: 'rejected' }, 400)));
      const l = lang();
      const result = await cancelTranslation({ service: service(), lang: l, sendMessage });

      expect(result).to.deep.equal({ ok: false });
      expect(l.translation.status).to.equal('created');
      expect(messages.at(-1).text).to.contain('rejected');
    });

    it('skips languages that are done or never sent', async () => {
      const done = { code: 'fr', name: 'French', translation: { status: 'complete' } };

      expect(await cancelTranslation({ service: service(), lang: done, sendMessage }))
        .to.deep.equal({ ok: true, skipped: true });
      expect(await cancelTranslation({ service: service(), lang: { code: 'fr', name: 'French' }, sendMessage }))
        .to.deep.equal({ ok: true, skipped: true });
      expect(calls).to.have.length(0);
    });
  });
});
