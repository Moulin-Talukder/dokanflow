import { Module } from '@nestjs/common';
import { DocumentsController, InvoicePdfController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

@Module({
  controllers: [InvoicePdfController, DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
