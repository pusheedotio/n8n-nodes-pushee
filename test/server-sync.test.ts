/* eslint-disable @n8n/community-nodes/no-restricted-imports, @n8n/community-nodes/no-restricted-globals -- a test, not node code: it reads the server source next to it in the monorepo */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { assert, describe, it } from 'vitest';

import { WEBHOOK_EVENT_TYPES } from '../nodes/shared/events';

const SERVER_EVENT_TYPES = join(
	__dirname,
	'..',
	'..',
	'..',
	'app',
	'Webhooks',
	'WebhookEventType.php',
);

describe('webhook event types and the server', () => {
	// Inside the monorepo only: the published package has no server source next to it.
	it.skipIf(!existsSync(SERVER_EVENT_TYPES))(
		'lists every event type the server sends, opt-in as on the server',
		() => {
			const source = readFileSync(SERVER_EVENT_TYPES, 'utf8');
			const types = [...source.matchAll(/case \w+ = '([^']+)';/g)].map((m) => m[1]);
			const optInBlock = source.slice(
				source.indexOf('function optIn'),
				source.indexOf('function subscribedBy'),
			);
			const optIn = [...optInBlock.matchAll(/self::(\w+)/g)].map((m) => {
				const found = source.match(new RegExp(`case ${m[1]} = '([^']+)';`));
				return found ? found[1] : m[1];
			});
			const ours = WEBHOOK_EVENT_TYPES.filter((event) => event.value !== '*');
			assert.deepEqual(ours.map((event) => event.value).sort(), [...types].sort());
			assert.deepEqual(
				ours
					.filter((event) => event.optIn)
					.map((event) => event.value)
					.sort(),
				[...optIn].sort(),
			);
		},
	);
});
