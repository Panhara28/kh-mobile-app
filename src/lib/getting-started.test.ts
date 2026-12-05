import { nextStartStep, setupProgress, startSteps, type StartFacts } from './getting-started';

const blank: StartFacts = { setupComplete: false, categories: 0, products: 0, tables: 0, paymentMethods: 0, staff: 1, shiftOpen: false, tablesInUse: 0, shiftOrders: 0 };
const ready: StartFacts = { ...blank, setupComplete: true, categories: 2, products: 5, tables: 4, paymentMethods: 1 };
const statusOf = (f: StartFacts) => Object.fromEntries(startSteps(f).map((s) => [s.key, s.status]));

describe('getting started checklist', () => {
  it('a new store starts with the store setup, and products wait for a category', () => {
    const steps = startSteps(blank);
    expect(statusOf(blank)).toMatchObject({ setup: 'todo', categories: 'todo', products: 'locked', tables: 'todo', openShift: 'locked', takeOrder: 'locked' });
    expect(steps.find((s) => s.key === 'products')?.blockedBy).toBe('categories');
    expect(steps.find((s) => s.key === 'openShift')?.blockedBy).toBe('setup');
    expect(nextStartStep(steps)?.key).toBe('setup');
    expect(setupProgress(steps)).toEqual({ done: 0, total: 5, complete: false });
  });

  it('opens the shift once the setup is done; other staff are optional', () => {
    const steps = startSteps(ready);
    expect(setupProgress(steps)).toEqual({ done: 5, total: 5, complete: true });
    expect(statusOf(ready)).toMatchObject({ staff: 'todo', openShift: 'todo', takeOrder: 'locked', closeShift: 'locked' });
    expect(nextStartStep(steps)?.key).toBe('openShift');
  });

  it('follows the day: order, payment, then closing', () => {
    expect(nextStartStep(startSteps({ ...ready, shiftOpen: true }))?.key).toBe('takeOrder');
    const ordered = { ...ready, shiftOpen: true, tablesInUse: 1 };
    expect(statusOf(ordered)).toMatchObject({ takeOrder: 'done', takePayment: 'todo', closeShift: 'todo' });
    const paid = { ...ordered, tablesInUse: 0, shiftOrders: 3 };
    expect(statusOf(paid)).toMatchObject({ takeOrder: 'done', takePayment: 'done' });
    expect(nextStartStep(startSteps(paid))).toBeNull();
  });

  it('keeps a step done on the web as done, and says unknown when nothing could be read', () => {
    expect(statusOf({ ...blank, products: 3 }).products).toBe('done');
    expect(statusOf({ ...ready, tables: null }).tables).toBe('unknown');
  });
});
