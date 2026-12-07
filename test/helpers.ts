import type { IHttpRequestOptions } from 'n8n-workflow';
import { assert } from 'vitest';

export interface RecordedCall {
	credential: string;
	options: IHttpRequestOptions;
}

export type Responder = (options: IHttpRequestOptions) => unknown;

export const node = {
	id: 'node-1',
	name: 'Pushee',
	type: 'n8n-nodes-pushee.pushee',
	typeVersion: 1,
	position: [0, 0] as [number, number],
	parameters: {},
};

/** A mocked httpRequestWithAuthentication: records every call, answers from `respond`. */
export function mockHttp(respond: Responder) {
	const calls: RecordedCall[] = [];
	const httpRequestWithAuthentication = async (
		credential: string,
		options: IHttpRequestOptions,
	) => {
		calls.push({ credential, options });
		const answer = respond(options);
		if (answer instanceof Error) throw answer;
		return answer;
	};
	return { calls, httpRequestWithAuthentication };
}

export function httpError(status: number, message = 'Request failed'): Error {
	return Object.assign(new Error(message), { httpCode: String(status), response: { status } });
}

/** Mocked IExecuteFunctions for one input item. */
export function executeContext(params: Record<string, unknown>, respond: Responder) {
	const http = mockHttp(respond);
	const context = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _index: number, fallback?: unknown) => {
			if (name in params) return params[name];
			if (fallback !== undefined) return fallback;
			throw new Error(`Missing parameter ${name}`);
		},
		getCredentials: async () => ({ apiKey: 'sk_test' }),
		getNode: () => node,
		continueOnFail: () => false,
		helpers: { httpRequestWithAuthentication: http.httpRequestWithAuthentication },
	};
	return { context, calls: http.calls };
}

/** Asserts that a promise rejects and that the error matches a pattern or passes a check. */
export async function rejects(
	promise: Promise<unknown>,
	check: RegExp | ((error: Error & { httpCode?: string }) => boolean),
): Promise<void> {
	let caught: (Error & { httpCode?: string }) | undefined;
	try {
		await promise;
	} catch (error) {
		caught = error as Error & { httpCode?: string };
	}
	assert.ok(caught, 'Expected the promise to reject');
	if (check instanceof RegExp) assert.match(caught.message, check);
	else assert.ok(check(caught));
}
