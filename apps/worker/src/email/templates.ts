import {
  dailyReportSummarySchema,
  type DailyReportSummary,
  formatDisplayQuantity,
  formatPoisha,
  productUnitSchema,
  reportDateSchema,
} from '@dokanflow/shared';
import { z } from 'zod';

const lowStockItemSchema = z.object({
  name: z.string(),
  sku: z.string(),
  unit: productUnitSchema,
  stockQuantity: z.number().int(),
  lowStockThreshold: z.number().int(),
});

/** What each email shows. Saved on the delivery, so every attempt sends the same thing. */
export const emailPayloadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('daily-report'),
    date: reportDateSchema,
    summary: dailyReportSummarySchema,
  }),
  z.object({
    kind: z.literal('low-stock'),
    date: reportDateSchema,
    items: z.array(lowStockItemSchema),
    total: z.number().int(),
  }),
]);
export type EmailPayload = z.infer<typeof emailPayloadSchema>;

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const UNITS = { piece: 'pcs', gram: 'kg', ml: 'L' } as const;

const dayFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const dayText = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

interface Table {
  title: string;
  rows: [label: string, value: string][];
}

function layout(input: {
  shopName: string;
  title: string;
  intro: string;
  tables: Table[];
  link: { label: string; url: string };
  footer: string;
}): Pick<EmailContent, 'text' | 'html'> {
  const text = [
    `${input.shopName}: ${input.title}`,
    input.intro,
    ...input.tables.map((t) =>
      [t.title, ...t.rows.map(([label, value]) => `  ${label}: ${value}`)].join('\n'),
    ),
    `${input.link.label}: ${input.link.url}`,
    input.footer,
  ].join('\n\n');

  // Tables and inline styles: the only layout every mail client understands.
  const cell = 'padding:8px 0;border-bottom:1px solid #eceae6;font-size:14px;';
  const tables = input.tables
    .map(
      (t) => `
      <h2 style="margin:24px 0 4px;font-size:13px;color:#6b665f;font-weight:600;">${escapeHtml(t.title)}</h2>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
        ${t.rows
          .map(
            ([label, value]) =>
              `<tr><td style="${cell}">${escapeHtml(label)}</td><td align="right" style="${cell}font-weight:600;white-space:nowrap;">${escapeHtml(value)}</td></tr>`,
          )
          .join('\n        ')}
      </table>`,
    )
    .join('');
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;background:#f7f5f2;color:#1c1a17;font-family:Inter,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:24px 16px;">
      <p style="margin:0 0 12px;font-size:15px;font-weight:700;">Dokan<span style="color:#0f6b4f;">Flow</span></p>
      <div style="background:#ffffff;border:1px solid #e5e2dd;border-radius:12px;padding:24px;">
        <p style="margin:0;font-size:13px;color:#0f6b4f;font-weight:600;">${escapeHtml(input.shopName)}</p>
        <h1 style="margin:4px 0 8px;font-size:20px;">${escapeHtml(input.title)}</h1>
        <p style="margin:0;font-size:14px;color:#6b665f;">${escapeHtml(input.intro)}</p>${tables}
        <p style="margin:24px 0 0;"><a href="${escapeHtml(input.link.url)}" style="display:inline-block;background:#0f6b4f;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 16px;border-radius:8px;">${escapeHtml(input.link.label)}</a></p>
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#6b665f;">${escapeHtml(input.footer)}</p>
    </div>
  </body>
</html>
`;
  return { text, html };
}

const FOOTER =
  'You get this email because you own this shop on DokanFlow. Turn it off on the Reports page, under Schedule and emails.';

function reportTables(s: DailyReportSummary): Table[] {
  return [
    {
      title: 'Sales',
      rows: [
        ['Sales', String(s.salesCount)],
        ['Revenue', formatPoisha(s.revenuePoisha)],
        ['VAT included', formatPoisha(s.vatPoisha)],
        ['Discounts given', formatPoisha(s.discountPoisha)],
        ...(s.voidedCount > 0
          ? [
              ['Voided', `${String(s.voidedCount)} (${formatPoisha(s.voidedPoisha)})`] as [
                string,
                string,
              ],
            ]
          : []),
      ],
    },
    {
      title: 'How customers paid',
      rows: [
        ['Cash', formatPoisha(s.payments.cash)],
        ['Card', formatPoisha(s.payments.card)],
        ['Mobile wallet', formatPoisha(s.payments.mobile_wallet)],
        ['On due', formatPoisha(s.payments.due)],
        ['Earlier dues collected', formatPoisha(s.duesCollectedPoisha)],
      ],
    },
    ...(s.topProducts.length > 0
      ? [
          {
            title: 'Top products',
            rows: s.topProducts.map((p): [string, string] => [
              `${p.name} (${formatDisplayQuantity(p.quantity, p.unit)} ${UNITS[p.unit]})`,
              formatPoisha(p.revenuePoisha),
            ]),
          },
        ]
      : []),
  ];
}

export function renderEmail(payload: EmailPayload, shopName: string, webUrl: string): EmailContent {
  if (payload.kind === 'daily-report') {
    const { summary } = payload;
    return {
      subject: `${shopName}: ${formatPoisha(summary.revenuePoisha)} from ${String(summary.salesCount)} ${summary.salesCount === 1 ? 'sale' : 'sales'} on ${dayText(payload.date)}`,
      ...layout({
        shopName,
        title: `Daily report, ${dayText(payload.date)}`,
        intro: summary.complete
          ? 'Here is how the day went.'
          : 'The day is not over yet. These are the figures so far.',
        tables: reportTables(summary),
        link: { label: 'Open the report', url: `${webUrl}/app/reports?date=${payload.date}` },
        footer: FOOTER,
      }),
    };
  }
  const more = payload.total - payload.items.length;
  return {
    subject: `${shopName}: ${String(payload.total)} ${payload.total === 1 ? 'product is' : 'products are'} low on stock`,
    ...layout({
      shopName,
      title: 'Low stock',
      intro:
        more > 0
          ? `The ${String(payload.items.length)} emptiest of ${String(payload.total)} products at or below their alert level.`
          : 'These products are at or below their alert level.',
      tables: [
        {
          title: 'Left in stock',
          rows: payload.items.map((item) => [
            `${item.name} (${item.sku})`,
            item.stockQuantity <= 0
              ? 'Out of stock'
              : `${formatDisplayQuantity(item.stockQuantity, item.unit)} of ${formatDisplayQuantity(item.lowStockThreshold, item.unit)} ${UNITS[item.unit]}`,
          ]),
        },
      ],
      link: { label: 'See low stock', url: `${webUrl}/app/products?lowStock=true` },
      footer: FOOTER,
    }),
  };
}
