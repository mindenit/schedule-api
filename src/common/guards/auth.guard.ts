import {
	CanActivate,
	ExecutionContext,
	HttpStatus,
	Injectable,
	Logger,
} from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import {
	createRemoteJWKSet,
	errors,
	type JWTPayload,
	jwtVerify,
	type JWTVerifyGetKey,
} from 'jose'
import type { Config } from 'src/components/config/config.schema'
import { ConfigService } from 'src/components/config/config.service'

import { AppException } from '../exceptions/app.exception'
import { AuthErrorCodes } from '../exceptions/error-codes'

// Constants
const ALGORITHMS = [
	'RS256',
	'RS384',
	'RS512',
	'ES256',
	'ES384',
	'ES512',
	'EdDSA',
]
const CLOCK_TOLERANCE_SECONDS = 5
// jose errors about loading the key set, not about the token itself.
const JWKS_FAILURE_CODES = new Set([
	errors.JOSEError.code,
	errors.JWKSTimeout.code,
	errors.JWKSInvalid.code,
])

type AuthConfig = NonNullable<Config['auth']>

export type AuthenticatedRequest = FastifyRequest & { userId: string }

@Injectable()
export class AuthGuard implements CanActivate {
	private readonly logger = new Logger(AuthGuard.name)
	private readonly auth: Config['auth']
	private readonly jwks: ReturnType<typeof createRemoteJWKSet> | null

	constructor(configService: ConfigService) {
		this.auth = configService.get('auth')
		this.jwks =
			this.auth &&
			createRemoteJWKSet(new URL(`${this.auth.issuer}/oauth/v2/keys`))
	}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const http = context.switchToHttp()
		const request = http.getRequest<AuthenticatedRequest>()

		// Set here rather than with @Header so that 401 and 503 carry it too.
		http.getResponse<FastifyReply>().header('Cache-Control', 'no-store')

		if (!this.auth || !this.jwks) {
			throw this.unavailable()
		}

		const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')

		if (!token) {
			throw this.invalidToken('missing_token')
		}

		const payload = await this.verify(token[1], this.auth, this.jwks)

		const failedClaim = this.findFailedClaim(payload, this.auth.clientIds)

		if (!payload.sub || failedClaim) {
			throw this.invalidToken(
				errors.JWTClaimValidationFailed.code,
				failedClaim ?? 'sub',
			)
		}

		request.userId = payload.sub

		return true
	}

	private async verify(
		token: string,
		{ issuer, audience }: AuthConfig,
		jwks: JWTVerifyGetKey,
	): Promise<JWTPayload> {
		try {
			const { payload } = await jwtVerify(token, jwks, {
				algorithms: ALGORITHMS,
				issuer,
				audience,
				requiredClaims: ['exp'],
				clockTolerance: CLOCK_TOLERANCE_SECONDS,
			})

			return payload
		} catch (error: unknown) {
			if (
				error instanceof errors.JOSEError &&
				!JWKS_FAILURE_CODES.has(error.code)
			) {
				throw this.invalidToken(
					error.code,
					error instanceof errors.JWTClaimValidationFailed ||
						error instanceof errors.JWTExpired
						? error.claim
						: undefined,
				)
			}

			this.logger.error('auth-jwks-unavailable', { error })
			throw this.unavailable()
		}
	}

	// Mindenit ID signs ID tokens with the same keys, aud and client_id. Only access
	// tokens have a jti; only ID tokens have a nonce or at_hash.
	private findFailedClaim(
		payload: JWTPayload,
		clientIds: string[],
	): string | undefined {
		if (!clientIds.some((id) => id === payload.client_id)) return 'client_id'
		if (!payload.jti) return 'jti'
		if (payload.nonce !== undefined) return 'nonce'
		if (payload.at_hash !== undefined) return 'at_hash'
	}

	private unavailable() {
		return new AppException(
			AuthErrorCodes.UNAVAILABLE,
			'Cannot verify the token right now',
			HttpStatus.SERVICE_UNAVAILABLE,
		)
	}

	// jose errors carry the payload, so only the code and claim name are logged.
	private invalidToken(reason: string, claim?: string) {
		this.logger.warn('auth-token-rejected', { reason, claim })

		return new AppException(
			AuthErrorCodes.INVALID_TOKEN,
			'Invalid or missing access token',
			HttpStatus.UNAUTHORIZED,
		)
	}
}
