/**
 * Verifies the Pushee-Signature header of a webhook request (docs/webhooks.md).
 *
 * Header: `t=<unix seconds>,v1=<hex>[,v1=<hex>]`. Each v1 is the lowercase hex
 * HMAC-SHA256 of `<t>.<raw body>` keyed with the endpoint secret exactly as shown
 * (`whsec_...`, not decoded). During a secret rotation there are two v1 values:
 * the request is valid when any of them matches. Timestamps further than the
 * tolerance (300 s) from the local clock are refused.
 */

import { createHmac, timingSafeEqual } from 'crypto';

export const SIGNATURE_TOLERANCE_SECONDS = 300;

export interface ParsedSignature {
	timestamp: number | null;
	signatures: string[];
}

export function parseSignatureHeader(header: string | undefined | null): ParsedSignature {
	let timestamp: number | null = null;
	const signatures: string[] = [];

	for (const part of (header ?? '').split(',')) {
		const trimmed = part.trim();
		const separator = trimmed.indexOf('=');
		if (separator <= 0) continue;
		const key = trimmed.slice(0, separator);
		const value = trimmed.slice(separator + 1);

		if (key === 't' && /^\d+$/.test(value)) {
			timestamp = Number(value);
		} else if (key === 'v1' && value !== '') {
			signatures.push(value);
		}
	}

	return { timestamp, signatures };
}

export function computeSignature(
	timestamp: number | string,
	rawBody: Buffer | string,
	secret: string,
): string {
	return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

export interface VerifyOptions {
	header: string | undefined | null;
	rawBody: Buffer | string | undefined | null;
	secret: string | undefined | null;
	toleranceSeconds?: number;
	/** Current time in unix seconds; defaults to the local clock. */
	now?: number;
}

export function verifyPusheeSignature(options: VerifyOptions): boolean {
	const { header, rawBody, secret } = options;
	const tolerance = options.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
	const now = options.now ?? Date.now() / 1000;

	if (!secret || rawBody === undefined || rawBody === null) return false;

	const { timestamp, signatures } = parseSignatureHeader(header);
	if (timestamp === null || signatures.length === 0) return false;
	if (Math.abs(now - timestamp) > tolerance) return false;

	const expected = Buffer.from(computeSignature(timestamp, rawBody, secret), 'utf8');

	let valid = false;
	for (const signature of signatures) {
		const given = Buffer.from(signature, 'utf8');
		// Check every value (no early exit) so the time taken does not depend on which one matched.
		if (given.length === expected.length && timingSafeEqual(given, expected)) valid = true;
	}

	return valid;
}
