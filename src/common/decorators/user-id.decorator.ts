import { createParamDecorator, ExecutionContext } from '@nestjs/common'

import type { AuthenticatedRequest } from '../guards/auth.guard'

/** Id of the signed-in user. Needs AuthGuard on the route. */
export const UserId = createParamDecorator(
	(_data: unknown, context: ExecutionContext) =>
		context.switchToHttp().getRequest<AuthenticatedRequest>().userId,
)
