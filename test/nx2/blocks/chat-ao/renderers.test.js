import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import {
  renderMessages as renderAoMessages, renderPermissionCard, renderTaskList,
} from '../../../../nx2/blocks/chat-ao/renderers.js';
import { renderMessages as renderChatMessages } from '../../../../nx2/blocks/chat/renderers/renderers.js';
import { getResponseCopies } from '../../../../nx2/blocks/shared/chat/copy-button.js';

function mount(pending, onDecide) {
  const host = document.createElement('div');
  render(renderPermissionCard(pending, { onDecide }), host);
  return host;
}

describe('dismissed task recovery', () => {
  ['history', 'live'].forEach((source) => {
    it(`binds recovery to its originating ${source} activity, not a later task update`, () => {
      const host = document.createElement('div');
      const tasks = [{ id: '1', subject: 'Inspect the page', status: 'completed' }];
      const taskCalls = source === 'history'
        ? [
          { toolCallId: 'origin', status: 'summary', summaryText: 'Used 2 tools', tasks },
          { toolCallId: 'later', status: 'summary', summaryText: 'Used 3 tools', tasks },
        ]
        : [
          { toolCallId: 'origin', toolName: 'task_create', status: 'success', result: 'Created' },
          { toolCallId: 'later', toolName: 'task_update', status: 'success', result: 'Completed' },
        ];
      const messages = [...taskCalls, { status: 'summary', summaryText: 'Used 1 tool' }]
        .map((toolCall) => ({ role: 'assistant', toolCall }));
      const shown = [];
      const taskBatches = [{ id: 'batch-1', anchorId: 'origin', tasks }];
      render(renderAoMessages({
        messages, taskBatches, onShowTasks: (id) => shown.push(id),
      }), host);
      const actions = host.querySelectorAll('.task-reopen');
      expect(actions).to.have.length(1);
      expect(actions[0].closest('.message'))
        .to.equal(host.querySelectorAll('.message')[0]);
      expect(actions[0].textContent).to.equal('View tasks · 1/1');
      actions[0].click();
      expect(shown).to.deep.equal(['batch-1']);
      expect(host.querySelector('details').open).to.equal(false);

      render(renderAoMessages({
        messages, taskBatches, visibleTaskBatchId: 'batch-1', onShowTasks: (id) => shown.push(id),
      }), host);
      expect(host.querySelector('.task-reopen')).to.equal(null);
      expect(host.querySelectorAll('.message')).to.have.length(source === 'history' ? 3 : 1);
    });
  });

  it('uses independent counts and callbacks for inactive task batches', () => {
    const host = document.createElement('div');
    const messages = ['first', 'second'].map((toolCallId) => ({
      role: 'assistant',
      toolCall: { toolCallId, toolName: 'task_create', status: 'success' },
    }));
    const taskBatches = [
      {
        id: 't1',
        anchorId: 'first',
        label: 'Inspect',
        tasks: [
          { id: '1', subject: 'Inspect', status: 'completed' },
        ],
      },
      {
        id: 't2',
        anchorId: 'second',
        label: 'Publish',
        tasks: [
          { id: '1', subject: 'Publish', status: 'pending' },
          { id: '2', subject: 'Review', status: 'completed' },
        ],
      },
    ];
    const shown = [];
    render(renderAoMessages({ messages, taskBatches, onShowTasks: (id) => shown.push(id) }), host);
    const actions = [...host.querySelectorAll('.task-reopen')];
    expect(actions.map((action) => action.textContent)).to.deep.equal([
      'View tasks · 1/1', 'View tasks · 1/2',
    ]);
    actions.forEach((action) => action.click());
    expect(shown).to.deep.equal(['t1', 't2']);
    expect(actions[0].getAttribute('aria-label')).to.include('for Inspect');
  });

  it('anchors snapshots without a tool card after their originating prompt', () => {
    const host = document.createElement('div');
    const messages = [
      { role: 'user', content: 'Inspect the page' },
      { role: 'assistant', content: 'Done' },
      { role: 'user', content: 'An unrelated question' },
    ];
    const taskBatches = [{
      id: 't1',
      anchorId: 't1:tasks',
      promptIndex: 0,
      tasks: [{ id: '1', subject: 'Inspect', status: 'completed' }],
    }];
    render(renderAoMessages({ messages, taskBatches, onShowTasks: () => {} }), host);
    const action = host.querySelector('.task-reopen');
    expect(action.closest('.message').previousElementSibling.textContent)
      .to.include('Inspect the page');
    expect(host.querySelectorAll('.task-reopen')).to.have.length(1);
  });

  it('hides routine task rows without hiding failures or actual work tools', () => {
    const host = document.createElement('div');
    const routineCalls = ['task_create', 'task_update'].flatMap((toolName) => (
      ['detected', 'running', 'success'].map((status) => ({
        toolName, status, arguments: { subject: 'Inspect the page' }, result: 'Done',
      }))
    ));
    const visibleCalls = [
      { toolName: 'api_request', status: 'success', result: 'Page fetched' },
      { toolName: 'task_create', status: 'error', result: 'Creation failed' },
      { toolName: 'task_update', status: 'error', result: 'Update failed' },
    ];
    const messages = [...routineCalls, ...visibleCalls]
      .map((toolCall) => ({ role: 'assistant', toolCall }));
    render(renderAoMessages({ messages }), host);
    expect(host.querySelectorAll('.message')).to.have.length(3);
    expect([...host.querySelectorAll('.tool-call-card summary')].map((el) => el.textContent))
      .to.deep.equal(['Using api_request', 'Using task_create', 'Using task_update']);
    expect(host.querySelectorAll('.tool-call-error')).to.have.length(2);
  });
});

describe('renderTaskList', () => {
  it('dismisses without toggling the task disclosure', () => {
    const host = document.createElement('div');
    let dismissed = false;
    render(renderTaskList([{ id: '1', subject: 'Inspect the page', status: 'pending' }], {
      onDismiss: () => { dismissed = true; },
    }), host);
    const close = host.querySelector('button[aria-label="Dismiss tasks"]');
    expect(close.closest('summary')).to.equal(null);
    close.click();
    expect(dismissed).to.equal(true);
    expect(host.querySelector('details').open).to.equal(true);
  });

  it('renders progress, active labels, numbered tasks, and escaped completion results', () => {
    const host = document.createElement('div');
    render(renderTaskList([
      { id: '1', subject: 'Update the page', status: 'in_progress', active_form: 'Updating the page' },
      { id: '2', subject: 'Publish', status: 'pending' },
      { id: '3', subject: 'Review', status: 'completed', result: '<img src=x onerror=alert(1)>' },
    ]), host);

    expect(host.querySelector('details').open).to.equal(true);
    expect(host.querySelector('.task-list-count').textContent).to.equal('1/3 completed');
    expect([...host.querySelectorAll('.task-number')].map((el) => el.textContent)).to.deep.equal(['1', '2', '3']);
    expect(host.querySelector('.task-in-progress .task-subject').textContent).to.equal('Updating the page');
    expect(host.querySelector('.task-in-progress .nx-loading-spinner')).to.exist;
    expect(host.querySelector('.task-pending .task-status').getAttribute('aria-label')).to.equal('Pending');
    expect(host.querySelector('.task-completed .task-subject').textContent).to.equal('Review');
    expect(host.querySelector('.task-result').textContent).to.equal('<img src=x onerror=alert(1)>');
    expect(host.querySelector('img')).to.equal(null);
  });

  it('omits empty and absent task lists', () => {
    const host = document.createElement('div');
    render(renderTaskList(), host);
    expect(host.querySelector('.task-list')).to.equal(null);
    render(renderTaskList([]), host);
    expect(host.querySelector('.task-list')).to.equal(null);
  });

  it('uses the task description until a result is available', () => {
    const host = document.createElement('div');
    render(renderTaskList([{
      id: '1', subject: 'Inspect the page', description: 'Check the title and hero', status: 'pending',
    }]), host);
    expect(host.querySelector('.task-result').textContent).to.equal('Check the title and hero');
    expect(host.querySelector('.task-result').title).to.equal('Check the title and hero');
  });

  [320, 720].forEach((width) => {
    ['light', 'dark'].forEach((theme) => {
      it(`aligns the header and shows every task without inner scrolling at ${width}px in ${theme} mode`, async () => {
        const host = document.createElement('div');
        const longText = 'A long task description that must stay on a single line. '.repeat(12);
        render(renderTaskList(Array.from({ length: 6 }, (_, index) => ({
          id: String(index),
          subject: `Task ${index + 1}: ${longText}`,
          status: 'completed',
          result: longText,
        }))), host);
        const style = document.createElement('style');
        const styles = await Promise.all(['/nx2/styles/styles.css', '/nx2/blocks/chat-ao/chat-ao.css']
          .map(async (href) => (await fetch(href)).text()));
        style.textContent = styles.join('\n');
        host.append(style);
        host.style.width = `${width}px`;
        host.style.colorScheme = theme;
        host.style.fontFamily = 'Arial, sans-serif';
        document.body.append(host);
        try {
          const panel = host.querySelector('.task-list');
          const list = host.querySelector('ol');
          const header = host.querySelector('summary').getBoundingClientRect();
          const close = host.querySelector('.task-list-close').getBoundingClientRect();
          const count = host.querySelector('.task-list-count').getBoundingClientRect();
          const rows = [...host.querySelectorAll('.task-item')];
          expect(list.scrollHeight).to.equal(list.clientHeight);
          expect(list.clientHeight).to.be.greaterThan(240);
          expect(rows.at(-1).getBoundingClientRect().bottom)
            .to.be.at.most(panel.getBoundingClientRect().bottom);
          expect(close.top + close.height / 2).to.be.closeTo(header.top + header.height / 2, 0.5);
          expect(count.right).to.be.at.most(close.left);
          expect(host.scrollWidth).to.be.at.most(width);
          rows.forEach((row) => {
            const subject = row.querySelector('.task-subject');
            const description = row.querySelector('.task-result');
            expect(subject.getBoundingClientRect().height)
              .to.equal(parseFloat(getComputedStyle(subject).lineHeight));
            expect(description.getBoundingClientRect().height)
              .to.equal(parseFloat(getComputedStyle(description).lineHeight));
            expect(description.scrollWidth).to.be.greaterThan(description.clientWidth);
            expect(getComputedStyle(description).textOverflow).to.equal('ellipsis');
            expect(description.title).to.equal(longText);
          });
        } finally {
          host.remove();
        }
      });
    });
  });
});

describe('renderPermissionCard keydown', () => {
  const pending = {
    calls: [{ toolCallId: 'tc1', toolName: 'some_tool', arguments: {} }],
    decisions: {},
  };

  [
    ['governance__bga_create_brand_context_rule', 'Governance Bga Create Brand Context Rule'],
    ['read_file', 'Reading file'],
    ['bash', 'Running command'],
    ['constructor', 'constructor'],
    ['readFile', 'readFile'],
    ['read file', 'read file'],
    ['read_file content', 'read_file content'],
    [' read_file', ' read_file'],
    ['read_file ', 'read_file '],
    ['read_file\tcontent', 'read_file\tcontent'],
  ].forEach(([toolName, label]) => {
    it(`shows a human-readable approval label for ${toolName} and retains the identifier`, () => {
      const decisions = [];
      const host = mount({
        calls: [{ toolCallId: 'tc1', toolName }],
        decisions: {},
      }, (id, approved) => decisions.push({ id, approved }));
      const tool = host.querySelector('.permission-row-tool');
      expect(tool.textContent).to.equal(label);
      expect(tool.title).to.equal(toolName);
      host.querySelector('.permission-approve-btn').click();
      expect(decisions).to.deep.equal([{ id: 'tc1', approved: true }]);
    });
  });

  it('Escape rejects, regardless of which element (or none) currently has focus', () => {
    const decisions = [];
    const host = mount(pending, (id, approved) => decisions.push({ id, approved }));
    host.querySelector('.permission-row-buttons')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(decisions).to.deep.equal([{ id: 'tc1', approved: false }]);
  });

  describe('renderPermissionCard details', () => {
    let host;

    afterEach(() => host?.remove());

    [{ content: '<main>Full page HTML</main>' }, 'Raw tool arguments'].forEach((args) => {
      it(`hides ${typeof args} arguments until Details is expanded`, () => {
        const decisions = [];
        host = mount({
          calls: [{ toolCallId: 'tc1', toolName: 'some_tool', arguments: args }],
          decisions: {},
        }, (id, approved) => decisions.push({ id, approved }));
        document.body.append(host);

        const details = host.querySelector('details');
        const summary = details.querySelector('summary');
        const detail = details.querySelector('.permission-row-detail');
        expect(summary.textContent).to.equal('Details');
        const chevron = summary.firstElementChild;
        expect(chevron.tagName).to.equal('svg');
        expect(chevron.getAttribute('aria-hidden')).to.equal('true');
        expect(chevron.querySelector('use').getAttribute('href'))
          .to.match(/\/img\/icons\/s2-icon-chevronleft-10-n\.svg#icon$/);
        expect(chevron.nextSibling.textContent).to.equal('Details');
        expect(details.open).to.equal(false);
        expect(detail.checkVisibility()).to.equal(false);
        expect(host.querySelector('.permission-row-tool').textContent).to.equal('Some Tool');
        expect(host.querySelectorAll('.permission-row-buttons button').length).to.equal(2);

        summary.click();
        expect(details.open).to.equal(true);
        expect(detail.checkVisibility()).to.equal(true);
        if (typeof args === 'string') {
          expect(detail.textContent).to.equal(args);
        } else {
          expect(detail.querySelector('dt').textContent).to.equal('content');
          expect(detail.querySelector('dd').textContent).to.equal(args.content);
          expect(detail.querySelector('main')).to.equal(null);
        }
        expect(decisions).to.deep.equal([]);

        summary.click();
        expect(details.open).to.equal(false);
        expect(detail.checkVisibility()).to.equal(false);
        host.querySelector('.permission-approve-btn').click();
        expect(decisions).to.deep.equal([{ id: 'tc1', approved: true }]);
      });
    });

    [false, true].forEach((serialized) => {
      it(`renders ${serialized ? 'JSON-encoded' : 'object'} arguments as labeled values`, () => {
        const args = {
          brand_id: 'brand-123',
          name: 'No green bananas',
          count: 0,
          enabled: false,
          empty: '',
          missing: null,
          nested: { rule: 'Do not mention green bananas.' },
          categories: ['claims', 'content'],
        };
        host = mount({
          calls: [{
            toolCallId: 'tc1',
            toolName: 'some_tool',
            arguments: serialized ? JSON.stringify(args) : args,
          }],
          decisions: {},
        }, () => {});

        expect([...host.querySelectorAll('dt')].map((el) => el.textContent))
          .to.deep.equal(Object.keys(args));
        expect([...host.querySelectorAll('dd')].map((el) => el.textContent))
          .to.deep.equal([
            'brand-123', 'No green bananas', '0', 'false', '', 'null',
            '{\n  "rule": "Do not mention green bananas."\n}',
            '[\n  "claims",\n  "content"\n]',
          ]);
        expect(host.querySelector('details').open).to.equal(false);
      });
    });

    ['{"incomplete":', 'null', '42', '["one","two"]'].forEach((args) => {
      it(`preserves non-object or invalid JSON arguments: ${args}`, () => {
        host = mount({
          calls: [{ toolCallId: 'tc1', toolName: 'some_tool', arguments: args }],
          decisions: {},
        }, () => {});
        expect(host.querySelector('.permission-row-detail').textContent).to.equal(args);
        expect(host.querySelector('dl')).to.equal(null);
      });
    });

    it('omits Details when there are no arguments', () => {
      host = mount({
        calls: [{ toolCallId: 'tc1', toolName: 'some_tool' }],
        decisions: {},
      }, () => {});
      expect(host.querySelector('details')).to.equal(null);
      expect(host.querySelectorAll('.permission-row-buttons button').length).to.equal(2);
    });

    it('centers the chevron and keeps the disclosure close to the title', async () => {
      host = mount({
        calls: [{ toolCallId: 'tc1', toolName: 'some_tool', arguments: { content: 'Page HTML' } }],
        decisions: {},
      }, () => {});
      const style = document.createElement('style');
      style.textContent = await (await fetch('/nx2/blocks/chat-ao/chat-ao.css')).text();
      host.append(style);
      host.style.setProperty('--s2-spacing-100', '8px');
      document.body.append(host);

      const summary = host.querySelector('summary');
      const summaryRect = summary.getBoundingClientRect();
      const chevronRect = summary.querySelector('svg').getBoundingClientRect();
      const titleRect = host.querySelector('.permission-row-tool').getBoundingClientRect();
      expect(summaryRect.top - titleRect.bottom).to.equal(8);
      expect(chevronRect.top + chevronRect.height / 2)
        .to.be.closeTo(summaryRect.top + summaryRect.height / 2, 0.5);
      expect(getComputedStyle(summary).paddingTop).to.equal('0px');
      expect(getComputedStyle(summary).paddingBottom).to.equal('0px');

      const chevron = summary.querySelector('svg');
      const collapsed = new DOMMatrix(getComputedStyle(chevron).transform);
      expect(collapsed.a).to.be.closeTo(1, 0.001);
      expect(collapsed.b).to.be.closeTo(0, 0.001);

      summary.click();
      const expanded = new DOMMatrix(getComputedStyle(chevron).transform);
      expect(expanded.a).to.be.closeTo(0, 0.001);
      expect(expanded.b).to.be.closeTo(1, 0.001);
    });

    it('does not preserve template whitespace around structured details', async () => {
      host = mount({
        calls: [{
          toolCallId: 'tc1',
          toolName: 'some_tool',
          arguments: { rule: 'First line\nSecond line' },
        }],
        decisions: {},
      }, () => {});
      const style = document.createElement('style');
      style.textContent = await (await fetch('/nx2/blocks/chat-ao/chat-ao.css')).text();
      host.append(style);
      host.style.setProperty('--s2-spacing-100', '8px');
      document.body.append(host);
      host.querySelector('summary').click();

      const summaryRect = host.querySelector('summary').getBoundingClientRect();
      const listRect = host.querySelector('dl').getBoundingClientRect();
      const detailRect = host.querySelector('.permission-row-detail').getBoundingClientRect();
      expect(listRect.top - summaryRect.bottom).to.equal(8);
      expect(detailRect.bottom - listRect.bottom).to.equal(8);
      expect(getComputedStyle(host.querySelector('dd')).whiteSpace).to.equal('pre-wrap');
      expect(host.querySelector('dd').textContent).to.equal('First line\nSecond line');
    });
  });

  [
    ['AO', renderAoMessages, {
      role: 'assistant',
      toolCall: { toolCallId: 'tool-1', toolName: 'search', status: 'success', result: 'Private tool output' },
    }],
    ['classic', renderChatMessages, {
      toolCard: { toolName: 'search', detail: 'Private tool output', state: 'done' },
    }],
  ].forEach(([name, renderMessages, activity]) => {
    describe(`${name} assistant response copy`, () => {
      const user = (content) => ({ role: 'user', content });
      const assistant = (content) => ({ role: 'assistant', content });
      let writeText;
      let copied;

      beforeEach(() => {
        copied = [];
        writeText = navigator.clipboard.writeText;
        navigator.clipboard.writeText = async (text) => { copied.push(text); };
      });

      afterEach(() => {
        navigator.clipboard.writeText = writeText;
      });

      it('copies all assistant text once after the final activity, excluding user and tool content', () => {
        const host = document.createElement('div');
        render(renderMessages({
          messages: [
            user('Find my files'),
            assistant('I will **search** for your files.'),
            activity,
            assistant('Found [your file](https://example.com/file).'),
            activity,
          ],
        }), host);
        const buttons = host.querySelectorAll('.message-action-copy');
        expect(buttons).to.have.length(1);
        expect(host.lastElementChild.contains(buttons[0])).to.equal(true);
        buttons[0].click();
        expect(copied).to.deep.equal([
          'I will **search** for your files.\n\nFound [your file](https://example.com/file).',
        ]);
      });

      it('waits for the whole response, not an individual text chunk, to finish', () => {
        const host = document.createElement('div');
        const messages = [user('Search'), assistant('Starting the search.'), activity];
        render(renderMessages({ messages, thinking: true }), host);
        expect(host.querySelector('.message-action-copy')).to.equal(null);
        render(renderMessages({
          messages: [...messages, { ...assistant('Found'), streaming: true }],
        }), host);
        expect(host.querySelector('.message-action-copy')).to.equal(null);
        render(renderMessages({
          messages: [...messages, assistant('Found everything.')], thinking: true,
        }), host);
        expect(host.querySelector('.message-action-copy')).to.equal(null);
        render(renderMessages({ messages: [...messages, assistant('Found everything.')] }), host);
        expect(host.querySelectorAll('.message-action-copy')).to.have.length(1);
        host.querySelector('.message-action-copy').click();
        expect(copied).to.deep.equal(['Starting the search.\n\nFound everything.']);
      });

      it('keeps earlier responses copyable while the next response is in progress', () => {
        const host = document.createElement('div');
        const messages = [
          user('First question'), assistant('First answer.'),
          user('Second question'), assistant('Second answer.'), activity,
        ];
        render(renderMessages({ messages, thinking: true }), host);
        expect(host.querySelectorAll('.message-action-copy')).to.have.length(1);
        host.querySelector('.message-action-copy').click();
        expect(copied).to.deep.equal(['First answer.']);
        render(renderMessages({ messages }), host);
        expect(host.querySelectorAll('.message-action-copy')).to.have.length(2);
        host.querySelectorAll('.message-action-copy')[1].click();
        expect(copied).to.deep.equal(['First answer.', 'Second answer.']);
      });

      it('does not offer an empty copy action for tool-only or empty responses', () => {
        const host = document.createElement('div');
        render(renderMessages({ messages: [user('Search'), activity] }), host);
        expect(host.querySelector('.message-action-copy')).to.equal(null);
        expect(getResponseCopies({ messages: [user('Search'), assistant('  ')] }).size).to.equal(0);
      });

      it('supports restored response history and a single assistant greeting', () => {
        const host = document.createElement('div');
        render(renderMessages({ messages: [assistant('Welcome!')] }), host);
        host.querySelector('.message-action-copy').click();
        expect(copied).to.deep.equal(['Welcome!']);
        render(renderMessages({
          messages: [user('Search'), activity, assistant('First paragraph.'), assistant('Last paragraph.')],
        }), host);
        expect(host.querySelectorAll('.message-action-copy')).to.have.length(1);
        host.querySelector('.message-action-copy').click();
        expect(copied).to.deep.equal(['Welcome!', 'First paragraph.\n\nLast paragraph.']);
      });
    });
  });

  it('does not intercept Enter at the wrapper — leaves it to native per-button activation', () => {
    const decisions = [];
    const host = mount(pending, (id, approved) => decisions.push({ id, approved }));
    host.querySelector('.permission-row-buttons')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(decisions).to.deep.equal([]);
  });

  it('ignores keys other than Enter/Escape', () => {
    const decisions = [];
    const host = mount(pending, (id, approved) => decisions.push({ id, approved }));
    host.querySelector('.permission-row-buttons')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    expect(decisions).to.deep.equal([]);
  });
});
