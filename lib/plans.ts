// Poppit's plans: what each includes and costs. Shared by the landing page, Settings → Plan &
// billing, and the server (limits). Prices are placeholders: set your own here. Cashfree charges
// exactly this amount every month (lib/billing.ts creates the subscription from it).

export const PLAN_IDS = ['free', 'pro', 'agency'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export type Plan = {
  id: PlanId;
  name: string;
  /** Monthly price in Indian rupees, charged through Cashfree. */
  priceInr: number;
  tagline: string;
  limits: {
    /** Active campaigns at once. */
    campaigns: number;
    /** Agent tasks the AI team can run per calendar month. */
    tasksPerMonth: number;
  };
  features: string[];
  highlight?: boolean;
};

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    priceInr: 0,
    tagline: 'Try your AI team on one brand.',
    limits: { campaigns: 1, tasksPerMonth: 30 },
    features: ['1 campaign', '30 AI team tasks a month', 'Posts, calendar and analytics', 'Publish to YouTube and Instagram'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceInr: 2499,
    tagline: 'For creators and small businesses posting every week.',
    limits: { campaigns: 3, tasksPerMonth: 300 },
    features: ['3 campaigns', '300 AI team tasks a month', 'Brand profile for every campaign', 'Live browser and logins for the agents', 'Priority support'],
    highlight: true,
  },
  agency: {
    id: 'agency',
    name: 'Agency',
    priceInr: 7999,
    tagline: 'For teams running many brands.',
    limits: { campaigns: 20, tasksPerMonth: 2000 },
    features: ['20 campaigns', '2,000 AI team tasks a month', 'Everything in Pro', 'Comments and DMs inbox for every brand'],
  },
};

export const isPlanId = (v: unknown): v is PlanId => typeof v === 'string' && (PLAN_IDS as readonly string[]).includes(v);

/** e.g. "₹2,499". */
export const formatPrice = (p: Plan) => `₹${p.priceInr.toLocaleString('en-IN')}`;
