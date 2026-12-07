# n8n-nodes-pushee

[![CI](https://github.com/pusheedotio/n8n-nodes-pushee/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/pusheedotio/n8n-nodes-pushee/actions/workflows/ci.yml)

n8n community nodes for [Pushee](https://pushee.io), the push, SMS and email platform (a OneSignal replacement).

- **Pushee**: send push notifications, SMS and emails, track events, update subscriber tags, list segments and read users.
- **Pushee Trigger**: starts a workflow when Pushee sends a webhook event (notification sent, device registered, email bounced and more). It registers and removes its own Pushee webhook endpoint.

## Installation

In n8n: **Settings > Community Nodes > Install**, enter `n8n-nodes-pushee`, confirm. See the [n8n community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

On a self-hosted n8n without the UI installer:

```bash
cd ~/.n8n/nodes
npm install n8n-nodes-pushee
# restart n8n
```

From this repository (development):

```bash
npm install
npm run build
npm run dev   # starts a local n8n with the nodes loaded (needs Docker or Podman from n8n 3.0)
```

## Credentials

Create a **Pushee API** credential:

| Field | Value |
| --- | --- |
| REST API Key | A REST key (`sk_...`) of your project, created in the Pushee dashboard and shown once. Not the public app key. |

The credential test calls `GET /api/v1/ping`, which needs no scope. Each request sends `Authorization: Bearer sk_...`. A key belongs to one project: everything the nodes see is in that project.

### Scopes

A REST key can be limited to scopes. A key created without a list has full access. `*:write` does not include `*:read`. Give the key the scopes of the operations you use:

| Node / operation | API call | Scope |
| --- | --- | --- |
| Notification > Send | `POST /api/v1/notifications` | `notifications:write` |
| Subscriber > Update Tags (by subscriber ID) | `PUT /api/v1/subscribers/{id}/tags` | `subscribers:write` |
| Subscriber > Update Tags (by external ID) | `POST /api/v1/subscribers/lookup`, then `PUT /api/v1/subscribers/{id}/tags` per device | `subscribers:write` |
| Event > Track | `POST /api/v1/events` | `events:write` |
| Segment > Get Many | `GET /api/v1/segments` | `segments:read` |
| User > Get | `GET /api/v1/users/{external_id}` | `users:read` |
| SMS > Send | `POST /api/v1/sms` | `sms:write` |
| Email > Send | `POST /api/v1/emails` | `emails:write` |
| Pushee Trigger | `POST`, `GET`, `DELETE /api/v1/webhooks[/{id}]` | `webhooks:write` and `webhooks:read` |

A key without the needed scope gets a `403` naming the missing scope; the node shows it as an error.

## Operations

### Notification > Send

Title (required, 1 to 200 characters), body, and exactly one target: **All Subscribers**, **External IDs**, **Subscriber IDs** (comma separated, up to 1000) or a **Segment** ID. Options: image URL (`https`), data (a flat JSON object delivered with the push; put deep links here), collapse ID, ignore frequency cap, and an **Idempotency Key** (sent as the `Idempotency-Key` header: a retry with the same key and request returns the original notification instead of sending again). Returns the notification (`202`).

`external_ids` is client-asserted unless your project requires identity verification: do not send private content (codes, reset links) to external IDs before turning that on. See the [REST API reference](https://pushee.io/docs/rest-api).

### Subscriber > Update Tags

Tags as a JSON object: a value sets the tag, `null` removes it, other tags stay unchanged.

- **By Subscriber ID**: updates one device and returns the subscriber.
- **By External ID**: looks the user's devices up (`POST /subscribers/lookup`, optionally verified devices only) and updates each of them (at most 50 devices per user, the lookup limit). Returns `{ external_id, updated_count, subscribers }`; a user without devices gives `updated_count: 0`.

### Event > Track

Event name, the user (external ID) or device (subscriber ID), and optional properties (flat JSON object), value (a number such as a purchase amount) and notification ID (for outcome attribution). Returns `{ "recorded": 1 }`.

### Segment > Get Many

Returns each saved segment as its own item (`id`, `name`, `definition`, `created_at`). Pushee returns at most 500 segments.

### User > Get

Returns the user behind an external ID: aliases, `identity_verified`, `subscriber_count` and the newest 100 devices. The external ID is percent-encoded for the request, so IDs with `/` work. An unknown user is a `404` error.

### SMS > Send

Message (at most 1600 characters, 10 parts) and one target: all SMS subscribers, segment, SMS subscriber IDs, external IDs or phone numbers. Options: send at (schedule, up to 30 days), respect quiet hours (project default, yes or no). SMS go out through your Pushee gateway phones. Returns the SMS send.

### Email > Send

Subject, one audience (email addresses (transactional only, up to 50), contact IDs, external IDs, segment, all contacts) and one content (HTML or a template ID). Options: kind (transactional or campaign), preheader, plain text, merge data (JSON), from email/name, reply-to, provider ID, internal name, send at, idempotency key. Needs a connected email provider in Pushee. Returns the email.

## Pushee Trigger

Pick the event types to receive. **All Events** (`*`) is every type, also types added later, except the opt-in types `delivery.failed` and `email.*` (`email.sent`, `email.delivered`, `email.bounced`, `email.unsubscribed`), which you select by name.

What happens:

1. **Activation**: the node creates a Pushee webhook endpoint (`POST /api/v1/webhooks`) with the n8n production webhook URL and the selected events, and keeps the returned endpoint ID and signing secret (`whsec_...`) in the workflow's static data. The secret is never shown in the UI.
2. **Re-activation**: the node checks the endpoint (`GET /api/v1/webhooks/{id}`). If it was deleted in Pushee, or the URL or events changed, it is recreated.
3. **Deactivation**: the endpoint is deleted (`DELETE /api/v1/webhooks/{id}`). An endpoint that is already gone counts as deleted.
4. **Each request** is verified before the workflow runs: the `Pushee-Signature` header (`t=<unix>,v1=<hex>`) must hold an HMAC-SHA256 of `<t>.<raw body>` keyed with the endpoint secret, compared in constant time, and `t` must be within 300 seconds of the n8n server's clock. During a secret rotation the header carries two `v1` values and either one is accepted. An invalid request gets `401` and does not start the workflow. Pushee then retries it, so keep the n8n server clock in sync (NTP).

Each valid event becomes one item: `{ id, type, created_at, project_id, data }`. Delivery is at least once and in no particular order: use `id` to skip repeats. A **Send test event** from the Pushee dashboard arrives as type `webhook.test`.

Requirements and limits:

- Pushee only calls **public `https://` URLs** (outside production it also accepts `http://`, never private addresses). Your n8n must be reachable from the internet over https, and `WEBHOOK_URL` must be set correctly when n8n runs behind a proxy.
- A project has at most 10 webhook endpoints; each active Pushee Trigger uses one.
- The test URL of the n8n editor ("Listen for test event") also registers an endpoint while listening, which n8n removes again afterwards.

## Development

```bash
npm install
npm run build      # n8n-node build
npm run lint       # n8n-node lint (n8n community node rules)
npm run typecheck  # tsc over nodes, credentials and tests
npm test           # vitest, HTTP mocked, no network
```

Pure logic lives in `nodes/shared/`: `requests.ts` (request builders), `signature.ts` (Pushee-Signature verification), `events.ts` (webhook event types) and `transport.ts` (the authenticated request). The package has no runtime dependencies.

## License

[MIT](LICENSE.md)
