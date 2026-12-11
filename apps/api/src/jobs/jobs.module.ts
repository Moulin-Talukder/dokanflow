import { Global, Module, type Provider } from '@nestjs/common';
import { LocalDiskStorage, resolveStorageDir } from '@dokanflow/server';
import { APP_CONFIG } from '../config/config.module.js';
import type { ApiEnv } from '../config/env.js';
import { FILE_STORAGE, JobProducer } from './job-producer.js';

/** Swap this provider to keep files somewhere other than the local disk. */
const storageProvider: Provider = {
  provide: FILE_STORAGE,
  inject: [APP_CONFIG],
  useFactory: (config: ApiEnv) => new LocalDiskStorage(resolveStorageDir(config.STORAGE_DIR)),
};

@Global()
@Module({
  providers: [JobProducer, storageProvider],
  exports: [JobProducer, storageProvider],
})
export class JobsModule {}
