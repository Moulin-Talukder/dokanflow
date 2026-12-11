'use client';

import { type DocumentFormat, documentSchema } from '@dokanflow/shared';
import { useMutation } from '@tanstack/react-query';
import { DownloadIcon, Loader2Icon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';

const POLL_MS = 1_000;
/** With the worker running a PDF takes a second or two; with a cron job, until its next run. */
const GIVE_UP_MS = 45_000;

class PdfError extends Error {
  constructor(readonly key: 'pdf.failed' | 'pdf.slow') {
    super(key);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks for the invoice as a PDF, waits until the worker has made it, and saves it. */
export function DownloadPdfButton({ saleId, format }: { saleId: string; format: DocumentFormat }) {
  const t = useT();
  const { client } = useAuth();
  const download = useMutation({
    mutationFn: async () => {
      const deadline = Date.now() + GIVE_UP_MS;
      let file = await client.request('POST', `/sales/${saleId}/invoice-pdf`, {
        body: { format },
        schema: documentSchema,
      });
      while (file.status === 'pending') {
        if (Date.now() > deadline) throw new PdfError('pdf.slow');
        await wait(POLL_MS);
        file = await client.request('GET', `/documents/${file.id}`, { schema: documentSchema });
      }
      if (file.status === 'failed') throw new PdfError('pdf.failed');
      const url = URL.createObjectURL(await client.download(`/documents/${file.id}/file`));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.fileName;
      link.click();
      // Give the browser time to start saving before the data goes away.
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 10_000);
    },
    onError: (error) => {
      toast.error(error instanceof PdfError ? t(error.key) : errorMessage(error, t));
    },
  });

  return (
    <Button
      type="button"
      variant="outline"
      disabled={download.isPending}
      onClick={() => {
        download.mutate();
      }}
    >
      {download.isPending ? (
        <Loader2Icon className="animate-spin" aria-hidden />
      ) : (
        <DownloadIcon aria-hidden />
      )}
      <span aria-live="polite">
        {download.isPending ? t('pdf.preparing') : t(`pdf.download.${format}`)}
      </span>
    </Button>
  );
}
