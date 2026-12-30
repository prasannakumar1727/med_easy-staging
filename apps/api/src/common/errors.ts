import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

export class AppError extends HttpException {
  constructor(
    status: number,
    public readonly code: string,
    message: string,
  ) {
    super({ code, message }, status);
  }
}
export const notFound = (m = 'Not found') => new AppError(404, 'NOT_FOUND', m);
export const forbidden = (m = 'You do not have permission to do that') =>
  new AppError(403, 'FORBIDDEN', m);
export const conflict = (code: string, m: string) => new AppError(409, code, m);
export const badRequest = (code: string, m: string) => new AppError(400, code, m);

/** Single error envelope; never leaks internals or stack traces. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');
  catch(ex: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request & { id?: string }>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR,
      code = 'INTERNAL_ERROR',
      message = 'Something went wrong';
    if (ex instanceof AppError) {
      status = ex.getStatus();
      code = ex.code;
      message = ex.message;
    } else if (ex instanceof HttpException) {
      status = ex.getStatus();
      code =
        status === 429
          ? 'RATE_LIMITED'
          : status === 401
            ? 'UNAUTHENTICATED'
            : status === 404
              ? 'NOT_FOUND'
              : status === 403
                ? 'FORBIDDEN'
                : 'BAD_REQUEST';
      message =
        status === 429
          ? 'Too many requests'
          : status === 401
            ? 'Authentication required'
            : status === 404
              ? 'Not found'
              : status === 403
                ? 'Forbidden'
                : 'Invalid request';
    } else if (
      (ex as { status?: number })?.status === 413 ||
      (ex as { type?: string })?.type === 'entity.too.large'
    ) {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request body is too large';
    } else if ((ex as { type?: string })?.type === 'entity.parse.failed') {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Malformed request body';
    } else this.log.error(JSON.stringify({ requestId: req.id, err: (ex as Error)?.message }));
    res.status(status).json({ error: { code, message, requestId: req.id } });
  }
}
