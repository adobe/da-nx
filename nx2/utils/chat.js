import { hashChange } from './utils.js';
import { resolveHarness } from './ewFlags.js';

export const CHAT_EVENT = {
  // Chat -> document: notifications chat dispatches when something happened.
  AGENT_CHANGE: 'nx-agent-change',
  TURN_COMPLETED: 'nx-chat-turn-completed',
  MESSAGE_SENT: 'nx-chat-message-sent', // { org, site } — a standalone nx-ao-input send was accepted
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

// Dev override, not persisted: ?nx-chat-ao=true forces AO for this load regardless
// of the org/site's `ew.coworker` flag. Anything else falls through to the flag.
const AO_CHAT_KEY = 'nx-chat-ao';

async function resolveAoChatConfig(context) {
  const query = new URLSearchParams(window.location.search).get(AO_CHAT_KEY);

  let state = context;
  if (!state) {
    const unsubscribe = hashChange.subscribe((s) => { state = s; });
    unsubscribe();
  }

  const { org, site } = state ?? {};
  const key = org && site ? `${org}/${site}` : null;
  if (!org || !site) {
    return {
      useAoChat: query === 'true',
      key,
      harness: 'legacy',
    };
  }

  const harness = await resolveHarness({ org, site });
  return {
    useAoChat: query === 'true' || harness !== 'legacy',
    key,
    harness,
  };
}

export async function useAoChat({ context } = {}) {
  const { useAoChat: enabled } = await resolveAoChatConfig(context);
  return enabled;
}

export async function loadChat({ context } = {}) {
  const { useAoChat: enabled, key, harness } = await resolveAoChatConfig(context);
  if (enabled) {
    await import('../blocks/chat-ao/chat-ao.js');
    const chat = document.createElement('nx-chat-ao');
    chat.harnessConfig = { key, harness };
    return chat;
  }
  await import('../blocks/chat/chat.js');
  return document.createElement('nx-chat');
}
