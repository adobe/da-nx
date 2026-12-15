# Share-conversation offer (chat-ao)

Client half of the bridge's `offer_share_conversation` tool
(Adobe-AEM-Sites/aem-sites-claudebridge#569, bridge doc
`docs/share-conversation-offer-spec.md`).

## Flow

1. The model calls `offer_share_conversation` when it judges the user is stuck
   with the assistant. The bridge resolves the tool call itself and sends a
   `share_conversation_offer` event: `{ tool_use_id, reason }`. Events without
   `tool_use_id` are ignored.
2. `BaseChatController._onShareConversationOffer` stores it as
   `_pendingShareOffer`. It does not set `thinking`, and `_done()` does not
   clear it: nothing waits on the user, so it stays until the user decides.
   `startNewEpisode` and `_loadEpisode` (both harnesses) clear it.
3. `chat-ao.js` renders `<nx-share-offer-card>` and passes its own
   `_context`, `episodeId` and `_harness`. The card does not look these up
   itself, so it reports the chat it belongs to, also when `chat-ao` was given
   an explicit context. `onAccepted` uses the controller captured at render, so a
   card that resolves after a reset can't reach a different controller.
4. Accept posts to `DA_FEEDBACK` with `sessionId` = the chat-ao episode id and
   `context.harness` = `legacy` / `coworker` / `cma`. Without an episode id it
   posts nothing and shows an error rather than claiming success. The model's
   reason is shown in the card before consent and included in the message;
   the consent text names email, current page and conversation. Decline only
   dismisses. Nothing goes back to the chat session.
5. On success the card calls `markShareOfferAccepted(toolUseId)`, so acceptance
   lives on the controller and only applies to the offer that was accepted. A
   view that remounts on the same shared session shows the thank-you state
   instead of offering again.
6. A result that resolves after a different offer replaced the pending one is
   ignored.

`context.harness` uses the same `resolveHarness` values as the feedback
dialog, so both sources can be queried together.
