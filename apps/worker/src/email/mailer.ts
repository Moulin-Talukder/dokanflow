import { createTransport } from 'nodemailer';
import type { WorkerEnv } from '../env.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The same for every attempt at one email, so mail systems can spot a repeat. */
  messageId: string;
}

/**
 * What a failed send means for the next step:
 * - retry: the server did not take the message (no connection, busy, a 4xx reply).
 * - permanent: it refused it for good (a 5xx reply, e.g. an unknown address).
 * - uncertain: the connection broke after the whole message was handed over. It may
 *   have been delivered, so sending it again could be a duplicate.
 */
export type SendFailure = 'retry' | 'permanent' | 'uncertain';

export class EmailSendError extends Error {
  constructor(
    readonly failure: SendFailure,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'EmailSendError';
  }
}

export interface Mailer {
  /** Throws EmailSendError. */
  send(message: EmailMessage): Promise<void>;
}

export function classifyFailure(error: unknown, handedOver: boolean): SendFailure {
  const reply =
    error instanceof Error && 'responseCode' in error && typeof error.responseCode === 'number'
      ? error.responseCode
      : null;
  if (reply !== null) return reply >= 500 ? 'permanent' : 'retry';
  return handedOver ? 'uncertain' : 'retry';
}

type SmtpSettings = Pick<
  WorkerEnv,
  'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASSWORD' | 'EMAIL_FROM'
>;

const ignore = () => undefined;

/** Plain SMTP: Mailpit in development, any provider's SMTP server in production. */
export class SmtpMailer implements Mailer {
  constructor(private readonly settings: SmtpSettings) {}

  async send(message: EmailMessage): Promise<void> {
    const { settings } = this;
    // Nodemailer's protocol log is the only place that tells when the whole message has
    // been written ("tnx: message"). Its errors look the same before and after that.
    let handedOver = false;
    const note = (entry: unknown) => {
      if (typeof entry === 'object' && entry !== null && 'tnx' in entry && entry.tnx === 'message')
        handedOver = true;
    };
    const transport = createTransport({
      host: settings.SMTP_HOST,
      port: settings.SMTP_PORT,
      secure: settings.SMTP_SECURE,
      ...(settings.SMTP_USER && settings.SMTP_PASSWORD
        ? {
            auth: { user: settings.SMTP_USER, pass: settings.SMTP_PASSWORD },
            // Never send a password over an unencrypted connection.
            requireTLS: !settings.SMTP_SECURE,
          }
        : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      logger: {
        level: ignore,
        trace: ignore,
        debug: ignore,
        info: note,
        warn: ignore,
        error: ignore,
        fatal: ignore,
      },
    });
    try {
      await transport.sendMail({ from: settings.EMAIL_FROM, ...message });
    } catch (error) {
      throw new EmailSendError(classifyFailure(error, handedOver), error);
    } finally {
      transport.close();
    }
  }
}
