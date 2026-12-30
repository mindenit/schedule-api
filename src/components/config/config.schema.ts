import z from 'zod'

const PortSchema = z.coerce.number().int().min(1000).max(9999)

const CommaListSchema = z
	.string()
	.transform((s) => [
		...new Set(
			s
				.split(',')
				.map((k) => k.trim())
				.filter(Boolean),
		),
	])
	.pipe(z.array(z.string()).min(1))

// Compose passes unset variables as empty strings.
const optionalEnv = <T extends z.ZodType>(schema: T) =>
	z.preprocess((v) => (v === '' ? undefined : v), schema.optional())

const EnvSchema = z
	.object({
		PORT: PortSchema,

		POSTGRES_USER: z.string().nonempty(),
		POSTGRES_PASSWORD: z.string().nonempty(),
		POSTGRES_HOST: z.string().nonempty(),
		POSTGRES_PORT: PortSchema,
		POSTGRES_DB: z.string().nonempty(),

		CACHE_USER: z.string().nonempty(),
		CACHE_PASSWORD: z.string().nonempty(),
		CACHE_HOST: z.string().nonempty(),
		CACHE_PORT: PortSchema,

		// Comma-separated CIST API keys; tried in order on ORA-20001 (key rejected).
		CIST_CLIENT_ID: CommaListSchema,
		MOODLE_BASE_URL: z.url().optional(),
		PROXY_BASE_URL: z.url().optional(),

		WEBHOOKS_ENABLED: z.stringbool().default(false),
		DISCORD_WEBHOOK_URL: z.url(),

		PHANTOM_SKIP_ENABLED: z.stringbool().default(false),

		DASH_API_KEY: z.string().min(32),

		// Optional as a group: without them /api/me answers 503.
		// Compared to the token's `iss` as is, so no trailing slash.
		AUTH_ISSUER: optionalEnv(
			z
				.url({ protocol: /^https?$/ })
				.regex(/[^/]$/, 'must not end with a slash'),
		),
		AUTH_AUDIENCE: optionalEnv(z.string()),
		// Comma-separated OAuth client ids whose tokens are accepted.
		AUTH_CLIENT_IDS: optionalEnv(CommaListSchema),
	})
	.refine(
		(env) =>
			new Set(
				[env.AUTH_ISSUER, env.AUTH_AUDIENCE, env.AUTH_CLIENT_IDS].map(
					(v) => v === undefined,
				),
			).size === 1,
		'set all of AUTH_ISSUER, AUTH_AUDIENCE and AUTH_CLIENT_IDS, or none',
	)

type Env = z.infer<typeof EnvSchema>

/*
 * Maps validated environment variables to the grouped application config.
 * @param {Env} env - Validated environment variables
 * @returns {Config} Grouped config consumed across the app
 */
const toConfig = (env: Env) => ({
	server: {
		port: env.PORT,
	},
	db: {
		user: env.POSTGRES_USER,
		password: env.POSTGRES_PASSWORD,
		host: env.POSTGRES_HOST,
		port: env.POSTGRES_PORT,
		database: env.POSTGRES_DB,
	},
	cache: {
		user: env.CACHE_USER,
		password: env.CACHE_PASSWORD,
		host: env.CACHE_HOST,
		port: env.CACHE_PORT,
	},
	integrations: {
		cist: { clientIds: env.CIST_CLIENT_ID },
		moodle: { baseUrl: env.MOODLE_BASE_URL },
		proxy: { baseUrl: env.PROXY_BASE_URL },
	},
	webhooks: {
		enabled: env.WEBHOOKS_ENABLED,
		webhookUrl: env.DISCORD_WEBHOOK_URL,
	},
	phantomSkip: {
		enabled: env.PHANTOM_SKIP_ENABLED,
	},
	dash: {
		apiKey: env.DASH_API_KEY,
	},
	auth:
		env.AUTH_ISSUER && env.AUTH_AUDIENCE && env.AUTH_CLIENT_IDS
			? {
					issuer: env.AUTH_ISSUER,
					audience: env.AUTH_AUDIENCE,
					clientIds: env.AUTH_CLIENT_IDS,
				}
			: null,
})

type Config = ReturnType<typeof toConfig>

export { EnvSchema, toConfig }
export type { Config, Env }
