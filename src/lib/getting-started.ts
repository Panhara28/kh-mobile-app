/**
 * The "Get started" checklist for a small restaurant: what to set up once, in what order, and how a working day runs.
 * Each step is checked against the store's real data (kh-pos, or the copy saved on the phone), so it ticks itself
 * when the work is done anywhere (on this phone or on the web). A step whose earlier steps are missing is locked and
 * says which step comes first, because kh-pos or the screen itself would refuse it (no products without a category,
 * no selling before the store setup, no order without an open shift).
 */
export type StartStepKey = 'setup' | 'categories' | 'products' | 'tables' | 'payment' | 'staff' | 'openShift' | 'takeOrder' | 'takePayment' | 'closeShift';
export type StartPart = 'setup' | 'daily';
export type StartStatus = 'done' | 'todo' | 'locked' | 'unknown';

/** What is known about the store; null when it could not be read (offline with no saved copy). */
export interface StartFacts {
  setupComplete: boolean | null;
  categories: number | null;
  products: number | null;
  tables: number | null;
  paymentMethods: number | null;
  /** Every staff account, the owner included. */
  staff: number | null;
  shiftOpen: boolean | null;
  /** Tables with an open order right now. */
  tablesInUse: number | null;
  /** Paid orders in the open shift. */
  shiftOrders: number | null;
}

export interface StartStep {
  key: StartStepKey;
  part: StartPart;
  status: StartStatus;
  /** Not needed to sell (a one-person shop needs no other staff). */
  optional: boolean;
  /** The step that must be done first, when this one is locked. */
  blockedBy: StartStepKey | null;
  /** How many there are, for the steps that count something. */
  count: number | null;
  route: string;
}

interface Rule {
  key: StartStepKey;
  part: StartPart;
  optional?: boolean;
  route: string;
  /** Steps that must be done first. */
  needs: StartStepKey[];
  done: (f: StartFacts) => boolean | null;
  count?: (f: StartFacts) => number | null;
}

const atLeast = (n: number | null, min = 1) => (n == null ? null : n >= min);

const RULES: Rule[] = [
  { key: 'setup', part: 'setup', route: '/setup', needs: [], done: (f) => f.setupComplete },
  { key: 'categories', part: 'setup', route: '/categories', needs: [], done: (f) => atLeast(f.categories), count: (f) => f.categories },
  { key: 'products', part: 'setup', route: '/products', needs: ['categories'], done: (f) => atLeast(f.products), count: (f) => f.products },
  { key: 'tables', part: 'setup', route: '/table-setup', needs: [], done: (f) => atLeast(f.tables), count: (f) => f.tables },
  { key: 'payment', part: 'setup', route: '/payment-methods', needs: [], done: (f) => atLeast(f.paymentMethods), count: (f) => f.paymentMethods },
  { key: 'staff', part: 'setup', optional: true, route: '/users', needs: [], done: (f) => atLeast(f.staff, 2), count: (f) => f.staff },
  { key: 'openShift', part: 'daily', route: '/shift', needs: ['setup', 'products', 'tables', 'payment'], done: (f) => f.shiftOpen },
  {
    key: 'takeOrder',
    part: 'daily',
    route: '/tables',
    needs: ['openShift'],
    done: (f) => (f.tablesInUse == null && f.shiftOrders == null ? null : (f.tablesInUse ?? 0) > 0 || (f.shiftOrders ?? 0) > 0),
    count: (f) => f.tablesInUse,
  },
  { key: 'takePayment', part: 'daily', route: '/tables', needs: ['takeOrder'], done: (f) => atLeast(f.shiftOrders), count: (f) => f.shiftOrders },
  // closing is the end of the day, never "done" while the day runs: it is open once the shift is
  { key: 'closeShift', part: 'daily', route: '/shift', needs: ['openShift'], done: () => false },
];

/** Every step with its status, in order. */
export function startSteps(f: StartFacts): StartStep[] {
  const status = new Map<StartStepKey, StartStatus>();
  return RULES.map((r) => {
    const blockedBy = r.needs.find((k) => status.get(k) !== 'done') ?? null;
    const done = r.done(f);
    // a step already done stays done (the owner may have done it on the web first)
    const s: StartStatus = done === true ? 'done' : blockedBy ? 'locked' : done === null ? 'unknown' : 'todo';
    status.set(r.key, s);
    return { key: r.key, part: r.part, status: s, optional: r.optional ?? false, blockedBy: s === 'locked' ? blockedBy : null, count: r.count?.(f) ?? null, route: r.route };
  });
}

/** Progress of the one-time setup (the optional steps are not counted). */
export function setupProgress(steps: StartStep[]): { done: number; total: number; complete: boolean } {
  const needed = steps.filter((s) => s.part === 'setup' && !s.optional);
  const done = needed.filter((s) => s.status === 'done').length;
  return { done, total: needed.length, complete: done === needed.length };
}

/** The step to do now: the first required step that is not done and can be started, else null. */
export function nextStartStep(steps: StartStep[]): StartStep | null {
  return steps.find((s) => !s.optional && s.key !== 'closeShift' && (s.status === 'todo' || s.status === 'unknown')) ?? null;
}
