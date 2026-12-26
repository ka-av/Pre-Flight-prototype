/** Made-up orders for the recovery step. No real customer, payment or merchant is included. Amounts are in paise. */
export interface SampleOrder {
  id: string;
  customer: string;
  item: string;
  /** Catalog price of one item. Missing when the product is no longer in the catalog. */
  catalogPaise?: number;
  discountPaise?: number;
  capturedPaise: number;
  refundedPaise?: number;
  quantity: number;
  /** One entry per time the order was fulfilled. */
  fulfilments: { by: 'redirect' | 'webhook'; eventId?: string; replacement?: boolean }[];
}

const redirect = { by: 'redirect' } as const;
const webhook = (eventId: string) => ({ by: 'webhook', eventId }) as const;

export const SAMPLE_ORDERS: SampleOrder[] = [
  { id: 'SAMPLE-1001', customer: 'Sample customer 1', item: 'Wireless headphones', catalogPaise: 499900, capturedPaise: 100, quantity: 1, fulfilments: [webhook('evt_s01')] },
  { id: 'SAMPLE-1002', customer: 'Sample customer 2', item: 'Desk lamp', catalogPaise: 129900, capturedPaise: 129900, quantity: 1, fulfilments: [webhook('evt_s02')] },
  // The redirect shipped it, then the webhook shipped it again.
  { id: 'SAMPLE-1003', customer: 'Sample customer 3', item: 'Running shoes', catalogPaise: 349900, capturedPaise: 349900, quantity: 1, fulfilments: [redirect, webhook('evt_s03')] },
  // A coupon explains the lower amount.
  { id: 'SAMPLE-1004', customer: 'Sample customer 4', item: 'Backpack', catalogPaise: 219900, discountPaise: 20000, capturedPaise: 199900, quantity: 1, fulfilments: [webhook('evt_s04')] },
  // The same webhook event was handled twice.
  { id: 'SAMPLE-1005', customer: 'Sample customer 5', item: 'Smart watch', catalogPaise: 799900, capturedPaise: 799900, quantity: 1, fulfilments: [webhook('evt_s05'), webhook('evt_s05')] },
  { id: 'SAMPLE-1006', customer: 'Sample customer 6', item: 'Coffee maker', catalogPaise: 279900, capturedPaise: 27990, quantity: 1, fulfilments: [webhook('evt_s06')] },
  // A second shipment that support sent on purpose.
  { id: 'SAMPLE-1007', customer: 'Sample customer 7', item: 'Table fan', catalogPaise: 189900, capturedPaise: 189900, quantity: 1, fulfilments: [webhook('evt_s07'), { by: 'webhook', replacement: true }] },
  // Underpaid, but never shipped, so there is nothing to recover.
  { id: 'SAMPLE-1008', customer: 'Sample customer 8', item: 'Keyboard', catalogPaise: 249900, capturedPaise: 100, quantity: 1, fulfilments: [] },
  // No price to compare with, so a person has to look.
  { id: 'SAMPLE-1009', customer: 'Sample customer 9', item: 'Discontinued speaker', capturedPaise: 50000, quantity: 1, fulfilments: [webhook('evt_s09')] },
  { id: 'SAMPLE-1010', customer: 'Sample customer 10', item: 'Water bottle', catalogPaise: 59900, capturedPaise: 119800, quantity: 2, fulfilments: [webhook('evt_s10')] },
];
