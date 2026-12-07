import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class PusheeApi implements ICredentialType {
	name = 'pusheeApi';

	displayName = 'Pushee API';

	icon = { light: 'file:../icons/pushee.svg', dark: 'file:../icons/pushee.dark.svg' } as const;

	documentationUrl = 'https://github.com/pusheedotio/n8n-nodes-pushee#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'REST API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'sk_...',
			description:
				'A REST key (sk_...) of your project, created in the Pushee dashboard. Not the public app key.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://pushee.io',
			url: '/api/v1/ping',
			method: 'GET',
			headers: {
				Accept: 'application/json',
			},
		},
	};
}
