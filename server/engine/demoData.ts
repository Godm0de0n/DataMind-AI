/**
 * Deterministic, interconnected retail commerce sample datasets
 * for the DataMind AI first-time Demo Workspace.
 * Includes realistic trends, category leaders, high-value outliers,
 * missing values, and duplicate rows so profiling & quality views demonstrate real findings.
 */

export interface SeedTable {
  fileName: string;
  tableName: string;
  displayName: string;
  aiDescription: string;
  columnDescriptions: Record<string, string>;
  rows: Record<string, unknown>[];
}

// Deterministic pseudo-random generator (Mulberry32) so demo data is 100% reproducible
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildDemoSeedTables(): SeedTable[] {
  const rand = createRng(20260420);

  const firstNames = [
    'Elena', 'Marcus', 'Priya', 'Liam', 'Sofia', 'Noah', 'Amina', 'Daniel', 'Chloe', 'Mateo',
    'Hannah', 'Kenji', 'Nadia', 'Lucas', 'Maya', 'Owen', 'Zara', 'Caleb', 'Sienna', 'Victor',
    'Clara', 'Devon', 'Amara', 'Julian', 'Tessa', 'Rohan', 'Grace', 'Felix', 'Layla', 'Isaac',
  ];
  const lastNames = [
    'Vance', 'Chen', 'Patel', 'Kowalski', 'Ramirez', 'Okafor', 'Lindqvist', 'Bauer', 'Kim', 'Moreau',
    'Singh', 'Alvarez', 'Brooks', 'Tanaka', 'Foster', 'Mendez', 'Sato', 'Bennett', 'Nguyen', 'Hayes',
  ];
  const segments = ['Enterprise', 'Mid-Market', 'SMB', 'Consumer'];
  const regions = ['North America', 'Europe', 'Asia Pacific', 'Latin America'];
  const tiers = ['Platinum', 'Gold', 'Silver', 'Bronze'];

  // 1. Customers (45 rows)
  const customers: Record<string, unknown>[] = [];
  for (let i = 1; i <= 45; i++) {
    const fn = firstNames[(i * 7) % firstNames.length];
    const ln = lastNames[(i * 5 + 3) % lastNames.length];
    const customerId = `CUST-${String(1000 + i)}`;
    const segIdx = i <= 8 ? 0 : i <= 20 ? 1 : i <= 34 ? 2 : 3;
    const region = regions[i % regions.length];
    const tier = segIdx === 0 ? 'Platinum' : segIdx === 1 ? 'Gold' : segIdx === 2 ? 'Silver' : 'Bronze';
    const month = String(((i * 3) % 12) + 1).padStart(2, '0');
    const day = String(((i * 7) % 27) + 1).padStart(2, '0');
    const year = i % 3 === 0 ? '2024' : '2025';

    // Intentional realistic quality issues: 2 missing emails, 1 malformed email
    let email: string | null = `${fn.toLowerCase()}.${ln.toLowerCase()}${i}@example.com`;
    if (i === 14 || i === 33) email = null;
    if (i === 27) email = 'invalid-email-format';

    customers.push({
      customer_id: customerId,
      customer_name: `${fn} ${ln}`,
      email,
      segment: segments[segIdx],
      region,
      signup_date: `${year}-${month}-${day}`,
      lifetime_tier: tier,
    });
  }

  // 2. Products (20 rows)
  const productSpecs = [
    ['PROD-101', 'CloudSync Pro License', 'Software', 420.0, 85.0, 950, 'North America'],
    ['PROD-102', 'DataVault Enterprise Seat', 'Software', 890.0, 140.0, 620, 'North America'],
    ['PROD-103', 'Pulse Analytics Workstation', 'Hardware', 1450.0, 820.0, 145, 'Asia Pacific'],
    ['PROD-104', 'EdgeGate Telemetry Hub', 'Hardware', 680.0, 340.0, 290, 'Europe'],
    ['PROD-105', 'VectorDB Managed Cluster', 'Cloud Services', 1200.0, 410.0, 500, 'North America'],
    ['PROD-106', 'StreamPipe ETL Connector', 'Software', 310.0, 55.0, 1100, 'Europe'],
    ['PROD-107', 'OpticSense Barcode Scanner', 'Hardware', 240.0, 115.0, 410, 'Asia Pacific'],
    ['PROD-108', 'ZeroTrust Identity Gateway', 'Security', 760.0, 190.0, 380, 'North America'],
    ['PROD-109', 'MetricFlow BI Dashboard Pack', 'Software', 290.0, 45.0, 880, 'Europe'],
    ['PROD-110', 'HyperRack NVMe Array', 'Hardware', 2150.0, 1280.0, 72, 'Asia Pacific'],
    ['PROD-111', 'ShieldGuard Audit Suite', 'Security', 540.0, 120.0, 460, 'Europe'],
    ['PROD-112', 'AutoScale Compute Credits', 'Cloud Services', 650.0, 220.0, 1500, 'North America'],
    ['PROD-113', 'SmartDock USB-C Pro', 'Accessories', 135.0, 52.0, 740, 'Asia Pacific'],
    ['PROD-114', 'ErgoKey Mechanical Keypad', 'Accessories', 175.0, 68.0, 520, 'Asia Pacific'],
    ['PROD-115', 'DataBridge Compliance Pack', 'Security', 920.0, 210.0, 310, 'North America'],
    ['PROD-116', 'ColdStore Archive Tier', 'Cloud Services', 380.0, 110.0, 1200, 'Europe'],
    ['PROD-117', 'NanoSensor Industrial Kit', 'Hardware', 490.0, 240.0, 215, 'Europe'],
    ['PROD-118', 'QueryBoost Accelerator', 'Software', 580.0, 95.0, 640, 'North America'],
    ['PROD-119', 'FiberLink Transceiver Pair', 'Accessories', 95.0, 34.0, 980, 'Asia Pacific'],
    ['PROD-120', 'Sentinel Anomaly Monitor', 'Security', 610.0, 145.0, 430, 'North America'],
  ] as const;

  const products: Record<string, unknown>[] = productSpecs.map((p) => ({
    product_id: p[0],
    product_name: p[1],
    category: p[2],
    unit_price: p[3],
    cost_price: p[4],
    stock_qty: p[5],
    supplier_region: p[6],
  }));

  // 3. Orders (160 rows spanning 2026-01 to 2026-12 with upward Q3-Q4 growth trend)
  const channels = ['Direct Sales', 'Self-Serve Web', 'Partner Channel', 'Marketplace'];
  const orderStatuses = ['Completed', 'Completed', 'Completed', 'Shipped', 'Processing', 'Refunded'];
  const orders: Record<string, unknown>[] = [];

  for (let i = 1; i <= 158; i++) {
    const monthNum = Math.min(12, Math.floor((i - 1) / 13.2) + 1);
    const dayNum = Math.min(28, Math.floor(rand() * 27) + 1);
    const orderDate = `2026-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    // Slight bias toward enterprise & top customers for realistic Pareto concentration
    const custIdx = rand() < 0.35 ? Math.floor(rand() * 12) : Math.floor(rand() * customers.length);
    const prodIdx = rand() < 0.4 ? Math.floor(rand() * 8) : Math.floor(rand() * products.length);

    const customer = customers[custIdx];
    const product = products[prodIdx];
    const unitPrice = Number(product.unit_price);

    // Growth trend in later months + occasional enterprise bulk orders (outliers)
    let quantity = Math.max(1, Math.floor(rand() * (monthNum >= 8 ? 6 : 4)) + 1);
    if (i === 94 || i === 142) {
      quantity = 28; // Statistical high-value enterprise outlier orders
    }

    const discountPct = rand() < 0.35 ? Number((Math.floor(rand() * 4) * 5)) : 0;
    const totalAmount = Number((unitPrice * quantity * (1 - discountPct / 100)).toFixed(2));
    const status = orderStatuses[Math.floor(rand() * orderStatuses.length)];

    // Intentional missing channel on 3 records
    const channel: string | null =
      i === 23 || i === 77 || i === 119 ? null : channels[Math.floor(rand() * channels.length)];

    orders.push({
      order_id: `ORD-${String(5000 + i)}`,
      customer_id: customer.customer_id,
      product_id: product.product_id,
      order_date: orderDate,
      quantity,
      unit_price: unitPrice,
      discount_pct: discountPct,
      total_amount: totalAmount,
      status,
      channel,
    });
  }

  // Add 2 exact duplicate rows to surface real duplicate detection in Data Quality
  orders.push({ ...orders[12] });
  orders.push({ ...orders[44] });

  // 4. Payments (152 rows referencing orders.order_id)
  const paymentMethods = ['Corporate Wire', 'Credit Card', 'ACH Transfer', 'Stripe Invoice'];
  const payments: Record<string, unknown>[] = [];
  for (let i = 0; i < 152; i++) {
    const ord = orders[i];
    const method = paymentMethods[i % paymentMethods.length];
    const amt = Number(ord.total_amount);
    const feeRate = method === 'Credit Card' ? 0.029 : method === 'Stripe Invoice' ? 0.022 : 0.005;
    const processingFee = Number((amt * feeRate).toFixed(2));
    const paymentStatus =
      ord.status === 'Refunded'
        ? 'Refunded'
        : ord.status === 'Processing'
        ? 'Pending'
        : 'Settled';

    payments.push({
      payment_id: `PAY-${String(8000 + i + 1)}`,
      order_id: ord.order_id,
      payment_date: ord.order_date,
      payment_method: method,
      amount_paid: amt,
      payment_status: paymentStatus,
      processing_fee: processingFee,
    });
  }

  return [
    {
      fileName: 'customers_sample.csv',
      tableName: 'customers',
      displayName: 'Customers',
      aiDescription:
        'Master customer directory containing account demographics, commercial segments, geographic regions, and loyalty tiers.',
      columnDescriptions: {
        customer_id: 'Unique identifier assigned to each customer account (Primary Key).',
        customer_name: 'Full name of the primary account holder.',
        email: 'Primary contact email address for billing and notifications.',
        segment: 'Commercial market tier (Enterprise, Mid-Market, SMB, Consumer).',
        region: 'Geographic operating region for regional revenue analysis.',
        signup_date: 'ISO date when the customer account was originally created.',
        lifetime_tier: 'Loyalty classification based on historical spend and contract level.',
      },
      rows: customers,
    },
    {
      fileName: 'products_sample.csv',
      tableName: 'products',
      displayName: 'Products',
      aiDescription:
        'Product catalog covering software licenses, hardware devices, cloud services, security suites, unit pricing, and inventory levels.',
      columnDescriptions: {
        product_id: 'Unique SKU identifier for each catalog product (Primary Key).',
        product_name: 'Commercial display name of the product or subscription.',
        category: 'High-level product line classification.',
        unit_price: 'Standard list selling price per unit in USD.',
        cost_price: 'Direct unit cost for gross margin calculation in USD.',
        stock_qty: 'Current available inventory or license allocation.',
        supplier_region: 'Primary fulfillment or engineering region for the product.',
      },
      rows: products,
    },
    {
      fileName: 'orders_sample.csv',
      tableName: 'orders',
      displayName: 'Orders',
      aiDescription:
        'Transactional sales ledger tracking customer purchases, product quantities, applied discounts, revenue totals, and fulfillment status across 2026.',
      columnDescriptions: {
        order_id: 'Unique order transaction identifier (Primary Key).',
        customer_id: 'Foreign key referencing the purchasing account in customers.customer_id.',
        product_id: 'Foreign key referencing the purchased SKU in products.product_id.',
        order_date: 'Date the sales order was placed (YYYY-MM-DD).',
        quantity: 'Number of units or seats ordered in the transaction.',
        unit_price: 'Unit selling price captured at order time in USD.',
        discount_pct: 'Percentage promotional or volume discount applied (0-20%).',
        total_amount: 'Net revenue amount after discounts in USD.',
        status: 'Current order lifecycle status (Completed, Shipped, Processing, Refunded).',
        channel: 'Acquisition or sales channel through which the order closed.',
      },
      rows: orders,
    },
    {
      fileName: 'payments_sample.csv',
      tableName: 'payments',
      displayName: 'Payments',
      aiDescription:
        'Financial settlement ledger recording payment method, settled amounts, processing fees, and settlement status linked to sales orders.',
      columnDescriptions: {
        payment_id: 'Unique financial settlement identifier (Primary Key).',
        order_id: 'Foreign key referencing the associated sales order in orders.order_id.',
        payment_date: 'Date payment settlement was recorded.',
        payment_method: 'Payment rail used (Corporate Wire, Credit Card, ACH Transfer, Stripe Invoice).',
        amount_paid: 'Gross monetary amount settled in USD.',
        payment_status: 'Settlement status (Settled, Pending, Refunded).',
        processing_fee: 'Gateway or wire fee incurred in USD.',
      },
      rows: payments,
    },
  ];
}
