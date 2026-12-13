# User guide (Agents & Admins)

## The inbox

- **Live updates**: new messages, reactions and status changes stream
  in over realtime — no refresh needed.
- **Reply**: type in the composer; attach media with the paperclip
  (images, audio, video, documents — stored in your Supabase bucket).
- **Quote**: hover a bubble → reply arrow to quote it.
- **Templates & quick replies**: the lightning icon in the composer
  inserts a template; quick replies are your personal snippets.
- **Assign**: take or hand over a conversation from the header.
- **Resolve**: mark a thread done — it leaves the active queue.
- **Connection banner**: an amber strip above the conversation list
  means WhatsApp is not connected — click "Open WhatsApp settings".

## Contacts

Every inbound message creates/updates a contact automatically
(phone-number keyed). Add tags, notes, custom fields and pipeline
deals from the contact page. Contacts → Import (CSV) brings your
existing list.

## Pipelines

Settings → Pipelines defines stages and values. Drag deals between
stages; the dashboard totals update per pipeline.

## Broadcasts

Broadcasts → New broadcast: pick an audience (tags or segment), a
template, and a schedule window. The wizard paces the send
automatically (batches, per-recipient statuses, resumable).

## Automations & flows

Automations fire on inbound triggers (keyword, first message, …).
Flows are multi-step visual sequences (send → wait → tag → …).

## Roles

| Role   | Can                                          |
| ------ | -------------------------------------------- |
| Owner  | everything incl. billing, ownership transfer |
| Admin  | settings, members, WhatsApp, templates       |
| Agent  | inbox, contacts, deals, broadcasts           |
| Viewer | read-only                                    |

## AI assistant

Optional, per-account API key (Settings → AI Assistant). "Draft with
AI" writes a reply you review before sending; auto-reply handles
after-hours inbound on conversations you choose.
