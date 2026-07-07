import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { inject, injectable } from "tsyringe";
import { AbstractMiddleware } from "@/core/abstractions/middleware.abstract";
import { HTTPError } from "@/core/errors/http.error";
import { InternalServerError } from "@/core/errors/internal-server.error";
import type { LoggerInstance } from "@/infra/logger/logger-instance";
import { bound } from "@/shared/decorators/bound.decorator";

@injectable()
export class ErrorMiddleware extends AbstractMiddleware {
  constructor(
    @inject("Logger") private logger: LoggerInstance,
    @inject("Server") private server: FastifyInstance,
  ) { super(); }

  @bound
  register() {
    this.server.setErrorHandler(this.handle);
  }

  private handle(err: unknown, _request: FastifyRequest, reply: FastifyReply) {
    this.logger.error("Error", err);
    if (err instanceof HTTPError) {
      return reply.status(err.statusCode).send({
        cause: err.cause,
      });
    }

    const newErr = new InternalServerError({
      reason: "Erro interno no servidor.",
      cause: err,
    });

    return reply.status(newErr.statusCode).send({
      cause: newErr.cause,
    });
  }
}
