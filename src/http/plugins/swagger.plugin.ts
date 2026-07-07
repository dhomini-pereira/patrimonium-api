import { fastifySwagger } from "@fastify/swagger";
import { fastifySwaggerUi } from "@fastify/swagger-ui";
import type { FastifyInstance } from "fastify";
import { inject, injectable } from "tsyringe";
import { AbstractPlugin } from "@/core/abstractions/plugin.abstract";

@injectable()
export class SwaggerPlugin extends AbstractPlugin {
  constructor(
    @inject("Server") private server: FastifyInstance
  ) { super(); }

  register() {
    this.server.register(fastifySwagger, {
      swagger: {
        info: {
          title: "Patrimonium API",
          description: "API para o sistema de patrimônio.",
          version: "1.0.0",
        },
      },
    });

    this.server.register(fastifySwaggerUi, {
      routePrefix: "/docs",
    });
  }
}
