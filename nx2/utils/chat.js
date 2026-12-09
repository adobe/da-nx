import { hashChange } from './utils.js';
import { resolveHarness, isEwChatDisabled } from './ewFlags.js';

export const CHAT_EVENT = {
  // Chat -> document: notifications chat dispatches when something happened.
  AGENT_CHANGE: 'nx-agent-change',
  TURN_COMPLETED: 'nx-chat-turn-completed',
  HIGHLIGHT_SELECTION: 'nx-highlight-selection',

  // document -> chat: commands other components dispatch for chat to act on.
  ADD_TO_CHAT: 'nx-add-to-chat',
  SET_PROMPT: 'nx-set-prompt', // see docs/chat-ui-component.md#setting-a-prompt-programmatically
};

// Href for the ew-extensions skills app (/apps/skills) for an org/site, optional tab.
export function skillsAppHref({ org, site, tab } = {}) {
  const url = new URL(window.location.href);
  url.pathname = '/apps/skills';
  url.search = tab ? `?tab=${tab}` : '';
  url.hash = `#/${org}/${site}`;
  return url.href;
}

function currentContext(context) {
  if (context) return context;
  let state;
  const unsubscribe = hashChange.subscribe((s) => { state = s; });
  unsubscribe();
  return state ?? {};
}

// The legacy da-agent chat is retired; every site gets nx-chat-ao.
export async function useAoChat() {
  return true;
}

// Returns null when chat is switched off for the site (ew.disableChat).
export async function loadChat({ context } = {}) {
  const { org, site } = currentContext(context);
  if (org && site && await isEwChatDisabled({ org, site })) return null;
  const key = org && site ? `${org}/${site}` : null;
  const harness = key ? await resolveHarness({ org, site }) : 'cma';
  await import('../blocks/chat-ao/chat-ao.js');
  const chat = document.createElement('nx-chat-ao');
  chat.harnessConfig = { key, harness };
  return chat;
}
