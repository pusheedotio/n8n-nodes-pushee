import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	buildGetUser,
	buildListSegments,
	buildLookup,
	buildSendEmail,
	buildSendNotification,
	buildSendSms,
	buildTrackEvent,
	buildUpdateTags,
	subscriberIdsFromLookup,
	type EmailAudience,
	type EmailContent,
	type LookupResponse,
	type PushTarget,
	type SmsTarget,
} from '../shared/requests';
import { pusheeApiRequest } from '../shared/transport';

// Programmatic style: "Update Tags by external ID" needs a lookup followed by one
// request per device, which the declarative routing cannot express.

const show = (resource: string, operation: string, extra: IDataObject = {}) => ({
	show: { resource: [resource], operation: [operation], ...extra },
});

export class Pushee implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Pushee',
		name: 'pushee',
		icon: { light: 'file:../../icons/pushee.svg', dark: 'file:../../icons/pushee.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send push notifications, SMS and emails, track events and manage subscribers with Pushee',
		defaults: {
			name: 'Pushee',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'pusheeApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Email', value: 'email' },
					{ name: 'Event', value: 'event' },
					{ name: 'Notification', value: 'notification' },
					{ name: 'Segment', value: 'segment' },
					{ name: 'SMS', value: 'sms' },
					{ name: 'Subscriber', value: 'subscriber' },
					{ name: 'User', value: 'user' },
				],
				default: 'notification',
			},

			// ------------------------------------------------------------------
			// Operations
			// ------------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['notification'] } },
				options: [
					{
						name: 'Send',
						value: 'send',
						description: 'Send a push notification. Needs the notifications:write scope.',
						action: 'Send a notification',
					},
				],
				default: 'send',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['subscriber'] } },
				options: [
					{
						name: 'Update Tags',
						value: 'updateTags',
						description:
							'Set, change or remove tags of a device or of every device of a user. Needs the subscribers:write scope.',
						action: 'Update tags of a subscriber',
					},
				],
				default: 'updateTags',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['event'] } },
				options: [
					{
						name: 'Track',
						value: 'track',
						description: 'Report a custom event from your server. Needs the events:write scope.',
						action: 'Track an event',
					},
				],
				default: 'track',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['segment'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description:
							'List the saved segments of the project, one item per segment. Needs the segments:read scope.',
						action: 'Get many segments',
					},
				],
				default: 'getAll',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['user'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description:
							'Get a user (every device and alias of one external ID). Needs the users:read scope.',
						action: 'Get a user',
					},
				],
				default: 'get',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['sms'] } },
				options: [
					{
						name: 'Send',
						value: 'send',
						description:
							'Send an SMS through your Pushee gateway phones. Needs the sms:write scope.',
						action: 'Send an SMS',
					},
				],
				default: 'send',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['email'] } },
				options: [
					{
						name: 'Send',
						value: 'send',
						description:
							'Send an email through your connected provider. Needs the emails:write scope.',
						action: 'Send an email',
					},
				],
				default: 'send',
			},

			// ------------------------------------------------------------------
			// Notification > Send
			// ------------------------------------------------------------------
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('notification', 'send'),
				description: '1 to 200 characters. May contain merge tags.',
			},
			{
				displayName: 'Body',
				name: 'body',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				displayOptions: show('notification', 'send'),
				description: 'At most 1000 characters. May contain merge tags.',
			},
			{
				displayName: 'Send To',
				name: 'target',
				type: 'options',
				default: 'externalIds',
				displayOptions: show('notification', 'send'),
				options: [
					{ name: 'All Subscribers', value: 'all' },
					{ name: 'External IDs', value: 'externalIds' },
					{ name: 'Segment', value: 'segmentId' },
					{ name: 'Subscriber IDs', value: 'subscriberIds' },
				],
				description: 'Who receives the notification. Pushee accepts exactly one target.',
			},
			{
				displayName: 'External IDs',
				name: 'externalIds',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'user-42, user-43',
				displayOptions: show('notification', 'send', { target: ['externalIds'] }),
				description:
					'Your user IDs, separated by commas (1 to 1000). Each matches every device of that user.',
			},
			{
				displayName: 'Subscriber IDs',
				name: 'subscriberIds',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('notification', 'send', { target: ['subscriberIds'] }),
				description: 'Pushee subscriber (device) IDs, separated by commas (1 to 1000)',
			},
			{
				displayName: 'Segment ID',
				name: 'segmentId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('notification', 'send', { target: ['segmentId'] }),
				description: 'The ID of a saved segment (see Segment > Get Many)',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: show('notification', 'send'),
				options: [
					{
						displayName: 'Collapse ID',
						name: 'collapseId',
						type: 'string',
						default: '',
						description: 'A newer push with the same ID replaces an older one on the device',
					},
					{
						displayName: 'Data',
						name: 'data',
						type: 'json',
						default: '{}',
						description:
							'Flat key/value data delivered with the push (at most 20 keys). Put deep links here.',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						description:
							'Makes retries safe: the same key with the same request returns the original notification instead of sending again',
					},
					{
						displayName: 'Ignore Frequency Cap',
						name: 'ignoreFrequencyCap',
						type: 'boolean',
						default: false,
						description: 'Whether the project frequency cap is skipped (for transactional pushes)',
					},
					{
						displayName: 'Image URL',
						name: 'imageUrl',
						type: 'string',
						default: '',
						placeholder: 'https://cdn.example.com/image.jpg',
						description: 'An https URL of an image the device shows with the push',
					},
				],
			},

			// ------------------------------------------------------------------
			// Subscriber > Update Tags
			// ------------------------------------------------------------------
			{
				displayName: 'Identify By',
				name: 'identifyBy',
				type: 'options',
				default: 'subscriberId',
				displayOptions: show('subscriber', 'updateTags'),
				options: [
					{
						name: 'Subscriber ID',
						value: 'subscriberId',
						description: 'Update one device',
					},
					{
						name: 'External ID',
						value: 'externalId',
						description: 'Look up every device of the user and update each of them',
					},
				],
			},
			{
				displayName: 'Subscriber ID',
				name: 'subscriberId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('subscriber', 'updateTags', { identifyBy: ['subscriberId'] }),
			},
			{
				displayName: 'External ID',
				name: 'externalId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('subscriber', 'updateTags', { identifyBy: ['externalId'] }),
				description: 'Your user ID as set with the SDK identity call',
			},
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'json',
				required: true,
				default: '{\n  "plan": "pro"\n}',
				displayOptions: show('subscriber', 'updateTags'),
				description:
					'A JSON object of tags. A value sets the tag, null removes it. Other tags stay as they are.',
			},
			{
				displayName: 'Verified Devices Only',
				name: 'verifiedOnly',
				type: 'boolean',
				default: false,
				displayOptions: show('subscriber', 'updateTags', { identifyBy: ['externalId'] }),
				description:
					'Whether to update only devices whose external ID is verified with an identity hash',
			},

			// ------------------------------------------------------------------
			// Event > Track
			// ------------------------------------------------------------------
			{
				displayName: 'Event Name',
				name: 'eventName',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'purchase',
				displayOptions: show('event', 'track'),
				description: 'Event name: 1 to 64 characters of letters, digits and _ . : - (no spaces).',
			},
			{
				displayName: 'Identify By',
				name: 'eventIdentifyBy',
				type: 'options',
				default: 'externalId',
				displayOptions: show('event', 'track'),
				options: [
					{ name: 'External ID', value: 'externalId' },
					{ name: 'Subscriber ID', value: 'subscriberId' },
				],
			},
			{
				displayName: 'External ID',
				name: 'eventExternalId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('event', 'track', { eventIdentifyBy: ['externalId'] }),
				description: 'The event counts for each active device of this user',
			},
			{
				displayName: 'Subscriber ID',
				name: 'eventSubscriberId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('event', 'track', { eventIdentifyBy: ['subscriberId'] }),
			},
			{
				displayName: 'Options',
				name: 'eventOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: show('event', 'track'),
				options: [
					{
						displayName: 'Notification ID',
						name: 'notificationId',
						type: 'string',
						default: '',
						description:
							'The notification the user opened the app from, to count the event as its outcome',
					},
					{
						displayName: 'Properties',
						name: 'properties',
						type: 'json',
						default: '{}',
						description:
							'Flat JSON object, at most 20 keys; values are strings, numbers, booleans or null',
					},
					{
						displayName: 'Value',
						name: 'value',
						type: 'number',
						default: 0,
						typeOptions: { numberPrecision: 2 },
						description: 'A number such as the amount of a purchase, summed on the Events page',
					},
				],
			},

			// ------------------------------------------------------------------
			// User > Get
			// ------------------------------------------------------------------
			{
				displayName: 'External ID',
				name: 'userExternalId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('user', 'get'),
				description: 'The user to get. It is percent-encoded for the request.',
			},

			// ------------------------------------------------------------------
			// SMS > Send
			// ------------------------------------------------------------------
			{
				displayName: 'Message',
				name: 'smsBody',
				type: 'string',
				typeOptions: { rows: 3 },
				required: true,
				default: '',
				displayOptions: show('sms', 'send'),
				description:
					'At most 1600 characters and 10 SMS parts. The same text goes to every recipient.',
			},
			{
				displayName: 'Send To',
				name: 'smsTarget',
				type: 'options',
				default: 'phoneNumbers',
				displayOptions: show('sms', 'send'),
				options: [
					{ name: 'All SMS Subscribers', value: 'all' },
					{ name: 'External IDs', value: 'externalIds' },
					{ name: 'Phone Numbers', value: 'phoneNumbers' },
					{ name: 'Segment', value: 'segmentId' },
					{ name: 'SMS Subscriber IDs', value: 'subscriberIds' },
				],
			},
			{
				displayName: 'Phone Numbers',
				name: 'smsPhoneNumbers',
				type: 'string',
				required: true,
				default: '',
				placeholder: '+4915112345678',
				displayOptions: show('sms', 'send', { smsTarget: ['phoneNumbers'] }),
				description: 'E.164 numbers separated by commas (at most 1000)',
			},
			{
				displayName: 'External IDs',
				name: 'smsExternalIds',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('sms', 'send', { smsTarget: ['externalIds'] }),
				description: 'External IDs of SMS subscribers, separated by commas',
			},
			{
				displayName: 'SMS Subscriber IDs',
				name: 'smsSubscriberIds',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('sms', 'send', { smsTarget: ['subscriberIds'] }),
				description: 'SMS subscriber IDs, separated by commas',
			},
			{
				displayName: 'Segment ID',
				name: 'smsSegmentId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('sms', 'send', { smsTarget: ['segmentId'] }),
			},
			{
				displayName: 'Options',
				name: 'smsOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: show('sms', 'send'),
				options: [
					{
						displayName: 'Respect Quiet Hours',
						name: 'respectQuietHours',
						type: 'options',
						default: 'default',
						options: [
							{
								name: 'Project Default',
								value: 'default',
								description: 'Campaigns wait for quiet hours to end, transactional sends do not',
							},
							{ name: 'Yes', value: 'true' },
							{ name: 'No', value: 'false' },
						],
					},
					{
						displayName: 'Send At',
						name: 'sendAt',
						type: 'dateTime',
						default: '',
						description: 'Schedule the send (in the future, at most 30 days ahead)',
					},
				],
			},

			// ------------------------------------------------------------------
			// Email > Send
			// ------------------------------------------------------------------
			{
				displayName: 'Subject',
				name: 'emailSubject',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('email', 'send'),
				description: 'Merge tags such as {{ name | "there" }} are allowed',
			},
			{
				displayName: 'Send To',
				name: 'emailAudience',
				type: 'options',
				default: 'to',
				displayOptions: show('email', 'send'),
				options: [
					{ name: 'All Contacts', value: 'allContacts' },
					{ name: 'Contact IDs', value: 'contactIds' },
					{ name: 'Email Addresses', value: 'to', description: 'Transactional emails only' },
					{ name: 'External IDs', value: 'externalIds' },
					{ name: 'Segment', value: 'segmentId' },
				],
			},
			{
				displayName: 'Email Addresses',
				name: 'emailTo',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'ada@example.com',
				displayOptions: show('email', 'send', { emailAudience: ['to'] }),
				description: 'Up to 50 addresses, separated by commas',
			},
			{
				displayName: 'Contact IDs',
				name: 'emailContactIds',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('email', 'send', { emailAudience: ['contactIds'] }),
				description: 'Email contact IDs, separated by commas',
			},
			{
				displayName: 'External IDs',
				name: 'emailExternalIds',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('email', 'send', { emailAudience: ['externalIds'] }),
				description: 'Contacts by external ID, separated by commas',
			},
			{
				displayName: 'Segment ID',
				name: 'emailSegmentId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('email', 'send', { emailAudience: ['segmentId'] }),
				description: 'Contacts whose external ID belongs to a device in the segment',
			},
			{
				displayName: 'Content',
				name: 'emailContent',
				type: 'options',
				default: 'html',
				displayOptions: show('email', 'send'),
				options: [
					{ name: 'HTML', value: 'html' },
					{ name: 'Template', value: 'templateId' },
				],
			},
			{
				displayName: 'HTML',
				name: 'emailHtml',
				type: 'string',
				typeOptions: { rows: 6 },
				required: true,
				default: '',
				displayOptions: show('email', 'send', { emailContent: ['html'] }),
				description: 'The HTML body; the plain-text part is derived from it',
			},
			{
				displayName: 'Template ID',
				name: 'emailTemplateId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('email', 'send', { emailContent: ['templateId'] }),
			},
			{
				displayName: 'Options',
				name: 'emailOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: show('email', 'send'),
				options: [
					{
						displayName: 'From Email',
						name: 'fromEmail',
						type: 'string',
						placeholder: 'name@email.com',
						default: '',
					},
					{
						displayName: 'From Name',
						name: 'fromName',
						type: 'string',
						default: '',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						description: 'Makes retries safe: the same key with the same body does not send again',
					},
					{
						displayName: 'Internal Name',
						name: 'name',
						type: 'string',
						default: '',
						description: 'Name shown in the Pushee dashboard',
					},
					{
						displayName: 'Kind',
						name: 'kind',
						type: 'options',
						default: 'transactional',
						options: [
							{ name: 'Transactional', value: 'transactional' },
							{ name: 'Campaign', value: 'campaign' },
						],
					},
					{
						displayName: 'Merge Data',
						name: 'data',
						type: 'json',
						default: '{}',
						description: 'Merge values for {{ key }} tags, on top of the contact fields',
					},
					{
						displayName: 'Plain Text',
						name: 'text',
						type: 'string',
						typeOptions: { rows: 4 },
						default: '',
						description: 'Your own plain-text part instead of the derived one',
					},
					{
						displayName: 'Preheader',
						name: 'preheader',
						type: 'string',
						default: '',
						description: 'Preview text shown next to the subject',
					},
					{
						displayName: 'Provider ID',
						name: 'providerId',
						type: 'string',
						default: '',
						description: 'Send through this provider instead of the default one',
					},
					{
						displayName: 'Reply To',
						name: 'replyTo',
						type: 'string',
						placeholder: 'name@email.com',
						default: '',
					},
					{
						displayName: 'Send At',
						name: 'sendAt',
						type: 'dateTime',
						default: '',
						description: 'Schedule the email (within 90 days)',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const results = await runOperation.call(this, resource, operation, i);

				for (const json of results) {
					returnData.push({ json, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}

				// API errors arrive as NodeApiError already; input errors become NodeOperationError.
				throw error instanceof NodeApiError || error instanceof NodeOperationError
					? error
					: new NodeOperationError(this.getNode(), (error as Error).message, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

/** Unwraps `{ "data": { ... } }` answers (SMS, email) to the object itself. */
function unwrapData(response: unknown): IDataObject {
	if (response && typeof response === 'object' && 'data' in response) {
		const data = (response as { data: unknown }).data;
		if (data && typeof data === 'object' && !Array.isArray(data)) return data as IDataObject;
	}
	return (response ?? {}) as IDataObject;
}

async function runOperation(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<IDataObject[]> {
	const param = <T = unknown>(name: string, fallback?: T) =>
		this.getNodeParameter(name, i, fallback as never) as T;

	if (resource === 'notification' && operation === 'send') {
		const options = param<IDataObject>('options', {});
		const target = param<PushTarget>('target');
		const request = buildSendNotification({
			title: param<string>('title'),
			body: param<string>('body', ''),
			target,
			externalIds: target === 'externalIds' ? param('externalIds') : undefined,
			subscriberIds: target === 'subscriberIds' ? param('subscriberIds') : undefined,
			segmentId: target === 'segmentId' ? param<string>('segmentId') : undefined,
			imageUrl: options.imageUrl as string | undefined,
			data: options.data,
			collapseId: options.collapseId as string | undefined,
			ignoreFrequencyCap: options.ignoreFrequencyCap as boolean | undefined,
			idempotencyKey: options.idempotencyKey as string | undefined,
		});
		return [await pusheeApiRequest<IDataObject>(this, request)];
	}

	if (resource === 'subscriber' && operation === 'updateTags') {
		const tags = param('tags');
		const identifyBy = param<string>('identifyBy');

		if (identifyBy === 'subscriberId') {
			const request = buildUpdateTags(param<string>('subscriberId'), tags);
			return [await pusheeApiRequest<IDataObject>(this, request)];
		}

		const externalId = param<string>('externalId');
		const lookup = await pusheeApiRequest<LookupResponse>(
			this,
			buildLookup([externalId], param<boolean>('verifiedOnly', false)),
		);
		const ids = subscriberIdsFromLookup(lookup, externalId.trim());
		const subscribers: IDataObject[] = [];
		for (const id of ids) {
			subscribers.push(await pusheeApiRequest<IDataObject>(this, buildUpdateTags(id, tags)));
		}
		return [{ external_id: externalId.trim(), updated_count: subscribers.length, subscribers }];
	}

	if (resource === 'event' && operation === 'track') {
		const identifyBy = param<'externalId' | 'subscriberId'>('eventIdentifyBy');
		const options = param<IDataObject>('eventOptions', {});
		const request = buildTrackEvent({
			name: param<string>('eventName'),
			identifyBy,
			id:
				identifyBy === 'externalId'
					? param<string>('eventExternalId')
					: param<string>('eventSubscriberId'),
			properties: options.properties,
			value: options.value as number | undefined,
			notificationId: options.notificationId as string | undefined,
		});
		return [await pusheeApiRequest<IDataObject>(this, request)];
	}

	if (resource === 'segment' && operation === 'getAll') {
		const response = await pusheeApiRequest<{ data?: IDataObject[] }>(this, buildListSegments());
		return response.data ?? [];
	}

	if (resource === 'user' && operation === 'get') {
		const request = buildGetUser(param<string>('userExternalId'));
		return [await pusheeApiRequest<IDataObject>(this, request)];
	}

	if (resource === 'sms' && operation === 'send') {
		const target = param<SmsTarget>('smsTarget');
		const options = param<IDataObject>('smsOptions', {});
		const request = buildSendSms({
			body: param<string>('smsBody'),
			target,
			phoneNumbers: target === 'phoneNumbers' ? param('smsPhoneNumbers') : undefined,
			externalIds: target === 'externalIds' ? param('smsExternalIds') : undefined,
			subscriberIds: target === 'subscriberIds' ? param('smsSubscriberIds') : undefined,
			segmentId: target === 'segmentId' ? param<string>('smsSegmentId') : undefined,
			sendAt: options.sendAt as string | undefined,
			respectQuietHours: options.respectQuietHours as 'default' | 'true' | 'false' | undefined,
		});
		return [unwrapData(await pusheeApiRequest(this, request))];
	}

	if (resource === 'email' && operation === 'send') {
		const audience = param<EmailAudience>('emailAudience');
		const content = param<EmailContent>('emailContent');
		const options = param<IDataObject>('emailOptions', {});
		const request = buildSendEmail({
			subject: param<string>('emailSubject'),
			audience,
			to: audience === 'to' ? param('emailTo') : undefined,
			contactIds: audience === 'contactIds' ? param('emailContactIds') : undefined,
			externalIds: audience === 'externalIds' ? param('emailExternalIds') : undefined,
			segmentId: audience === 'segmentId' ? param<string>('emailSegmentId') : undefined,
			content,
			html: content === 'html' ? param<string>('emailHtml') : undefined,
			templateId: content === 'templateId' ? param<string>('emailTemplateId') : undefined,
			kind: options.kind as 'transactional' | 'campaign' | undefined,
			preheader: options.preheader as string | undefined,
			text: options.text as string | undefined,
			data: options.data,
			fromEmail: options.fromEmail as string | undefined,
			fromName: options.fromName as string | undefined,
			replyTo: options.replyTo as string | undefined,
			providerId: options.providerId as string | undefined,
			name: options.name as string | undefined,
			sendAt: options.sendAt as string | undefined,
			idempotencyKey: options.idempotencyKey as string | undefined,
		});
		return [unwrapData(await pusheeApiRequest(this, request))];
	}

	throw new NodeOperationError(
		this.getNode(),
		`Unsupported operation "${operation}" for resource "${resource}".`,
		{
			itemIndex: i,
		},
	);
}
