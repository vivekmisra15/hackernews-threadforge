import { FastifyInstance } from "fastify";

import { apiErrorsTotal } from "./lib/metrics";

export class AppError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const statusCode =
      error instanceof AppError
        ? error.statusCode
        : error.statusCode ?? 500;

    apiErrorsTotal.inc({ code: String(statusCode) });

    const message =
      statusCode >= 500 && process.env.NODE_ENV === "production"
        ? "Internal Server Error"
        : error.message;

    if (statusCode >= 500) {
      app.log.error(error);
    }

    reply.status(statusCode).send({
      statusCode,
      error: statusLabels[statusCode] ?? "Error",
      message
    });
  });
}

const statusLabels: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  500: "Internal Server Error"
};
