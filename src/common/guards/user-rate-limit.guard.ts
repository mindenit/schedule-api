import {
	CanActivate,
	ExecutionContext,
	HttpStatus,
	Injectable,
} from '@nestjs/common'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { AppException } from '../exceptions/app.exception'
import { AuthErrorCodes } from '../exceptions/error-codes'
import type { AuthenticatedRequest } from './auth.guard'

// Constants
const MAX_REQUESTS = 60
const TIME_WINDOW_MS = 60_000

/*
 * Limits requests per signed-in user. Must run after AuthGuard: the plugin's own
 * route hook runs before guards, where the token is not verified yet.
 * shortcut: counts in process memory, use the plugin's Redis store with several instances.
 */
@Injectable()
export class UserRateLimitGuard implements CanActivate {
	private limit?: ReturnType<FastifyInstance['createRateLimit']>

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const http = context.switchToHttp()
		const request = http.getRequest<AuthenticatedRequest>()

		this.limit ??= request.server.createRateLimit({
			max: MAX_REQUESTS,
			timeWindow: TIME_WINDOW_MS,
			keyGenerator: (req: FastifyRequest) =>
				(req as AuthenticatedRequest).userId,
		})
		const result = await this.limit(request)

		if (!result.isAllowed && result.isExceeded) {
			http
				.getResponse<FastifyReply>()
				.header('Retry-After', result.ttlInSeconds)

			throw new AppException(
				AuthErrorCodes.USER_RATE_LIMIT_EXCEEDED,
				'Too many requests, retry later',
				HttpStatus.TOO_MANY_REQUESTS,
			)
		}

		return true
	}
}
