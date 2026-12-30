import {
	CanActivate,
	ExecutionContext,
	HttpStatus,
	Injectable,
	Logger,
} from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { createRemoteJWKSet, errors, type JWTPayload, jwtVerify } from 'jose'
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

export type AuthenticatedRequest = FastifyRequest & { userId: string }

@Injectable()
export class AuthGuard implements CanActivate {
	private readonly logger = new Logger(AuthGuard.name)
	private readonly jwks: ReturnType<typeof createRemoteJWKSet>

	constructor(private readonly configService: ConfigService) {
		const { issuer } = this.configService.get('auth')
		this.jwks = createRemoteJWKSet(new URL(`${issuer}/oauth/v2/keys`))
	}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const http = context.switchToHttp()
		const request = http.getRequest<AuthenticatedRequest>()

		// Set here rather than with @Header so that 401 and 503 carry it too.
		http.getResponse<FastifyReply>().header('Cache-Control', 'no-store')

		const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')

		if (!token) {
			throw this.invalidToken()
		}

		const payload = await this.verify(token[1])

		if (!payload.sub || !this.isAccessToken(payload)) {
			throw this.invalidToken()
		}

		request.userId = payload.sub

		return true
	}

	private async verify(token: string): Promise<JWTPayload> {
		const { issuer, audience } = this.configService.get('auth')

		try {
			const { payload } = await jwtVerify(token, this.jwks, {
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
				throw this.invalidToken()
			}

			this.logger.error('auth-jwks-unavailable', { error })
			throw new AppException(
				AuthErrorCodes.UNAVAILABLE,
				'Cannot verify the token right now',
				HttpStatus.SERVICE_UNAVAILABLE,
			)
		}
	}

	// Zitadel signs ID tokens with the same keys, aud and client_id. Only access
	// tokens have a jti; only ID tokens have a nonce or at_hash.
	private isAccessToken(payload: JWTPayload): boolean {
		return (
			this.configService
				.get('auth')
				.clientIds.some((id) => id === payload.client_id) &&
			!!payload.jti &&
			payload.nonce === undefined &&
			payload.at_hash === undefined
		)
	}

	private invalidToken() {
		return new AppException(
			AuthErrorCodes.INVALID_TOKEN,
			'Invalid or missing access token',
			HttpStatus.UNAUTHORIZED,
		)
	}
}
