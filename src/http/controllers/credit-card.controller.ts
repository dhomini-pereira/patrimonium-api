import type { FastifyReply, FastifyRequest } from "fastify";
import { inject, injectable } from "tsyringe";
import type { CreditCardService } from "@/core/services/credit-card.service";
import type { CreditCardModel } from "@/infra/database/models/credit-card.model";

@injectable()
export class CreditCardController {
  constructor(@inject("CreditCardService") private creditCardService: CreditCardService) {}

  async findAllCreditCards(request: FastifyRequest, reply: FastifyReply) {
    const cards = await this.creditCardService.getAll(request.userId);
    return reply.status(200).send(cards);
  }

  async createCreditCard(request: FastifyRequest, reply: FastifyReply) {
    const data = request.body as typeof CreditCardModel.$inferInsert;
    const card = await this.creditCardService.create(request.userId, data);
    return reply.status(201).send(card);
  }

  async updateCreditCard(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const data = request.body as typeof CreditCardModel.$inferInsert;
    const card = await this.creditCardService.update(id, request.userId, data);
    return reply.status(200).send(card);
  }

  async deleteCreditCard(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    await this.creditCardService.delete(id, request.userId);
    return reply.status(204).send();
  }

  async getCreditCardInvoices(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const invoices = await this.creditCardService.getInvoices(id, request.userId);
    return reply.status(200).send(invoices);
  }

  async payCreditCardInvoice(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    const data = request.body as { accountId: string };
    await this.creditCardService.payInvoice(id, request.userId, data.accountId);
    return reply.status(204).send();
  }

  async unpayCreditCardInvoice(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    await this.creditCardService.unpayInvoice(id, request.userId);
    return reply.status(204).send();
  }
}
