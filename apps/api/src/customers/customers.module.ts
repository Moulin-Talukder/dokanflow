import { Module } from '@nestjs/common';
import { CustomersController, DuesController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';

@Module({
  controllers: [CustomersController, DuesController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
