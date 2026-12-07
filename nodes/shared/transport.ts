import type {
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

import { apiUrl, type PusheeRequest } from './requests';

export const CREDENTIAL_NAME = 'pusheeApi';

type PusheeContext = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions;

/** Turns a built request into n8n request options. Exported for tests. */
export function toHttpOptions(request: PusheeRequest): IHttpRequestOptions {
	const options: IHttpRequestOptions = {
		method: request.method,
		url: apiUrl(request.path),
		headers: {
			Accept: 'application/json',
			...(request.headers ?? {}),
		},
		json: true,
	};
	if (request.body !== undefined) options.body = request.body;
	return options;
}

/** Sends one request to the Pushee REST API with the node's Pushee API credentials. */
export async function pusheeApiRequest<T = unknown>(
	ctx: PusheeContext,
	request: PusheeRequest,
): Promise<T> {
	const options = toHttpOptions(request);

	try {
		return (await ctx.helpers.httpRequestWithAuthentication.call(
			ctx,
			CREDENTIAL_NAME,
			options,
		)) as T;
	} catch (error) {
		throw error instanceof NodeApiError
			? error
			: new NodeApiError(ctx.getNode(), error as JsonObject);
	}
}

/** Like pusheeApiRequest, but answers null when Pushee answers 404. */
export async function pusheeApiRequestOrNull<T = unknown>(
	ctx: PusheeContext,
	request: PusheeRequest,
): Promise<T | null> {
	let notFound = false;
	let result: T | null = null;
	try {
		result = await pusheeApiRequest<T>(ctx, request);
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error instanceof NodeApiError
				? error
				: new NodeApiError(ctx.getNode(), error as JsonObject);
		}
		notFound = true;
	}
	return notFound ? null : result;
}

/** Whether an error from pusheeApiRequest is an HTTP 404. */
export function isNotFoundError(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false;
	const candidate = error as {
		httpCode?: string | number;
		statusCode?: number;
		status?: number;
		response?: { status?: number };
		cause?: unknown;
	};
	const codes = [
		candidate.httpCode,
		candidate.statusCode,
		candidate.status,
		candidate.response?.status,
	].map((code) => (code === undefined ? undefined : String(code)));
	if (codes.includes('404')) return true;
	return candidate.cause !== undefined && candidate.cause !== error
		? isNotFoundError(candidate.cause)
		: false;
}
