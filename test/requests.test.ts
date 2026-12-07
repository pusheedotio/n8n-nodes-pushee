import { assert, describe, it } from 'vitest';

import { normalizeEventSelection, WEBHOOK_EVENT_TYPES } from '../nodes/shared/events';
import {
	apiUrl,
	buildCreateWebhook,
	buildDeleteWebhook,
	buildGetWebhook,
	buildSendEmail,
	buildSendSms,
	buildTrackEvent,
	parseList,
} from '../nodes/shared/requests';
import { isNotFoundError, toHttpOptions } from '../nodes/shared/transport';

describe('request builders', () => {
	it('builds API URLs', () => {
		assert.strictEqual(apiUrl('/ping'), 'https://pushee.io/api/v1/ping');
	});

	it('parses lists from strings and arrays', () => {
		assert.deepEqual(parseList('a, b,,\n c '), ['a', 'b', 'c']);
		assert.deepEqual(parseList(['a', ' b ', '']), ['a', 'b']);
		assert.deepEqual(parseList(undefined), []);
	});

	it('builds webhook requests with encoded ids', () => {
		assert.deepEqual(buildCreateWebhook('https://n8n.test/webhook/x', ['*'], 'n8n'), {
			method: 'POST',
			path: '/webhooks',
			body: { url: 'https://n8n.test/webhook/x', events: ['*'], description: 'n8n' },
		});
		assert.strictEqual(buildGetWebhook('01H/../x').path, '/webhooks/01H%2F..%2Fx');
		assert.strictEqual(buildDeleteWebhook('01H').method, 'DELETE');
		assert.throws(() => buildCreateWebhook('https://n8n.test', []), /at least one event/);
	});

	it('refuses raw addresses for campaign emails and unknown targets', () => {
		assert.throws(
			() =>
				buildSendEmail({
					subject: 's',
					audience: 'to',
					to: 'a@b.c',
					content: 'html',
					html: 'x',
					kind: 'campaign',
				}),
			/transactional/,
		);
		assert.throws(() => buildSendSms({ body: 'x', target: 'nope' as never }), /Unknown target/);
		assert.throws(
			() => buildTrackEvent({ name: 'x', identifyBy: 'externalId', id: 'u', value: 'abc' }),
			/Value must be a number/,
		);
	});

	it('turns a request into n8n options', () => {
		assert.deepEqual(toHttpOptions({ method: 'GET', path: '/segments' }), {
			method: 'GET',
			url: 'https://pushee.io/api/v1/segments',
			headers: { Accept: 'application/json' },
			json: true,
		});
	});

	it('detects 404 errors in the shapes n8n uses', () => {
		assert.strictEqual(isNotFoundError({ httpCode: '404' }), true);
		assert.strictEqual(isNotFoundError({ response: { status: 404 } }), true);
		assert.strictEqual(isNotFoundError({ cause: { statusCode: 404 } }), true);
		assert.strictEqual(isNotFoundError({ httpCode: '500' }), false);
		assert.strictEqual(isNotFoundError(undefined), false);
	});
});

describe('webhook event types', () => {
	it('lists * and the documented types, opt-in types flagged', () => {
		const values = WEBHOOK_EVENT_TYPES.map((event) => event.value);
		assert.strictEqual(values[0], '*');
		assert.strictEqual(values.length, 27);
		assert.deepEqual(
			WEBHOOK_EVENT_TYPES.filter((event) => event.optIn).map((event) => event.value),
			[
				'delivery.failed',
				'email.sent',
				'email.delivered',
				'email.bounced',
				'email.unsubscribed',
				'sms.sent',
				'sms.delivered',
				'sms.failed',
				'sms.received',
				'journey.enrolled',
				'journey.completed',
				'journey.message_sent',
				'export.completed',
				'export.failed',
				'in_app_message.clicked',
			],
		);
	});

	it('normalises a selection', () => {
		assert.deepEqual(normalizeEventSelection(['a', '*', 'a', ' ', 'b']), ['*', 'a', 'b']);
		assert.deepEqual(normalizeEventSelection('nope'), []);
	});
});
