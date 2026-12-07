import { assert, describe, it } from 'vitest';
import type { IExecuteFunctions } from 'n8n-workflow';

import { Pushee } from '../nodes/Pushee/Pushee.node';
import { executeContext, httpError, rejects, type Responder } from './helpers';

const API = 'https://pushee.io/api/v1';

async function run(params: Record<string, unknown>, respond: Responder = () => ({ ok: true })) {
	const { context, calls } = executeContext(params, respond);
	const output = await new Pushee().execute.call(context as unknown as IExecuteFunctions);
	return { output: output[0], calls };
}

describe('Pushee node requests', () => {
	it('Notification > Send to external ids with options and Idempotency-Key', async () => {
		const { output, calls } = await run(
			{
				resource: 'notification',
				operation: 'send',
				title: 'Order shipped',
				body: 'Your order #1042 is on its way.',
				target: 'externalIds',
				externalIds: 'user-42, user-43\nuser-44',
				options: {
					imageUrl: 'https://cdn.example.com/1042.jpg',
					data: '{"order_id":"1042","deep_link":"acme://orders/1042"}',
					collapseId: 'order-1042',
					idempotencyKey: 'order-1042',
				},
			},
			() => ({ id: 'n1', status: 'queued' }),
		);

		assert.strictEqual(calls.length, 1);
		const { credential, options } = calls[0];
		assert.strictEqual(credential, 'pusheeApi');
		assert.strictEqual(options.method, 'POST');
		assert.strictEqual(options.url, `${API}/notifications`);
		assert.strictEqual(options.json, true);
		assert.deepEqual(options.headers, {
			Accept: 'application/json',
			'Idempotency-Key': 'order-1042',
		});
		assert.deepEqual(options.body, {
			title: 'Order shipped',
			body: 'Your order #1042 is on its way.',
			external_ids: ['user-42', 'user-43', 'user-44'],
			image_url: 'https://cdn.example.com/1042.jpg',
			data: { order_id: '1042', deep_link: 'acme://orders/1042' },
			collapse_id: 'order-1042',
		});
		assert.deepEqual(output, [{ json: { id: 'n1', status: 'queued' }, pairedItem: { item: 0 } }]);
	});

	it('Notification > Send to all, segment and subscriber ids sends exactly one target', async () => {
		const all = await run({
			resource: 'notification',
			operation: 'send',
			title: 'Hi',
			target: 'all',
		});
		assert.deepEqual(all.calls[0].options.body, { title: 'Hi', all: true });
		assert.deepEqual(all.calls[0].options.headers, { Accept: 'application/json' });

		const segment = await run({
			resource: 'notification',
			operation: 'send',
			title: 'Hi',
			target: 'segmentId',
			segmentId: '01SEG',
		});
		assert.deepEqual(segment.calls[0].options.body, { title: 'Hi', segment_id: '01SEG' });

		const subs = await run({
			resource: 'notification',
			operation: 'send',
			title: 'Hi',
			target: 'subscriberIds',
			subscriberIds: '01A,01B',
			options: { ignoreFrequencyCap: true },
		});
		assert.deepEqual(subs.calls[0].options.body, {
			title: 'Hi',
			subscriber_ids: ['01A', '01B'],
			ignore_frequency_cap: true,
		});
	});

	it('Notification > Send refuses invalid input before any request', async () => {
		await rejects(
			run({
				resource: 'notification',
				operation: 'send',
				title: 'Hi',
				target: 'externalIds',
				externalIds: ' , ',
			}),
			/External IDs needs at least one entry/,
		);
		await rejects(
			run({
				resource: 'notification',
				operation: 'send',
				title: 'Hi',
				target: 'all',
				options: { data: '[1,2]' },
			}),
			/Data must be a JSON object/,
		);
	});

	it('Subscriber > Update Tags by subscriber id', async () => {
		const { calls } = await run({
			resource: 'subscriber',
			operation: 'updateTags',
			identifyBy: 'subscriberId',
			subscriberId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
			tags: '{"plan":"enterprise","seats":25,"beta":null}',
		});
		assert.strictEqual(calls.length, 1);
		assert.strictEqual(calls[0].options.method, 'PUT');
		assert.strictEqual(calls[0].options.url, `${API}/subscribers/01ARZ3NDEKTSV4RRFFQ69G5FAV/tags`);
		assert.deepEqual(calls[0].options.body, {
			tags: { plan: 'enterprise', seats: 25, beta: null },
		});
	});

	it('Subscriber > Update Tags by external id looks up, then updates every device', async () => {
		const { calls, output } = await run(
			{
				resource: 'subscriber',
				operation: 'updateTags',
				identifyBy: 'externalId',
				externalId: 'user-42',
				verifiedOnly: true,
				tags: { plan: 'pro' },
			},
			(options) => {
				if (options.url.endsWith('/subscribers/lookup')) {
					return {
						data: [
							{
								external_id: 'user-42',
								subscribers: [
									{ id: '01IOS', identity_verified: true },
									{ id: '01AND', identity_verified: true },
								],
							},
						],
						missing: [],
					};
				}
				return { id: options.url.split('/').slice(-2)[0], tags: { plan: 'pro' } };
			},
		);

		assert.deepEqual(
			calls.map((call) => `${call.options.method} ${call.options.url}`),
			[
				`POST ${API}/subscribers/lookup`,
				`PUT ${API}/subscribers/01IOS/tags`,
				`PUT ${API}/subscribers/01AND/tags`,
			],
		);
		assert.deepEqual(calls[0].options.body, { external_ids: ['user-42'], verified_only: true });
		assert.deepEqual(calls[1].options.body, { tags: { plan: 'pro' } });
		assert.strictEqual(output.length, 1);
		assert.strictEqual(output[0].json.external_id, 'user-42');
		assert.strictEqual(output[0].json.updated_count, 2);
	});

	it('Subscriber > Update Tags by external id with no devices updates nothing', async () => {
		const { calls, output } = await run(
			{
				resource: 'subscriber',
				operation: 'updateTags',
				identifyBy: 'externalId',
				externalId: 'nobody',
				tags: '{"plan":"pro"}',
			},
			() => ({ data: [], missing: ['nobody'] }),
		);
		assert.strictEqual(calls.length, 1);
		assert.deepEqual(calls[0].options.body, { external_ids: ['nobody'] });
		assert.deepEqual(output[0].json, { external_id: 'nobody', updated_count: 0, subscribers: [] });
	});

	it('Event > Track by external id with properties and value', async () => {
		const { calls, output } = await run(
			{
				resource: 'event',
				operation: 'track',
				eventName: 'purchase',
				eventIdentifyBy: 'externalId',
				eventExternalId: 'user-42',
				eventOptions: { properties: '{"sku":"PRO-12","first":true}', value: 49.9 },
			},
			() => ({ recorded: 1 }),
		);
		assert.strictEqual(calls[0].options.method, 'POST');
		assert.strictEqual(calls[0].options.url, `${API}/events`);
		assert.deepEqual(calls[0].options.body, {
			events: [
				{
					name: 'purchase',
					external_id: 'user-42',
					properties: { sku: 'PRO-12', first: true },
					value: 49.9,
				},
			],
		});
		assert.deepEqual(output[0].json, { recorded: 1 });
	});

	it('Event > Track by subscriber id', async () => {
		const { calls } = await run({
			resource: 'event',
			operation: 'track',
			eventName: 'signup',
			eventIdentifyBy: 'subscriberId',
			eventSubscriberId: '01SUB',
		});
		assert.deepEqual(calls[0].options.body, {
			events: [{ name: 'signup', subscriber_id: '01SUB' }],
		});
	});

	it('Segment > Get Many returns one item per segment', async () => {
		const { calls, output } = await run({ resource: 'segment', operation: 'getAll' }, () => ({
			data: [
				{ id: '01S1', name: 'Germany on iOS' },
				{ id: '01S2', name: 'Beta' },
			],
			truncated: false,
		}));
		assert.strictEqual(calls[0].options.method, 'GET');
		assert.strictEqual(calls[0].options.url, `${API}/segments`);
		assert.strictEqual(calls[0].options.body, undefined);
		assert.deepEqual(
			output.map((item) => item.json.name),
			['Germany on iOS', 'Beta'],
		);
	});

	it('User > Get percent-encodes the external id', async () => {
		const { calls } = await run({
			resource: 'user',
			operation: 'get',
			userExternalId: 'user/42 ä',
		});
		assert.strictEqual(calls[0].options.method, 'GET');
		assert.strictEqual(calls[0].options.url, `${API}/users/user%2F42%20%C3%A4`);
	});

	it('SMS > Send to phone numbers, unwraps data', async () => {
		const { calls, output } = await run(
			{
				resource: 'sms',
				operation: 'send',
				smsBody: 'Your code is 123456',
				smsTarget: 'phoneNumbers',
				smsPhoneNumbers: '+4915112345678',
				smsOptions: { respectQuietHours: 'false', sendAt: '2026-12-08T10:00:00Z' },
			},
			() => ({ data: { id: 'sms1', status: 'queued' } }),
		);
		assert.strictEqual(calls[0].options.url, `${API}/sms`);
		assert.deepEqual(calls[0].options.body, {
			body: 'Your code is 123456',
			to: { phone_numbers: ['+4915112345678'] },
			send_at: '2026-12-08T10:00:00Z',
			respect_quiet_hours: false,
		});
		assert.deepEqual(output[0].json, { id: 'sms1', status: 'queued' });
	});

	it('SMS > Send to all leaves quiet hours at the project default', async () => {
		const { calls } = await run({
			resource: 'sms',
			operation: 'send',
			smsBody: 'Hello',
			smsTarget: 'all',
			smsOptions: { respectQuietHours: 'default' },
		});
		assert.deepEqual(calls[0].options.body, { body: 'Hello', to: { all: true } });
	});

	it('Email > Send to addresses with HTML, merge data and Idempotency-Key', async () => {
		const { calls, output } = await run(
			{
				resource: 'email',
				operation: 'send',
				emailSubject: 'Your receipt',
				emailAudience: 'to',
				emailTo: 'ada@example.com',
				emailContent: 'html',
				emailHtml: '<p>Order {{ order }} is paid.</p>',
				emailOptions: {
					data: { order: 'A-1001' },
					idempotencyKey: 'receipt-A-1001',
					fromName: 'Acme',
				},
			},
			() => ({ data: { id: 'e1', status: 'queued' } }),
		);
		assert.strictEqual(calls[0].options.url, `${API}/emails`);
		assert.strictEqual(
			(calls[0].options.headers as Record<string, string>)['Idempotency-Key'],
			'receipt-A-1001',
		);
		assert.deepEqual(calls[0].options.body, {
			subject: 'Your receipt',
			to: ['ada@example.com'],
			html: '<p>Order {{ order }} is paid.</p>',
			data: { order: 'A-1001' },
			from_name: 'Acme',
		});
		assert.deepEqual(output[0].json, { id: 'e1', status: 'queued' });
	});

	it('Email > Send a campaign to a segment with a template', async () => {
		const { calls } = await run({
			resource: 'email',
			operation: 'send',
			emailSubject: 'News',
			emailAudience: 'segmentId',
			emailSegmentId: '01SEG',
			emailContent: 'templateId',
			emailTemplateId: '01TPL',
			emailOptions: { kind: 'campaign' },
		});
		assert.deepEqual(calls[0].options.body, {
			subject: 'News',
			kind: 'campaign',
			segment_id: '01SEG',
			template_id: '01TPL',
		});
	});

	it('API errors surface as NodeApiError with the HTTP status', async () => {
		await rejects(
			run({ resource: 'user', operation: 'get', userExternalId: 'nobody' }, () =>
				httpError(404, 'Not found.'),
			),
			(error: Error & { httpCode?: string }) => {
				assert.strictEqual(error.constructor.name, 'NodeApiError');
				assert.strictEqual(error.httpCode, '404');
				return true;
			},
		);
	});
});
