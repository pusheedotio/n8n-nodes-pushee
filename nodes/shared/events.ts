/**
 * Webhook event types from docs/api.md (section "Webhook events").
 * `*` is every type, also types added later, except the opt-in types,
 * which must be listed by name.
 */

export interface WebhookEventType {
	value: string;
	name: string;
	description: string;
	optIn?: boolean;
}

export const WEBHOOK_EVENT_TYPES: WebhookEventType[] = [
	{
		value: '*',
		name: 'All Events (Except Opt-In)',
		description:
			'Every event type, also types added later, except the opt-in types (delivery.failed, email.*, sms.*, journey.*, export.*, in_app_message.clicked)',
	},
	{
		value: 'notification.created',
		name: 'Notification Created',
		description: 'A notification was created (sent now or scheduled)',
	},
	{
		value: 'notification.sent',
		name: 'Notification Sent',
		description: 'A send finished with at least one push accepted by APNs / FCM',
	},
	{
		value: 'notification.failed',
		name: 'Notification Failed',
		description: 'A send finished with no push accepted, or could not start',
	},
	{
		value: 'notification.cancelled',
		name: 'Notification Cancelled',
		description: 'A scheduled or queued notification was cancelled',
	},
	{
		value: 'notification.opened',
		name: 'Notification Opened',
		description: 'A device opened a notification (its first open)',
	},
	{
		value: 'notification.clicked',
		name: 'Notification Clicked',
		description: 'A device tapped a notification action (its first click)',
	},
	{
		value: 'delivery.failed',
		name: 'Delivery Failed (Opt-In)',
		description: 'APNs or FCM refused one push to one device. Noisy on large sends.',
		optIn: true,
	},
	{
		value: 'subscriber.created',
		name: 'Subscriber Created',
		description: 'A new device registered through the SDK',
	},
	{
		value: 'subscriber.updated',
		name: 'Subscriber Updated',
		description: "A device's tags or external ID changed",
	},
	{
		value: 'subscriber.deleted',
		name: 'Subscriber Deleted',
		description: 'A device was deleted (API or dashboard)',
	},
	{
		value: 'subscriber.unsubscribed',
		name: 'Subscriber Unsubscribed',
		description: "APNs or FCM reported the device's token as gone",
	},
	{
		value: 'import.completed',
		name: 'Import Completed',
		description: 'A OneSignal import finished',
	},
	{
		value: 'email.sent',
		name: 'Email Sent (Opt-In)',
		description: 'Your email provider accepted an email for one recipient',
		optIn: true,
	},
	{
		value: 'email.delivered',
		name: 'Email Delivered (Opt-In)',
		description: 'Your email provider reported the email delivered to one recipient',
		optIn: true,
	},
	{
		value: 'email.bounced',
		name: 'Email Bounced (Opt-In)',
		description: 'An address hard-bounced or complained and is suppressed now',
		optIn: true,
	},
	{
		value: 'email.unsubscribed',
		name: 'Email Unsubscribed (Opt-In)',
		description: 'An email contact unsubscribed',
		optIn: true,
	},
	{
		value: 'sms.sent',
		name: 'SMS Sent (Opt-In)',
		description: 'A gateway sent one SMS to one number. Noisy for large sends.',
		optIn: true,
	},
	{
		value: 'sms.delivered',
		name: 'SMS Delivered (Opt-In)',
		description: 'The carrier reported one SMS delivered. Noisy for large sends.',
		optIn: true,
	},
	{
		value: 'sms.failed',
		name: 'SMS Failed (Opt-In)',
		description: 'One SMS failed for good (gateway error, expired or out of attempts)',
		optIn: true,
	},
	{
		value: 'sms.received',
		name: 'SMS Received (Opt-In)',
		description: 'A gateway forwarded an inbound SMS (replies and STOP / START keywords)',
		optIn: true,
	},
	{
		value: 'journey.enrolled',
		name: 'Journey Enrolled (Opt-In)',
		description: 'A device entered a journey',
		optIn: true,
	},
	{
		value: 'journey.completed',
		name: 'Journey Completed (Opt-In)',
		description: 'A device reached the end of a journey (not an exit)',
		optIn: true,
	},
	{
		value: 'journey.message_sent',
		name: 'Journey Message Sent (Opt-In)',
		description: 'A journey step sent its push, SMS or email to one device',
		optIn: true,
	},
	{
		value: 'export.completed',
		name: 'Export Completed (Opt-In)',
		description: 'A data export run wrote its files and manifest to your storage',
		optIn: true,
	},
	{
		value: 'export.failed',
		name: 'Export Failed (Opt-In)',
		description: 'A data export run failed after its retries',
		optIn: true,
	},
	{
		value: 'in_app_message.clicked',
		name: 'In-App Message Clicked (Opt-In)',
		description: 'A device tapped a button of an in-app message. Noisy for busy apps.',
		optIn: true,
	},
];

/** The event list sent to Pushee: de-duplicated, `*` first, nothing empty. */
export function normalizeEventSelection(selection: unknown): string[] {
	const list = Array.isArray(selection) ? selection.map(String) : [];
	const unique = Array.from(
		new Set(list.map((event) => event.trim()).filter((event) => event !== '')),
	);
	return unique.sort((a, b) => (a === '*' ? -1 : b === '*' ? 1 : 0));
}
