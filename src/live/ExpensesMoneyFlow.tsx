import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowUpRight,
  IndianRupee,
  Pencil,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { Course } from './types';
import { messageFrom, send } from './api';
import {
  Button,
  dateLabel,
  DialogForm,
  Empty,
  Field,
  FormError,
  Input,
  money,
  paise,
  Panel,
  Status,
  useApiResource,
  value,
} from './ui';

export interface AcademyExpense {
  id: string;
  title: string;
  courseId: string;
  courseTitle: string;
  category: string;
  amount: number;
  expenseDate: string;
  paidTo: string;
  paymentMethod: string;
  reference: string;
  notes: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface MoneyFlowData {
  summary: {
    totalIncome: number;
    totalExpenses: number;
    netCashFlow: number;
    totalAgreedFees: number;
    totalOutstanding: number;
    receiptCount: number;
    expenseCount: number;
  };
  expenses: AcademyExpense[];
  byCourse: {
    courseId: string;
    courseTitle: string;
    income: number;
    expenses: number;
    net: number;
    receiptCount: number;
    expenseCount: number;
  }[];
  byCategory: {
    category: string;
    amount: number;
    count: number;
    percent: number;
  }[];
  monthly: {
    monthKey: string;
    label: string;
    income: number;
    expenses: number;
    net: number;
  }[];
  ledger: {
    id: string;
    direction: 'in' | 'out';
    date: string;
    timestamp: string;
    title: string;
    subtitle: string;
    courseId: string;
    courseTitle: string;
    category: string;
    amount: number;
    method: string;
    reference: string;
  }[];
  categories: string[];
  methods: string[];
}

const DEFAULT_CATEGORIES = [
  'Instructor / Trainer Fee',
  'Software & Licenses',
  'Marketing & Ads',
  'Welcome Kit & Swag',
  'Hosting, Domain & Cloud',
  'Classroom / Equipment',
  'Admin & Operations',
  'Other',
];

const DEFAULT_METHODS = ['UPI', 'Bank transfer', 'Card', 'Cash', 'Other'];

const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export function ExpenseFormDialog({
  courses,
  expense,
  categories,
  methods,
  onClose,
  onSaved,
}: {
  courses: Course[];
  expense?: AcademyExpense;
  categories: string[];
  methods: string[];
  onClose: () => void;
  onSaved: (notice: string) => Promise<void>;
}) {
  return (
    <DialogForm
      title={expense ? 'Edit course running expense' : 'Add course running expense'}
      detail="Track where money goes for running courses or general academy operations."
      submit={expense ? 'Save changes' : 'Add expense'}
      wide
      onClose={onClose}
      onSubmit={async form => {
        const payload = {
          title: value(form, 'title'),
          courseId: value(form, 'courseId'),
          category: value(form, 'category'),
          amount: paise(form, 'amount'),
          expenseDate: value(form, 'expenseDate'),
          paidTo: value(form, 'paidTo'),
          paymentMethod: value(form, 'paymentMethod'),
          reference: value(form, 'reference'),
          notes: value(form, 'notes'),
        };
        if (expense) {
          await send(`/admin/expenses/${expense.id}`, payload, 'PUT');
          await onSaved('Expense updated.');
        } else {
          await send('/admin/expenses', payload, 'POST');
          await onSaved('Expense added to money flow.');
        }
      }}
    >
      <Input
        label="Expense title"
        name="title"
        defaultValue={expense?.title || ''}
        placeholder="e.g. Revit MEP trainer payout, Meta ads, Welcome kit printing, Zoom license"
        maxLength={160}
        required
      />
      <div className="pbs-form-grid">
        <Field label="Course">
          <select name="courseId" defaultValue={expense?.courseId || ''}>
            <option value="">General / Academy-wide</option>
            {courses.map(course => (
              <option key={course.id} value={course.id}>
                {course.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Expense category">
          <select name="category" defaultValue={expense?.category || categories[0]}>
            {categories.map(cat => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="pbs-form-grid">
        <Input
          label="Amount (₹)"
          name="amount"
          type="number"
          step=".01"
          min="0.01"
          defaultValue={expense ? (expense.amount / 100).toFixed(2) : ''}
          required
        />
        <Input
          label="Expense date"
          name="expenseDate"
          type="date"
          defaultValue={expense?.expenseDate || todayIst()}
          required
        />
      </div>
      <div className="pbs-form-grid">
        <Input
          label="Paid to / Vendor (optional)"
          name="paidTo"
          defaultValue={expense?.paidTo || ''}
          placeholder="e.g. Instructor name, Google Ads, GoDaddy, Vendor"
          maxLength={140}
        />
        <Field label="Payment mode">
          <select name="paymentMethod" defaultValue={expense?.paymentMethod || 'UPI'}>
            {methods.map(method => (
              <option key={method} value={method}>
                {method}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Input
        label="UTR / Invoice / Reference (optional)"
        name="reference"
        defaultValue={expense?.reference || ''}
        maxLength={120}
      />
      <Field label="Notes (optional)">
        <textarea
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={expense?.notes || ''}
          placeholder="Batch details, purpose, or breakdown of this expense."
        />
      </Field>
    </DialogForm>
  );
}

export function ExpensesMoneyFlow({
  courses,
  compact = false,
  onOpenFull,
}: {
  courses: Course[];
  compact?: boolean;
  onOpenFull?: () => void;
}) {
  const { data, error, refresh } = useApiResource<MoneyFlowData>('/admin/expenses');
  const [dialog, setDialog] = useState<'new' | AcademyExpense>();
  const [deleting, setDeleting] = useState<AcademyExpense>();
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [view, setView] = useState<'expenses' | 'ledger'>('expenses');
  const [courseFilter, setCourseFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'in' | 'out'>('all');
  const [query, setQuery] = useState('');

  const categories = data?.categories?.length ? data.categories : DEFAULT_CATEGORIES;
  const methods = data?.methods?.length ? data.methods : DEFAULT_METHODS;

  async function handleSaved(message: string) {
    setDialog(undefined);
    setProblem('');
    setNotice(message);
    await refresh();
  }

  async function confirmDelete(item: AcademyExpense) {
    setBusyId(item.id);
    setProblem('');
    setNotice('');
    try {
      await send(`/admin/expenses/${item.id}`, undefined, 'DELETE');
      setDeleting(undefined);
      setNotice(`Deleted expense "${item.title}".`);
      await refresh();
    } catch (err) {
      setProblem(messageFrom(err));
    } finally {
      setBusyId('');
    }
  }

  if (compact) {
    const s = data?.summary;
    return (
      <Panel
        title="Money flow & course running expenses"
        action={
          <div className="pbs-actions">
            <Button onClick={() => setDialog('new')}>
              <Plus size={16} /> Add expense
            </Button>
            {onOpenFull && (
              <Button quiet onClick={onOpenFull}>
                <Wallet size={16} /> Open Money Flow Dashboard
              </Button>
            )}
          </div>
        }
      >
        <FormError error={error || problem} />
        {notice && <p className="pbs-form-status" role="status">{notice}</p>}
        {s ? (
          <dl className="pbs-learning-stats pbs-academy-stats">
            <div>
              <dt><TrendingUp size={15} /> Money IN (Fees)</dt>
              <dd>{money(s.totalIncome)}</dd>
              <small>{s.receiptCount} verified receipts</small>
            </div>
            <div>
              <dt><TrendingDown size={15} /> Money OUT (Expenses)</dt>
              <dd>{money(s.totalExpenses)}</dd>
              <small>{s.expenseCount} recorded expenses</small>
            </div>
            <div>
              <dt><Wallet size={15} /> Net Cash Flow</dt>
              <dd style={{ color: s.netCashFlow < 0 ? '#b83b34' : undefined }}>
                {s.netCashFlow < 0 ? `-${money(Math.abs(s.netCashFlow))}` : money(s.netCashFlow)}
              </dd>
              <small>{s.netCashFlow >= 0 ? 'Positive balance' : 'Expenses exceed collections'}</small>
            </div>
            <div>
              <dt><IndianRupee size={15} /> Pending Fees</dt>
              <dd>{money(s.totalOutstanding)}</dd>
              <small>Receivable from approved students</small>
            </div>
          </dl>
        ) : !error ? (
          <p className="pbs-muted" role="status">Loading money flow…</p>
        ) : null}
        {dialog && (
          <ExpenseFormDialog
            courses={courses}
            expense={dialog === 'new' ? undefined : dialog}
            categories={categories}
            methods={methods}
            onClose={() => setDialog(undefined)}
            onSaved={handleSaved}
          />
        )}
      </Panel>
    );
  }

  const term = query.trim().toLowerCase();
  const filteredExpenses = (data?.expenses || []).filter(item => {
    const courseOk =
      courseFilter === 'all' ||
      (courseFilter === '__general__' ? item.courseId === '' : item.courseId === courseFilter);
    const catOk = categoryFilter === 'all' || item.category === categoryFilter;
    const textOk =
      !term ||
      `${item.title} ${item.courseTitle} ${item.category} ${item.paidTo} ${item.reference} ${item.notes}`
        .toLowerCase()
        .includes(term);
    return courseOk && catOk && textOk;
  });

  const filteredLedger = (data?.ledger || []).filter(item => {
    const dirOk = directionFilter === 'all' || item.direction === directionFilter;
    const courseOk =
      courseFilter === 'all' ||
      (courseFilter === '__general__' ? item.courseId === '' : item.courseId === courseFilter);
    const textOk =
      !term ||
      `${item.title} ${item.subtitle} ${item.courseTitle} ${item.category} ${item.reference} ${item.method}`
        .toLowerCase()
        .includes(term);
    return dirOk && courseOk && textOk;
  });

  const maxMonthly = Math.max(
    ...(data?.monthly || []).flatMap(m => [m.income, m.expenses]),
    1,
  );

  return (
    <div className="pbs-live-stack">
      <FormError error={error || problem} />
      {notice && <p className="pbs-form-status" role="status">{notice}</p>}

      {!data && !error && <p className="pbs-muted" role="status">Loading Money Flow Dashboard…</p>}

      {data && (
        <>
          <section className="pbs-academy-welcome">
            <div>
              <p className="pbs-eyebrow">PBS FINANCE · MONEY FLOW</p>
              <h2>Track every rupee coming in and going out.</h2>
              <p>
                Record course running expenses (trainer fees, software, marketing, welcome kits, hosting) and see live course-wise net cash flow.
              </p>
              <div className="pbs-actions">
                <Button onClick={() => setDialog('new')}>
                  <Plus size={16} /> Add course expense
                </Button>
                <a className="pbs-button pbs-button-outline" href="/api/admin/expenses.csv">
                  <ArrowDownToLine size={16} /> Export expenses CSV
                </a>
                <a className="pbs-button pbs-button-outline" href="/api/admin/money-flow.csv">
                  <ArrowDownToLine size={16} /> Export full money flow CSV
                </a>
              </div>
            </div>
          </section>

          <dl className="pbs-learning-stats pbs-academy-stats">
            <div>
              <dt><TrendingUp size={16} /> Total Money IN</dt>
              <dd>{money(data.summary.totalIncome)}</dd>
              <small>{data.summary.receiptCount} verified fee receipts</small>
            </div>
            <div>
              <dt><TrendingDown size={16} /> Total Money OUT</dt>
              <dd>{money(data.summary.totalExpenses)}</dd>
              <small>{data.summary.expenseCount} running expenses</small>
            </div>
            <div>
              <dt><Wallet size={16} /> Net Cash Flow</dt>
              <dd style={{ color: data.summary.netCashFlow < 0 ? '#b83b34' : undefined }}>
                {data.summary.netCashFlow < 0
                  ? `-${money(Math.abs(data.summary.netCashFlow))}`
                  : money(data.summary.netCashFlow)}
              </dd>
              <small>
                {data.summary.totalIncome > 0
                  ? `${Math.round((data.summary.netCashFlow / data.summary.totalIncome) * 100)}% net margin on collections`
                  : 'Collections minus running expenses'}
              </small>
            </div>
            <div>
              <dt><IndianRupee size={16} /> Pending Receivables</dt>
              <dd>{money(data.summary.totalOutstanding)}</dd>
              <small>Agreed fees {money(data.summary.totalAgreedFees)}</small>
            </div>
          </dl>

          <div className="pbs-academy-grid">
            <Panel title="Monthly cash flow (IN vs OUT)" action={<span className="pbs-muted">Last 6 months</span>}>
              <div className="pbs-bar-chart" aria-label="Monthly income versus expenses">
                {data.monthly.map(m => (
                  <div key={m.monthKey}>
                    <small title={`IN ${money(m.income)} / OUT ${money(m.expenses)}`}>
                      {money(m.income - m.expenses)}
                    </small>
                    <div
                      className="pbs-bar-track"
                      style={{ gap: 4, alignItems: 'flex-end' }}
                    >
                      <span
                        title={`Money IN: ${money(m.income)}`}
                        style={{
                          height: `${Math.max(2, (m.income / maxMonthly) * 100)}%`,
                          width: '42%',
                          background: 'var(--studio-accent)',
                        }}
                      />
                      <span
                        title={`Money OUT: ${money(m.expenses)}`}
                        style={{
                          height: `${Math.max(2, (m.expenses / maxMonthly) * 100)}%`,
                          width: '42%',
                          background: '#D4A94D',
                        }}
                      />
                    </div>
                    <span>{m.label}</span>
                  </div>
                ))}
              </div>
              <p className="pbs-muted pbs-small" style={{ marginTop: 12 }}>
                Blue bar = Fees Collected (IN) · Gold bar = Course &amp; Academy Expenses (OUT) · Top value = Net for that month
              </p>
            </Panel>

            <Panel title="Where money goes (by category)">
              {!data.byCategory.length ? (
                <Empty title="No expenses recorded yet">
                  Click <strong>Add course expense</strong> to track trainer fees, marketing, software, welcome kits, or other running costs.
                </Empty>
              ) : (
                <div className="pbs-live-stack">
                  {data.byCategory.map(cat => (
                    <div key={cat.category} className="pbs-collection-progress" style={{ marginTop: 0 }}>
                      <div>
                        <span>
                          <strong>{cat.category}</strong> · {cat.count} {cat.count === 1 ? 'entry' : 'entries'}
                        </span>
                        <strong>{money(cat.amount)} ({cat.percent}%)</strong>
                      </div>
                      <progress max={Math.max(data.summary.totalExpenses, 1)} value={cat.amount} />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <Panel title="Course-wise money flow">
            {!data.byCourse.length ? (
              <Empty title="No course transactions yet">
                Student fee receipts and course running expenses appear here grouped by course.
              </Empty>
            ) : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Money IN (Fees)</th>
                      <th>Money OUT (Expenses)</th>
                      <th>Net Cash Flow</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byCourse.map(row => (
                      <tr key={row.courseId || '__general__'}>
                        <td>
                          <strong>{row.courseTitle}</strong>
                          <small>{row.receiptCount} receipts · {row.expenseCount} expenses</small>
                        </td>
                        <td>{money(row.income)}</td>
                        <td>{money(row.expenses)}</td>
                        <td style={{ color: row.net < 0 ? '#b83b34' : undefined, fontWeight: 600 }}>
                          {row.net < 0 ? `-${money(Math.abs(row.net))}` : money(row.net)}
                        </td>
                        <td>
                          <Status value={row.net >= 0 ? 'Positive' : 'Deficit'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title={view === 'expenses' ? 'Course running expenses' : 'Complete money flow ledger (IN & OUT)'}
            action={
              <div className="pbs-actions">
                <Button onClick={() => setDialog('new')}>
                  <Plus size={16} /> Add expense
                </Button>
              </div>
            }
          >
            <div className="pbs-role-control pbs-form-switch" role="group" aria-label="Money flow view" style={{ marginBottom: 16 }}>
              <button type="button" aria-pressed={view === 'expenses'} onClick={() => setView('expenses')}>
                Course expenses ({data.expenses.length})
              </button>
              <button type="button" aria-pressed={view === 'ledger'} onClick={() => setView('ledger')}>
                Full IN / OUT flow ({data.ledger.length})
              </button>
            </div>

            <div className="pbs-form-grid" style={{ marginBottom: 14 }}>
              <label className="pbs-live-search">
                <Search size={17} />
                <input
                  type="search"
                  placeholder={view === 'expenses' ? 'Search expense, vendor, course or reference' : 'Search student, expense, course or reference'}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </label>
              <Field label="Course filter">
                <select value={courseFilter} onChange={e => setCourseFilter(e.target.value)}>
                  <option value="all">All courses &amp; general</option>
                  <option value="__general__">General / Academy-wide</option>
                  {courses.map(course => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </select>
              </Field>
              {view === 'expenses' ? (
                <Field label="Category">
                  <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                    <option value="all">All categories</option>
                    {categories.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <Field label="Direction">
                  <select
                    value={directionFilter}
                    onChange={e => setDirectionFilter(e.target.value as 'all' | 'in' | 'out')}
                  >
                    <option value="all">All flows (IN &amp; OUT)</option>
                    <option value="in">Money IN (Fees collected)</option>
                    <option value="out">Money OUT (Running expenses)</option>
                  </select>
                </Field>
              )}
            </div>

            {view === 'expenses' ? (
              <>
                <p className="pbs-muted" style={{ marginBottom: 12 }}>
                  Showing {filteredExpenses.length} {filteredExpenses.length === 1 ? 'expense' : 'expenses'} · Total{' '}
                  <strong>{money(filteredExpenses.reduce((sum, item) => sum + item.amount, 0))}</strong>
                </p>
                {!filteredExpenses.length ? (
                  <Empty title="No matching expenses">
                    Add an expense for trainer payouts, software, ads, welcome kits, or hosting to track where money goes.
                  </Empty>
                ) : (
                  <div className="pbs-live-stack">
                    {filteredExpenses.map(item => (
                      <article className="pbs-record-row" key={item.id}>
                        <div>
                          <div className="pbs-section-top" style={{ gap: 10 }}>
                            <h3>{item.title}</h3>
                            <Status value={item.category} />
                          </div>
                          <p className="pbs-muted">
                            <strong>{money(item.amount)}</strong> · {item.courseTitle} · {dateLabel(`${item.expenseDate}T00:00:00Z`)} · {item.paymentMethod}
                          </p>
                          {(item.paidTo || item.reference) && (
                            <p className="pbs-muted pbs-small">
                              {item.paidTo ? `Paid to: ${item.paidTo}` : ''}
                              {item.paidTo && item.reference ? ' · ' : ''}
                              {item.reference ? `Ref: ${item.reference}` : ''}
                            </p>
                          )}
                          {item.notes && <p className="pbs-muted pbs-small pbs-pre-wrap">{item.notes}</p>}
                        </div>
                        <div className="pbs-actions">
                          <Button quiet onClick={() => setDialog(item)}>
                            <Pencil size={15} /> Edit
                          </Button>
                          <Button quiet disabled={busyId === item.id} onClick={() => setDeleting(item)}>
                            <Trash2 size={15} /> Delete
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="pbs-muted" style={{ marginBottom: 12 }}>
                  Showing {filteredLedger.length} transactions · IN{' '}
                  <strong>{money(filteredLedger.filter(i => i.direction === 'in').reduce((s, i) => s + i.amount, 0))}</strong>{' '}
                  · OUT{' '}
                  <strong>{money(filteredLedger.filter(i => i.direction === 'out').reduce((s, i) => s + i.amount, 0))}</strong>
                </p>
                {!filteredLedger.length ? (
                  <Empty title="No money flow records match this filter">
                    Verified student receipts (IN) and recorded course expenses (OUT) appear together here.
                  </Empty>
                ) : (
                  <div className="pbs-table-scroll">
                    <table className="pbs-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Flow</th>
                          <th>Description</th>
                          <th>Course &amp; Category</th>
                          <th>Method / Ref</th>
                          <th>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredLedger.map(row => (
                          <tr key={row.id}>
                            <td>{row.date}</td>
                            <td>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontWeight: 600,
                                  color: row.direction === 'in' ? '#176BB7' : '#b83b34',
                                }}
                              >
                                {row.direction === 'in' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                                {row.direction === 'in' ? 'IN' : 'OUT'}
                              </span>
                            </td>
                            <td>
                              <strong>{row.title}</strong>
                              {row.subtitle && <small>{row.subtitle}</small>}
                            </td>
                            <td>
                              <strong>{row.courseTitle}</strong>
                              <small>{row.category}</small>
                            </td>
                            <td>
                              {row.method || '—'}
                              {row.reference && <small>{row.reference}</small>}
                            </td>
                            <td
                              style={{
                                fontWeight: 600,
                                color: row.direction === 'in' ? '#176BB7' : '#b83b34',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {row.direction === 'in' ? '+' : '-'}
                              {money(row.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </Panel>
        </>
      )}

      {dialog && (
        <ExpenseFormDialog
          courses={courses}
          expense={dialog === 'new' ? undefined : dialog}
          categories={categories}
          methods={methods}
          onClose={() => setDialog(undefined)}
          onSaved={handleSaved}
        />
      )}

      {deleting && (
        <DialogForm
          title="Delete expense entry"
          detail={`${deleting.title} · ${money(deleting.amount)}`}
          submit={busyId === deleting.id ? 'Deleting…' : 'Delete expense'}
          submitDisabled={busyId === deleting.id}
          onClose={() => setDeleting(undefined)}
          onSubmit={async () => {
            await confirmDelete(deleting);
          }}
        >
          <p className="pbs-muted">
            Remove this expense ({deleting.category} · {deleting.courseTitle} · {dateLabel(`${deleting.expenseDate}T00:00:00Z`)}) from your money flow tracker? This action cannot be undone.
          </p>
        </DialogForm>
      )}
    </div>
  );
}
