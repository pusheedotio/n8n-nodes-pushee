import { assert, describe, it } from 'vitest';
import type { IDataObject, IHookFunctions, IWebhookFunctions } from 'n8n-workflow';

import { PusheeTrigger } from '../nodes/PusheeTrigger/PusheeTrigger.node';
import { computeSignature } from '../nodes/shared/signature';
import { httpError, mockHttp, node, rejects, type Responder } from './helpers';

const API = 'https://pushee.io/api/v1';
const WEBHOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';

function hookContext(staticData: IDataObject, events: string[], respond: Responder) {
	const http = mockHttp(respond);
	const warnings: string[] = [];
	const context = {
		getWorkflowStaticData: () => staticData,
		getNodeParameter: (name: string) => (name === 'events' ? events : undefined),
		getNodeWebhookUrl: () => WEBHOOK_URL,
		getWorkflow: () => ({ id: 'wf1', name: 'CRM sync', active: true }),
		getCredentials: async () => ({ apiKey: 'sk_test' }),
		getNode: () => node,
		logger: { warn: (message: string) => warnings.push(message) },
		helpers: { httpRequestWithAuthentication: http.httpRequestWithAuthentication },
	};
	return { context: context as unknown as IHookFunctions, calls: http.calls, warnings };
}

const methods = () => new PusheeTrigger().webhookMethods.default;

describe('Pushee Trigger webhook lifecycle', () => {
	it('create() registers the endpoint and stores id and secret in static data', async () => {
		const staticData: IDataObject = {};
		const { context, calls } = hookContext(
			staticData,
			['notification.sent', '*', 'delivery.failed'],
			() => ({
				id: '01HOOK',
				url: WEBHOOK_URL,
				events: ['*', 'notification.sent', 'delivery.failed'],
				secret: 'whsec_created',
			}),
		);

		assert.strictEqual(await methods().create.call(context), true);
		assert.strictEqual(calls.length, 1);
		assert.strictEqual(calls[0].credential, 'pusheeApi');
		assert.strictEqual(calls[0].options.method, 'POST');
		assert.strictEqual(calls[0].options.url, `${API}/webhooks`);
		assert.deepEqual(calls[0].options.body, {
			url: WEBHOOK_URL,
			events: ['*', 'notification.sent', 'delivery.failed'],
			description: 'n8n: CRM sync',
		});
		assert.deepEqual(staticData, { webhookId: '01HOOK', webhookSecret: 'whsec_created' });
	});

	it('create() fails when Pushee returns no secret', async () => {
		const { context } = hookContext({}, ['*'], () => ({ id: '01HOOK' }));
		await rejects(methods().create.call(context), /did not return its id and secret/);
	});

	it('checkExists() is false without stored data and makes no request', async () => {
		const { context, calls } = hookContext({}, ['*'], () => ({}));
		assert.strictEqual(await methods().checkExists.call(context), false);
		assert.strictEqual(calls.length, 0);
	});

	it('checkExists() is true when the endpoint matches URL and events', async () => {
		const staticData: IDataObject = { webhookId: '01HOOK', webhookSecret: 'whsec_x' };
		const { context, calls } = hookContext(staticData, ['notification.sent', '*'], () => ({
			id: '01HOOK',
			url: WEBHOOK_URL,
			events: ['*', 'notification.sent'],
		}));
		assert.strictEqual(await methods().checkExists.call(context), true);
		assert.strictEqual(calls[0].options.method, 'GET');
		assert.strictEqual(calls[0].options.url, `${API}/webhooks/01HOOK`);
		assert.strictEqual(staticData.webhookId, '01HOOK');
	});

	it('checkExists() forgets an endpoint that Pushee no longer has (404)', async () => {
		const staticData: IDataObject = { webhookId: '01GONE', webhookSecret: 'whsec_x' };
		const { context } = hookContext(staticData, ['*'], () => httpError(404, 'Not found.'));
		assert.strictEqual(await methods().checkExists.call(context), false);
		assert.deepEqual(staticData, {});
	});

	it('checkExists() replaces an endpoint whose events changed', async () => {
		const staticData: IDataObject = { webhookId: '01HOOK', webhookSecret: 'whsec_x' };
		const { context, calls } = hookContext(staticData, ['subscriber.created'], (options) =>
			options.method === 'GET' ? { id: '01HOOK', url: WEBHOOK_URL, events: ['*'] } : undefined,
		);
		assert.strictEqual(await methods().checkExists.call(context), false);
		assert.deepEqual(
			calls.map((call) => `${call.options.method} ${call.options.url}`),
			[`GET ${API}/webhooks/01HOOK`, `DELETE ${API}/webhooks/01HOOK`],
		);
		assert.deepEqual(staticData, {});
	});

	it('checkExists() propagates other API errors', async () => {
		const { context } = hookContext({ webhookId: '01HOOK', webhookSecret: 'x' }, ['*'], () =>
			httpError(403, 'This API key lacks the webhooks:read scope.'),
		);
		await rejects(methods().checkExists.call(context), (error: Error & { httpCode?: string }) => {
			assert.strictEqual(error.httpCode, '403');
			return true;
		});
	});

	it('delete() removes the endpoint and clears static data', async () => {
		const staticData: IDataObject = { webhookId: '01HOOK', webhookSecret: 'whsec_x' };
		const { context, calls } = hookContext(staticData, ['*'], () => undefined);
		assert.strictEqual(await methods().delete.call(context), true);
		assert.strictEqual(calls[0].options.method, 'DELETE');
		assert.strictEqual(calls[0].options.url, `${API}/webhooks/01HOOK`);
		assert.deepEqual(staticData, {});
	});

	it('delete() treats 404 as already deleted', async () => {
		const staticData: IDataObject = { webhookId: '01HOOK', webhookSecret: 'whsec_x' };
		const { context } = hookContext(staticData, ['*'], () => httpError(404));
		assert.strictEqual(await methods().delete.call(context), true);
		assert.deepEqual(staticData, {});
	});

	it('delete() reports failure on other errors and keeps the data', async () => {
		const staticData: IDataObject = { webhookId: '01HOOK', webhookSecret: 'whsec_x' };
		const { context, warnings } = hookContext(staticData, ['*'], () => httpError(500));
		assert.strictEqual(await methods().delete.call(context), false);
		assert.strictEqual(staticData.webhookId, '01HOOK');
		assert.strictEqual(warnings.length, 1);
	});

	it('full lifecycle: create, checkExists, delete', async () => {
		const staticData: IDataObject = {};
		const store = new Map<string, IDataObject>();
		const { context } = hookContext(staticData, ['*'], (options) => {
			const id = options.url.split('/').pop() as string;
			if (options.method === 'POST') {
				const endpoint = { ...(options.body as IDataObject), id: '01NEW', secret: 'whsec_new' };
				store.set('01NEW', endpoint);
				return endpoint;
			}
			if (options.method === 'GET') return store.get(id) ?? httpError(404);
			if (options.method === 'DELETE') return store.delete(id) ? undefined : httpError(404);
			return httpError(405);
		});

		assert.strictEqual(await methods().checkExists.call(context), false);
		assert.strictEqual(await methods().create.call(context), true);
		assert.strictEqual(await methods().checkExists.call(context), true);
		assert.strictEqual(await methods().delete.call(context), true);
		assert.strictEqual(store.size, 0);
		assert.strictEqual(await methods().checkExists.call(context), false);
	});
});

describe('Pushee Trigger webhook()', () => {
	const secret = 'whsec_trigger_secret';
	const body =
		'{"id":"01EVT","type":"notification.sent","created_at":"2026-12-06T10:00:42.512Z","project_id":"01PRJ","data":{"notification":{"id":"01N","status":"sent"}}}';

	function webhookContext(
		rawBody: Buffer | undefined,
		header: string | undefined,
		readRawBody?: () => Promise<void>,
	) {
		const response: { status?: number; body?: unknown } = {};
		const req: IDataObject & { rawBody?: Buffer } = {
			rawBody,
			headers: header === undefined ? {} : { 'pushee-signature': header },
		};
		if (readRawBody) {
			req.readRawBody = async () => {
				await readRawBody();
				req.rawBody = Buffer.from(body, 'utf8');
			};
		}
		const res = {
			status(code: number) {
				response.status = code;
				return res;
			},
			json(payload: unknown) {
				response.body = payload;
				return res;
			},
		};
		const context = {
			getRequestObject: () => req,
			getResponseObject: () => res,
			getWorkflowStaticData: () => ({ webhookId: '01HOOK', webhookSecret: secret }),
			getBodyData: () => JSON.parse(body),
			helpers: { returnJsonArray: (data: IDataObject) => [{ json: data }] },
		};
		return { context: context as unknown as IWebhookFunctions, response };
	}

	const now = () => Math.floor(Date.now() / 1000);

	it('emits the event when the signature is valid', async () => {
		const t = now();
		const { context, response } = webhookContext(
			Buffer.from(body, 'utf8'),
			`t=${t},v1=${computeSignature(t, body, secret)}`,
		);
		const result = await new PusheeTrigger().webhook.call(context);
		assert.strictEqual(response.status, undefined);
		assert.deepEqual(result.workflowData, [
			[
				{
					json: {
						id: '01EVT',
						type: 'notification.sent',
						created_at: '2026-12-06T10:00:42.512Z',
						project_id: '01PRJ',
						data: { notification: { id: '01N', status: 'sent' } },
					},
				},
			],
		]);
	});

	it('accepts a rotated secret as the second v1', async () => {
		const t = now();
		const header = `t=${t},v1=${computeSignature(t, body, 'whsec_new_one')},v1=${computeSignature(t, body, secret)}`;
		const { context } = webhookContext(Buffer.from(body, 'utf8'), header);
		const result = await new PusheeTrigger().webhook.call(context);
		assert.ok(result.workflowData);
	});

	it('reads the raw body when n8n has not read it yet', async () => {
		const t = now();
		let read = false;
		const { context } = webhookContext(
			undefined,
			`t=${t},v1=${computeSignature(t, body, secret)}`,
			async () => {
				read = true;
			},
		);
		const result = await new PusheeTrigger().webhook.call(context);
		assert.strictEqual(read, true);
		assert.ok(result.workflowData);
	});

	for (const [label, makeHeader, rawBody] of [
		[
			'a tampered body',
			(t: number) => `t=${t},v1=${computeSignature(t, body, secret)}`,
			body.replace('sent', 'SENT'),
		],
		[
			'a stale timestamp',
			(t: number) => `t=${t - 301},v1=${computeSignature(t - 301, body, secret)}`,
			body,
		],
		[
			'the wrong secret',
			(t: number) => `t=${t},v1=${computeSignature(t, body, 'whsec_wrong')}`,
			body,
		],
		['a missing header', () => undefined, body],
	] as Array<[string, (t: number) => string | undefined, string]>) {
		it(`answers 401 and starts no workflow for ${label}`, async () => {
			const { context, response } = webhookContext(Buffer.from(rawBody, 'utf8'), makeHeader(now()));
			const result = await new PusheeTrigger().webhook.call(context);
			assert.strictEqual(response.status, 401);
			assert.deepEqual(result, { noWebhookResponse: true });
		});
	}
});
