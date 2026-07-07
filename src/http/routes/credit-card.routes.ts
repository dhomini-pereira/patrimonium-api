import type { FastifyInstance } from "fastify/types/instance";
import { inject, injectable } from "tsyringe";
import { bound } from "@/shared/decorators/bound.decorator";
import type { CreditCardController } from "../controllers/credit-card.controller";
import type { AuthMiddleware } from "../middlewares/auth.middleware";

@injectable()
export class CreditCardRoutes {
  constructor(
    @inject("AuthMiddleware") private authMiddleware: AuthMiddleware,
    @inject("Server") private server: FastifyInstance,
    @inject("CreditCardController") private creditCardController: CreditCardController,
  ) { }

  @bound
  register() {
    this.server.get("/credit-cards", { preHandler: this.authMiddleware.handle }, this.creditCardController.findAllCreditCards);
    this.server.post("/credit-cards", { preHandler: this.authMiddleware.handle }, this.creditCardController.createCreditCard);
    this.server.put("/credit-cards/:id", { preHandler: this.authMiddleware.handle }, this.creditCardController.updateCreditCard);
    this.server.delete("/credit-cards/:id", { preHandler: this.authMiddleware.handle }, this.creditCardController.deleteCreditCard);
    this.server.get("/credit-cards/:id/invoices", { preHandler: this.authMiddleware.handle }, this.creditCardController.getCreditCardInvoices);
    this.server.post("/credit-cards/:id/invoices/:invoiceId/pay", { preHandler: this.authMiddleware.handle }, this.creditCardController.payCreditCardInvoice);
    this.server.post("/credit-cards/:id/invoices/:invoiceId/unpay", { preHandler: this.authMiddleware.handle }, this.creditCardController.unpayCreditCardInvoice);
  }

}
