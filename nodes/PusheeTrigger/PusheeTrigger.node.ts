import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { normalizeEventSelection, WEBHOOK_EVENT_TYPES } from '../shared/events';
import { buildCreateWebhook, buildDeleteWebhook, buildGetWebhook } from '../shared/requests';
import { verifyPusheeSignature } from '../shared/signature';
import { pusheeApiRequest, pusheeApiRequestOrNull } from '../shared/transport';

interface PusheeWebhookStaticData {
	webhookId?: string;
	webhookSecret?: string;
}

interface PusheeEndpoint {
	id?: string;
	url?: string;
	secret?: string;
	events?: string[];
}

/** Request headers can be a string or a list; returns the first value. */
function headerValue(value: string | string[] | undefined): string | undefined {
	return Array.isArray(value) ? value[0] : value;
}

export class PusheeTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Pushee Trigger',
		name: 'pusheeTrigger',
		icon: { light: 'file:../../icons/pushee.svg', dark: 'file:../../icons/pushee.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when Pushee sends a webhook event. Needs a REST key with the webhooks:read and webhooks:write scopes.',
		defaults: {
			name: 'Pushee Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'pusheeApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Pushee only calls public https URLs: your n8n webhook URL must be reachable from the internet over https',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['*'],
				options: WEBHOOK_EVENT_TYPES.map(({ name, value, description }) => ({
					name,
					value,
					description,
				})),
				description:
					'The event types to receive. "All Events" excludes the opt-in types (marked Opt-In), pick those by name.',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node') as PusheeWebhookStaticData;
				if (!staticData.webhookId || !staticData.webhookSecret) return false;

				const endpoint = await pusheeApiRequestOrNull<PusheeEndpoint>(
					this,
					buildGetWebhook(staticData.webhookId),
				);
				if (endpoint === null) {
					// Deleted in Pushee (dashboard or API): forget it so create() registers a new one.
					delete staticData.webhookId;
					delete staticData.webhookSecret;
					return false;
				}

				const wanted = normalizeEventSelection(this.getNodeParameter('events', []));
				const registered = normalizeEventSelection(endpoint.events ?? []);
				const sameEvents =
					wanted.length === registered.length &&
					wanted.every((event) => registered.includes(event));

				if (endpoint.url !== this.getNodeWebhookUrl('default') || !sameEvents) {
					// Out of date: remove it, create() registers the current URL and events.
					await pusheeApiRequest(this, buildDeleteWebhook(staticData.webhookId));
					delete staticData.webhookId;
					delete staticData.webhookSecret;
					return false;
				}

				return true;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookUrl = this.getNodeWebhookUrl('default');
				if (!webhookUrl) {
					throw new NodeOperationError(this.getNode(), 'n8n did not provide a webhook URL.');
				}

				const events = normalizeEventSelection(this.getNodeParameter('events', []));
				if (events.length === 0) {
					throw new NodeOperationError(this.getNode(), 'Pick at least one event.');
				}

				const workflowName = this.getWorkflow().name;
				const description = `n8n${workflowName ? `: ${workflowName}` : ''}`;

				const endpoint = await pusheeApiRequest<PusheeEndpoint>(
					this,
					buildCreateWebhook(webhookUrl, events, description),
				);

				if (!endpoint?.id || !endpoint?.secret) {
					throw new NodeOperationError(
						this.getNode(),
						'Pushee created the webhook but did not return its id and secret.',
					);
				}

				const staticData = this.getWorkflowStaticData('node') as PusheeWebhookStaticData;
				staticData.webhookId = endpoint.id;
				staticData.webhookSecret = endpoint.secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node') as PusheeWebhookStaticData;
				if (staticData.webhookId) {
					try {
						// A 404 (already deleted in Pushee) answers null: that is the state we want.
						await pusheeApiRequestOrNull(this, buildDeleteWebhook(staticData.webhookId));
					} catch (error) {
						this.logger.warn(
							`Pushee Trigger could not delete webhook ${staticData.webhookId}: ${(error as Error).message}`,
						);
						return false;
					}
				}

				delete staticData.webhookId;
				delete staticData.webhookSecret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const staticData = this.getWorkflowStaticData('node') as PusheeWebhookStaticData;

		// n8n keeps the unparsed body on the request (rawBody, a Buffer). The signature
		// covers these exact bytes, so it must not be re-encoded from the parsed JSON.
		if (!req.rawBody && typeof req.readRawBody === 'function') {
			await req.readRawBody();
		}
		const rawBody = req.rawBody as Buffer | string | undefined;

		const valid = verifyPusheeSignature({
			header: headerValue(req.headers['pushee-signature']),
			rawBody,
			secret: staticData.webhookSecret,
		});

		if (!valid) {
			const res = this.getResponseObject();
			res.status(401).json({ message: 'Invalid Pushee-Signature.' });
			return { noWebhookResponse: true };
		}

		let event: IDataObject;
		try {
			event = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody));
		} catch {
			event = this.getBodyData();
		}

		return {
			workflowData: [
				this.helpers.returnJsonArray({
					id: event.id,
					type: event.type,
					created_at: event.created_at,
					project_id: event.project_id,
					data: event.data,
				}),
			],
		};
	}
}
