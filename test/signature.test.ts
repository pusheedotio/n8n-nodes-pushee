import { assert, describe, it } from 'vitest';

import {
	computeSignature,
	parseSignatureHeader,
	verifyPusheeSignature,
} from '../nodes/shared/signature';

// Test vector from docs/webhooks.md ("Verifying the signature").
const SECRET = 'whsec_KEEP_THIS_ON_YOUR_SERVER_0123456789abcdef';
const T = 1767225600;
const BODY =
	'{"id":"01jg0000000000000000000000","type":"webhook.test","created_at":"2026-01-01T00:00:00.000Z","project_id":"01jf0000000000000000000000","data":{"webhook_id":"01jh0000000000000000000000","message":"This is a test event from Pushee."}}';
const HEADER = 't=1767225600,v1=d00ff153b34e21cbbf326fbeeced36a0c80ef97403314a7c3294daef5eebf7e1';

describe('Pushee-Signature verification', () => {
	it('matches the documented test vector', () => {
		assert.strictEqual(
			computeSignature(T, BODY, SECRET),
			'd00ff153b34e21cbbf326fbeeced36a0c80ef97403314a7c3294daef5eebf7e1',
		);
	});

	it('accepts a valid signature (string and Buffer body)', () => {
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: BODY, secret: SECRET, now: T }),
			true,
		);
		assert.strictEqual(
			verifyPusheeSignature({
				header: HEADER,
				rawBody: Buffer.from(BODY, 'utf8'),
				secret: SECRET,
				now: T + 10,
			}),
			true,
		);
	});

	it('rejects a tampered body', () => {
		const tampered = BODY.replace('webhook.test', 'webhook.tesT');
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: tampered, secret: SECRET, now: T }),
			false,
		);
	});

	it('rejects re-encoded JSON (whitespace differs from the raw body)', () => {
		const reencoded = JSON.stringify(JSON.parse(BODY), null, 1);
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: reencoded, secret: SECRET, now: T }),
			false,
		);
	});

	it('rejects a tampered timestamp', () => {
		const header = HEADER.replace('t=1767225600', 't=1767225601');
		assert.strictEqual(
			verifyPusheeSignature({ header, rawBody: BODY, secret: SECRET, now: T }),
			false,
		);
	});

	it('rejects the wrong secret', () => {
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: BODY, secret: 'whsec_other', now: T }),
			false,
		);
	});

	it('rejects a stale or future timestamp beyond 300 seconds', () => {
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: BODY, secret: SECRET, now: T + 300 }),
			true,
		);
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: BODY, secret: SECRET, now: T + 301 }),
			false,
		);
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: BODY, secret: SECRET, now: T - 301 }),
			false,
		);
	});

	it('accepts either v1 during a rotation', () => {
		const oldSecret = 'whsec_previous_secret';
		const newSecret = 'whsec_current_secret';
		const now = 1767300000;
		const header = `t=${now},v1=${computeSignature(now, BODY, newSecret)},v1=${computeSignature(now, BODY, oldSecret)}`;

		assert.strictEqual(
			verifyPusheeSignature({ header, rawBody: BODY, secret: newSecret, now }),
			true,
		);
		assert.strictEqual(
			verifyPusheeSignature({ header, rawBody: BODY, secret: oldSecret, now }),
			true,
		);
		assert.strictEqual(
			verifyPusheeSignature({ header, rawBody: BODY, secret: 'whsec_unrelated', now }),
			false,
		);
	});

	it('rejects missing or malformed headers and missing secrets', () => {
		for (const header of [
			undefined,
			'',
			'v1=abc',
			`t=${T}`,
			`t=abc,v1=${'0'.repeat(64)}`,
			'garbage',
		]) {
			assert.strictEqual(
				verifyPusheeSignature({ header, rawBody: BODY, secret: SECRET, now: T }),
				false,
				String(header),
			);
		}
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: BODY, secret: undefined, now: T }),
			false,
		);
		assert.strictEqual(
			verifyPusheeSignature({ header: HEADER, rawBody: undefined, secret: SECRET, now: T }),
			false,
		);
	});

	it('parses the header parts', () => {
		assert.deepEqual(parseSignatureHeader(' t=12 , v1=aa ,v1=bb,v0=cc'), {
			timestamp: 12,
			signatures: ['aa', 'bb'],
		});
	});
});
