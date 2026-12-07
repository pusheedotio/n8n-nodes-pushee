/**
 * Pure request builders for the Pushee REST API (docs/api.md).
 * Nothing here talks to the network or to n8n, so it can be tested in isolation.
 * Every builder returns the method, the path below /api/v1 and the JSON body.
 */

import type { IDataObject, IHttpRequestMethods } from 'n8n-workflow';

export interface PusheeRequest {
	method: IHttpRequestMethods;
	/** Path below /api/v1, starting with a slash. */
	path: string;
	body?: IDataObject;
	headers?: Record<string, string>;
}

export class PusheeInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'PusheeInputError';
	}
}

export function apiUrl(path: string): string {
	return `https://pushee.io/api/v1${path}`;
}

/** Accepts a list, or a string separated by commas or new lines. Trims and drops empty entries. */
export function parseList(value: unknown): string[] {
	const raw: unknown[] = Array.isArray(value)
		? value
		: typeof value === 'string'
			? value.split(/[\n,]/)
			: value === undefined || value === null
				? []
				: [value];

	return raw.map((entry) => String(entry).trim()).filter((entry) => entry !== '');
}

/** Accepts an object or a JSON string of an object. Empty input gives undefined. */
export function parseJsonObject(value: unknown, field: string): IDataObject | undefined {
	if (value === undefined || value === null || value === '') return undefined;

	let parsed: unknown = value;
	if (typeof value === 'string') {
		if (value.trim() === '') return undefined;
		let validJson = true;
		try {
			parsed = JSON.parse(value);
		} catch {
			validJson = false;
		}
		if (!validJson) throw new PusheeInputError(`${field} must be valid JSON.`);
	}

	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new PusheeInputError(`${field} must be a JSON object.`);
	}

	return parsed as IDataObject;
}

function requireString(value: unknown, field: string): string {
	const text =
		typeof value === 'string'
			? value.trim()
			: value === undefined || value === null
				? ''
				: String(value).trim();
	if (text === '') throw new PusheeInputError(`${field} is required.`);
	return text;
}

function requireList(value: unknown, field: string): string[] {
	const list = parseList(value);
	if (list.length === 0) throw new PusheeInputError(`${field} needs at least one entry.`);
	return list;
}

function setIfPresent(body: IDataObject, key: string, value: unknown): void {
	if (value === undefined || value === null) return;
	if (typeof value === 'string' && value.trim() === '') return;
	body[key] = typeof value === 'string' ? value.trim() : (value as IDataObject[keyof IDataObject]);
}

function idempotencyHeaders(key: unknown): Record<string, string> | undefined {
	if (typeof key !== 'string' || key.trim() === '') return undefined;
	return { 'Idempotency-Key': key.trim() };
}

// ---------------------------------------------------------------------------
// Notifications: POST /notifications (scope notifications:write)
// ---------------------------------------------------------------------------

export type PushTarget = 'all' | 'externalIds' | 'subscriberIds' | 'segmentId';

export interface SendNotificationInput {
	title: string;
	body?: string;
	target: PushTarget;
	externalIds?: unknown;
	subscriberIds?: unknown;
	segmentId?: string;
	imageUrl?: string;
	data?: unknown;
	collapseId?: string;
	ignoreFrequencyCap?: boolean;
	idempotencyKey?: string;
}

export function buildSendNotification(input: SendNotificationInput): PusheeRequest {
	const body: IDataObject = { title: requireString(input.title, 'Title') };
	setIfPresent(body, 'body', input.body);

	switch (input.target) {
		case 'all':
			body.all = true;
			break;
		case 'externalIds':
			body.external_ids = requireList(input.externalIds, 'External IDs');
			break;
		case 'subscriberIds':
			body.subscriber_ids = requireList(input.subscriberIds, 'Subscriber IDs');
			break;
		case 'segmentId':
			body.segment_id = requireString(input.segmentId, 'Segment ID');
			break;
		default:
			throw new PusheeInputError(`Unknown target "${String(input.target)}".`);
	}

	setIfPresent(body, 'image_url', input.imageUrl);
	const data = parseJsonObject(input.data, 'Data');
	if (data !== undefined && Object.keys(data).length > 0) body.data = data;
	setIfPresent(body, 'collapse_id', input.collapseId);
	if (input.ignoreFrequencyCap === true) body.ignore_frequency_cap = true;

	return {
		method: 'POST',
		path: '/notifications',
		body,
		headers: idempotencyHeaders(input.idempotencyKey),
	};
}

// ---------------------------------------------------------------------------
// Subscribers: PUT /subscribers/{id}/tags, POST /subscribers/lookup (subscribers:write)
// ---------------------------------------------------------------------------

export function buildUpdateTags(subscriberId: string, tags: unknown): PusheeRequest {
	const id = requireString(subscriberId, 'Subscriber ID');
	const parsed = parseJsonObject(tags, 'Tags');
	if (parsed === undefined || Object.keys(parsed).length === 0) {
		throw new PusheeInputError('Tags must be a non-empty JSON object.');
	}

	return {
		method: 'PUT',
		path: `/subscribers/${encodeURIComponent(id)}/tags`,
		body: { tags: parsed },
	};
}

export function buildLookup(externalIds: unknown, verifiedOnly = false): PusheeRequest {
	const body: IDataObject = { external_ids: requireList(externalIds, 'External IDs') };
	if (verifiedOnly) body.verified_only = true;
	return { method: 'POST', path: '/subscribers/lookup', body };
}

export interface LookupResponse {
	data?: Array<{
		external_id: string;
		subscribers?: Array<{ id: string; identity_verified?: boolean }>;
	}>;
	missing?: string[];
}

/** The subscriber ids that a lookup answer lists for one external id. */
export function subscriberIdsFromLookup(response: LookupResponse, externalId: string): string[] {
	const entry = (response.data ?? []).find((item) => item.external_id === externalId);
	return (entry?.subscribers ?? []).map((subscriber) => subscriber.id);
}

// ---------------------------------------------------------------------------
// Events: POST /events (events:write)
// ---------------------------------------------------------------------------

export interface TrackEventInput {
	name: string;
	identifyBy: 'externalId' | 'subscriberId';
	id: string;
	properties?: unknown;
	value?: number | string;
	notificationId?: string;
}

export function buildTrackEvent(input: TrackEventInput): PusheeRequest {
	const event: IDataObject = { name: requireString(input.name, 'Event Name') };
	const id = requireString(
		input.id,
		input.identifyBy === 'externalId' ? 'External ID' : 'Subscriber ID',
	);
	if (input.identifyBy === 'externalId') event.external_id = id;
	else if (input.identifyBy === 'subscriberId') event.subscriber_id = id;
	else throw new PusheeInputError(`Unknown identifier "${String(input.identifyBy)}".`);

	const properties = parseJsonObject(input.properties, 'Properties');
	if (properties !== undefined && Object.keys(properties).length > 0) event.properties = properties;

	if (input.value !== undefined && input.value !== null && input.value !== '') {
		const value = Number(input.value);
		if (!Number.isFinite(value)) throw new PusheeInputError('Value must be a number.');
		event.value = value;
	}
	setIfPresent(event, 'notification', input.notificationId);

	return { method: 'POST', path: '/events', body: { events: [event] } };
}

// ---------------------------------------------------------------------------
// Segments: GET /segments (segments:read); Users: GET /users/{external_id} (users:read)
// ---------------------------------------------------------------------------

export function buildListSegments(): PusheeRequest {
	return { method: 'GET', path: '/segments' };
}

export function buildGetUser(externalId: string): PusheeRequest {
	// The docs require the external id percent-encoded in the path (user/42 -> user%2F42).
	// The raw value is used as given: surrounding spaces could be part of the id.
	if (typeof externalId !== 'string' || externalId === '') {
		throw new PusheeInputError('External ID is required.');
	}
	return { method: 'GET', path: `/users/${encodeURIComponent(externalId)}` };
}

// ---------------------------------------------------------------------------
// SMS: POST /sms (sms:write)
// ---------------------------------------------------------------------------

export type SmsTarget = 'all' | 'segmentId' | 'subscriberIds' | 'externalIds' | 'phoneNumbers';

export interface SendSmsInput {
	body: string;
	target: SmsTarget;
	segmentId?: string;
	subscriberIds?: unknown;
	externalIds?: unknown;
	phoneNumbers?: unknown;
	sendAt?: string;
	respectQuietHours?: 'default' | 'true' | 'false' | boolean;
}

export function buildSendSms(input: SendSmsInput): PusheeRequest {
	const to: IDataObject = {};
	switch (input.target) {
		case 'all':
			to.all = true;
			break;
		case 'segmentId':
			to.segment_id = requireString(input.segmentId, 'Segment ID');
			break;
		case 'subscriberIds':
			to.subscriber_ids = requireList(input.subscriberIds, 'SMS Subscriber IDs');
			break;
		case 'externalIds':
			to.external_ids = requireList(input.externalIds, 'External IDs');
			break;
		case 'phoneNumbers':
			to.phone_numbers = requireList(input.phoneNumbers, 'Phone Numbers');
			break;
		default:
			throw new PusheeInputError(`Unknown target "${String(input.target)}".`);
	}

	const body: IDataObject = { body: requireString(input.body, 'Message'), to };
	setIfPresent(body, 'send_at', input.sendAt);
	if (input.respectQuietHours === true || input.respectQuietHours === 'true') {
		body.respect_quiet_hours = true;
	} else if (input.respectQuietHours === false || input.respectQuietHours === 'false') {
		body.respect_quiet_hours = false;
	}

	return { method: 'POST', path: '/sms', body };
}

// ---------------------------------------------------------------------------
// Emails: POST /emails (emails:write)
// ---------------------------------------------------------------------------

export type EmailAudience = 'to' | 'contactIds' | 'externalIds' | 'segmentId' | 'allContacts';
export type EmailContent = 'html' | 'templateId';

export interface SendEmailInput {
	subject: string;
	audience: EmailAudience;
	to?: unknown;
	contactIds?: unknown;
	externalIds?: unknown;
	segmentId?: string;
	content: EmailContent;
	html?: string;
	templateId?: string;
	kind?: 'transactional' | 'campaign';
	preheader?: string;
	text?: string;
	data?: unknown;
	fromEmail?: string;
	fromName?: string;
	replyTo?: string;
	providerId?: string;
	name?: string;
	sendAt?: string;
	idempotencyKey?: string;
}

export function buildSendEmail(input: SendEmailInput): PusheeRequest {
	const body: IDataObject = { subject: requireString(input.subject, 'Subject') };
	if (input.kind === 'campaign' || input.kind === 'transactional') body.kind = input.kind;

	switch (input.audience) {
		case 'to':
			if (input.kind === 'campaign') {
				throw new PusheeInputError('Raw addresses can only be used for transactional emails.');
			}
			body.to = requireList(input.to, 'To');
			break;
		case 'contactIds':
			body.contact_ids = requireList(input.contactIds, 'Contact IDs');
			break;
		case 'externalIds':
			body.external_ids = requireList(input.externalIds, 'External IDs');
			break;
		case 'segmentId':
			body.segment_id = requireString(input.segmentId, 'Segment ID');
			break;
		case 'allContacts':
			body.all_contacts = true;
			break;
		default:
			throw new PusheeInputError(`Unknown audience "${String(input.audience)}".`);
	}

	if (input.content === 'html') body.html = requireString(input.html, 'HTML');
	else if (input.content === 'templateId')
		body.template_id = requireString(input.templateId, 'Template ID');
	else throw new PusheeInputError(`Unknown content "${String(input.content)}".`);

	setIfPresent(body, 'preheader', input.preheader);
	setIfPresent(body, 'text', input.text);
	const data = parseJsonObject(input.data, 'Merge Data');
	if (data !== undefined && Object.keys(data).length > 0) body.data = data;
	setIfPresent(body, 'from_email', input.fromEmail);
	setIfPresent(body, 'from_name', input.fromName);
	setIfPresent(body, 'reply_to', input.replyTo);
	setIfPresent(body, 'provider_id', input.providerId);
	setIfPresent(body, 'name', input.name);
	setIfPresent(body, 'send_at', input.sendAt);

	return {
		method: 'POST',
		path: '/emails',
		body,
		headers: idempotencyHeaders(input.idempotencyKey),
	};
}

// ---------------------------------------------------------------------------
// Webhooks: POST/GET/DELETE /webhooks (webhooks:write, webhooks:read)
// ---------------------------------------------------------------------------

export function buildCreateWebhook(
	url: string,
	events: string[],
	description?: string,
): PusheeRequest {
	const target = requireString(url, 'Webhook URL');
	const list = events.filter((event) => event !== '');
	if (list.length === 0) throw new PusheeInputError('Pick at least one event.');
	const body: IDataObject = { url: target, events: list };
	setIfPresent(body, 'description', description ? description.slice(0, 255) : undefined);
	return { method: 'POST', path: '/webhooks', body };
}

export function buildGetWebhook(id: string): PusheeRequest {
	return {
		method: 'GET',
		path: `/webhooks/${encodeURIComponent(requireString(id, 'Webhook ID'))}`,
	};
}

export function buildDeleteWebhook(id: string): PusheeRequest {
	return {
		method: 'DELETE',
		path: `/webhooks/${encodeURIComponent(requireString(id, 'Webhook ID'))}`,
	};
}
