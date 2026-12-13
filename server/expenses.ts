import type { Express } from 'express';
import { requireAccount } from './auth.js';
import { audit } from './academy-data.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { badRequest, field, integer, notFound, route } from './http.js';

export const EXPENSE_CATEGORIES = [
  'Instructor / Trainer Fee',
  'Software & Licenses',
  'Marketing & Ads',
  'Welcome Kit & Swag',
  'Hosting, Domain & Cloud',
  'Classroom / Equipment',
  'Admin & Operations',
  'Other',
] as const;

export const EXPENSE_METHODS = [
  'UPI',
  'Bank transfer',
  'Card',
  'Cash',
  'Other',
] as const;

const initializedDbs = new WeakSet<Database>();

export async function ensureExpensesSchema(db: Database) {
  if (initializedDbs.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS academy_expenses (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    course_id TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Other',
    amount INTEGER NOT NULL CHECK(amount > 0),
    expense_date TEXT NOT NULL,
    paid_to TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'UPI',
    reference TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS academy_expenses_date ON academy_expenses(expense_date DESC, created_at DESC)`).run();
  initializedDbs.add(db);
}

function validIsoDate(input: unknown, label = 'expense date') {
  const date = field(input, label, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  ) {
    throw badRequest('Choose a valid expense date (YYYY-MM-DD).');
  }
  return date;
}

function csvSafe(item: unknown) {
  return `"${String(item ?? '').replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
}

function parseExpenseInput(body: Record<string, unknown> | undefined) {
  const title = field(body?.title, 'expense title', 160);
  const courseId = field(body?.courseId, 'course', 80, false);
  const rawCategory = field(body?.category || 'Other', 'expense category', 60);
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(rawCategory) ? rawCategory : 'Other';
  const amount = integer(body?.amount, 'expense amount', 1, 100_000_000_000);
  const expenseDate = validIsoDate(body?.expenseDate, 'expense date');
  const paidTo = field(body?.paidTo, 'paid to / vendor', 140, false);
  const rawMethod = field(body?.paymentMethod || 'UPI', 'payment method', 40);
  const paymentMethod = (EXPENSE_METHODS as readonly string[]).includes(rawMethod) ? rawMethod : rawMethod;
  const reference = field(body?.reference, 'payment reference', 120, false);
  const notes = field(body?.notes, 'notes', 2000, false);
  return { title, courseId, category, amount, expenseDate, paidTo, paymentMethod, reference, notes };
}

export async function buildMoneyFlowData(db: Database) {
  await ensureExpensesSchema(db);

  const [courseRows, expenseRows, receiptRows, enrollmentRows] = await Promise.all([
    db.prepare('SELECT id, title FROM courses ORDER BY created_at DESC').all(),
    db.prepare(`SELECT x.id, x.title, x.course_id AS courseId,
      COALESCE(c.title, '') AS courseTitle, x.category, x.amount,
      x.expense_date AS expenseDate, x.paid_to AS paidTo,
      x.payment_method AS paymentMethod, x.reference, x.notes,
      x.created_by AS createdBy, COALESCE(a.name, 'Admin') AS createdByName,
      x.created_at AS createdAt, x.updated_at AS updatedAt
      FROM academy_expenses x
      LEFT JOIN courses c ON c.id = x.course_id
      LEFT JOIN accounts a ON a.id = x.created_by
      ORDER BY x.expense_date DESC, x.created_at DESC`).all(),
    db.prepare(`SELECT r.id, r.sequence, r.enrollment_id AS enrollmentId,
      e.course_id AS courseId,
      COALESCE(NULLIF(r.course_title, ''), c.title, 'Course') AS courseTitle,
      COALESCE(NULLIF(r.student_name, ''), a.name, 'Student') AS studentName,
      a.email AS studentEmail, r.amount, r.method, r.reference,
      r.issued_at AS issuedAt
      FROM receipts r
      JOIN enrollments e ON e.id = r.enrollment_id
      JOIN accounts a ON a.id = e.account_id
      LEFT JOIN courses c ON c.id = e.course_id
      ORDER BY r.issued_at DESC, r.sequence DESC`).all(),
    db.prepare(`SELECT e.id, e.course_id AS courseId, e.total,
      COALESCE((SELECT SUM(r.amount) FROM receipts r WHERE r.enrollment_id = e.id), 0) AS paid
      FROM enrollments e WHERE e.status = 'approved'`).all(),
  ]);

  const expenses = expenseRows.map(row => ({
    id: String(row.id),
    title: String(row.title),
    courseId: String(row.courseId || ''),
    courseTitle: row.courseId ? String(row.courseTitle || 'Deleted course') : 'General / Academy-wide',
    category: String(row.category || 'Other'),
    amount: Number(row.amount || 0),
    expenseDate: String(row.expenseDate),
    paidTo: String(row.paidTo || ''),
    paymentMethod: String(row.paymentMethod || 'UPI'),
    reference: String(row.reference || ''),
    notes: String(row.notes || ''),
    createdBy: String(row.createdBy || ''),
    createdByName: String(row.createdByName || 'Admin'),
    createdAt: String(row.createdAt || ''),
    updatedAt: String(row.updatedAt || ''),
  }));

  const receipts = receiptRows.map(row => ({
    id: String(row.id),
    number: `PBS-${String(row.sequence).padStart(4, '0')}`,
    enrollmentId: String(row.enrollmentId),
    courseId: String(row.courseId || ''),
    courseTitle: String(row.courseTitle || 'Course'),
    studentName: String(row.studentName || 'Student'),
    studentEmail: String(row.studentEmail || ''),
    amount: Number(row.amount || 0),
    method: String(row.method || ''),
    reference: String(row.reference || ''),
    issuedAt: String(row.issuedAt || ''),
  }));

  const totalIncome = receipts.reduce((sum, item) => sum + item.amount, 0);
  const totalExpenses = expenses.reduce((sum, item) => sum + item.amount, 0);
  const totalAgreedFees = enrollmentRows.reduce((sum, item) => sum + Number(item.total || 0), 0);
  const totalOutstanding = enrollmentRows.reduce(
    (sum, item) => sum + Math.max(0, Number(item.total || 0) - Number(item.paid || 0)),
    0,
  );

  // Course-wise money flow
  const courseMap = new Map<string, {
    courseId: string;
    courseTitle: string;
    income: number;
    expenses: number;
    net: number;
    receiptCount: number;
    expenseCount: number;
  }>();

  for (const c of courseRows) {
    const id = String(c.id);
    courseMap.set(id, {
      courseId: id,
      courseTitle: String(c.title),
      income: 0,
      expenses: 0,
      net: 0,
      receiptCount: 0,
      expenseCount: 0,
    });
  }
  courseMap.set('', {
    courseId: '',
    courseTitle: 'General / Academy-wide',
    income: 0,
    expenses: 0,
    net: 0,
    receiptCount: 0,
    expenseCount: 0,
  });

  for (const r of receipts) {
    const key = r.courseId || '';
    const entry = courseMap.get(key) || {
      courseId: key,
      courseTitle: r.courseTitle,
      income: 0,
      expenses: 0,
      net: 0,
      receiptCount: 0,
      expenseCount: 0,
    };
    entry.income += r.amount;
    entry.receiptCount += 1;
    courseMap.set(key, entry);
  }

  for (const x of expenses) {
    const key = x.courseId || '';
    const entry = courseMap.get(key) || {
      courseId: key,
      courseTitle: x.courseTitle,
      income: 0,
      expenses: 0,
      net: 0,
      receiptCount: 0,
      expenseCount: 0,
    };
    entry.expenses += x.amount;
    entry.expenseCount += 1;
    courseMap.set(key, entry);
  }

  const byCourse = Array.from(courseMap.values())
    .map(item => ({ ...item, net: item.income - item.expenses }))
    .filter(item => item.income > 0 || item.expenses > 0 || item.courseId !== '')
    .sort((a, b) => (b.income + b.expenses) - (a.income + a.expenses) || a.courseTitle.localeCompare(b.courseTitle));

  // Category-wise breakdown ("Where money goes")
  const catMap = new Map<string, { category: string; amount: number; count: number }>();
  for (const x of expenses) {
    const current = catMap.get(x.category) || { category: x.category, amount: 0, count: 0 };
    current.amount += x.amount;
    current.count += 1;
    catMap.set(x.category, current);
  }
  const byCategory = Array.from(catMap.values())
    .map(item => ({
      ...item,
      percent: totalExpenses > 0 ? Math.round((item.amount / totalExpenses) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));

  // Monthly cash flow (last 6 months)
  const monthly = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - 5 + index);
    const monthKey = date.toISOString().slice(0, 7);
    const label = date.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'Asia/Kolkata' });
    const income = receipts
      .filter(r => r.issuedAt.startsWith(monthKey))
      .reduce((sum, r) => sum + r.amount, 0);
    const out = expenses
      .filter(x => x.expenseDate.startsWith(monthKey))
      .reduce((sum, x) => sum + x.amount, 0);
    return { monthKey, label, income, expenses: out, net: income - out };
  });

  // Combined chronological IN/OUT money flow ledger
  const ledger = [
    ...receipts.map(r => ({
      id: `in:${r.id}`,
      direction: 'in' as const,
      date: r.issuedAt.slice(0, 10),
      timestamp: r.issuedAt,
      title: `${r.studentName} · Fee receipt ${r.number}`,
      subtitle: r.studentEmail,
      courseId: r.courseId,
      courseTitle: r.courseTitle,
      category: 'Student Fee Collection',
      amount: r.amount,
      method: r.method,
      reference: r.reference,
    })),
    ...expenses.map(x => ({
      id: `out:${x.id}`,
      direction: 'out' as const,
      date: x.expenseDate,
      timestamp: `${x.expenseDate}T23:59:59Z`,
      title: x.title,
      subtitle: x.paidTo ? `Paid to ${x.paidTo}` : x.notes.slice(0, 120),
      courseId: x.courseId,
      courseTitle: x.courseTitle,
      category: x.category,
      amount: x.amount,
      method: x.paymentMethod,
      reference: x.reference,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.timestamp.localeCompare(a.timestamp));

  return {
    summary: {
      totalIncome,
      totalExpenses,
      netCashFlow: totalIncome - totalExpenses,
      totalAgreedFees,
      totalOutstanding,
      receiptCount: receipts.length,
      expenseCount: expenses.length,
    },
    expenses,
    byCourse,
    byCategory,
    monthly,
    ledger,
    categories: EXPENSE_CATEGORIES,
    methods: EXPENSE_METHODS,
  };
}

export function mountExpenses(app: Express, db: WritableDatabase) {
  app.get('/api/admin/expenses', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    res.json(await buildMoneyFlowData(db));
  }));

  app.post('/api/admin/expenses', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await ensureExpensesSchema(db);
    const input = parseExpenseInput(req.body);
    if (input.courseId && !await db.prepare('SELECT 1 FROM courses WHERE id = ?').get(input.courseId)) {
      throw badRequest('Choose a valid course or General / Academy-wide.');
    }
    const id = makeId();
    const stamp = now();
    await transaction(db, async tx => {
      await tx.prepare(`INSERT INTO academy_expenses
        (id, title, course_id, category, amount, expense_date, paid_to, payment_method, reference, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          id, input.title, input.courseId, input.category, input.amount,
          input.expenseDate, input.paidTo, input.paymentMethod, input.reference,
          input.notes, admin.id, stamp, stamp,
        );
      await audit(
        tx,
        admin.id,
        'Course expense recorded',
        id,
        `${input.title} · ${input.category} · INR ${(input.amount / 100).toFixed(2)}`,
      );
    });
    const data = await buildMoneyFlowData(db);
    res.status(201).json({ id, expense: data.expenses.find(item => item.id === id) });
  }));

  app.put('/api/admin/expenses/:id', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await ensureExpensesSchema(db);
    const existing = await db.prepare('SELECT id FROM academy_expenses WHERE id = ?').get(req.params.id);
    if (!existing) throw notFound('This expense entry is unavailable.');
    const input = parseExpenseInput(req.body);
    if (input.courseId && !await db.prepare('SELECT 1 FROM courses WHERE id = ?').get(input.courseId)) {
      throw badRequest('Choose a valid course or General / Academy-wide.');
    }
    const stamp = now();
    await transaction(db, async tx => {
      await tx.prepare(`UPDATE academy_expenses
        SET title = ?, course_id = ?, category = ?, amount = ?, expense_date = ?,
            paid_to = ?, payment_method = ?, reference = ?, notes = ?, updated_at = ?
        WHERE id = ?`)
        .run(
          input.title, input.courseId, input.category, input.amount, input.expenseDate,
          input.paidTo, input.paymentMethod, input.reference, input.notes, stamp, req.params.id,
        );
      await audit(
        tx,
        admin.id,
        'Course expense updated',
        req.params.id,
        `${input.title} · ${input.category} · INR ${(input.amount / 100).toFixed(2)}`,
      );
    });
    const data = await buildMoneyFlowData(db);
    res.json({ expense: data.expenses.find(item => item.id === req.params.id) });
  }));

  app.delete('/api/admin/expenses/:id', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await ensureExpensesSchema(db);
    const existing = await db.prepare('SELECT id, title, amount FROM academy_expenses WHERE id = ?').get(req.params.id);
    if (!existing) throw notFound('This expense entry is unavailable.');
    await transaction(db, async tx => {
      await tx.prepare('DELETE FROM academy_expenses WHERE id = ?').run(req.params.id);
      await audit(
        tx,
        admin.id,
        'Course expense deleted',
        req.params.id,
        `${String(existing.title)} · INR ${(Number(existing.amount) / 100).toFixed(2)}`,
      );
    });
    res.status(204).end();
  }));

  app.get('/api/admin/expenses.csv', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const data = await buildMoneyFlowData(db);
    const header = ['Date', 'Title', 'Course', 'Category', 'Amount INR', 'Paid To', 'Method', 'Reference', 'Notes', 'Recorded By'];
    const csv = [
      header,
      ...data.expenses.map(item => [
        item.expenseDate, item.title, item.courseTitle, item.category,
        (item.amount / 100).toFixed(2), item.paidTo, item.paymentMethod,
        item.reference, item.notes, item.createdByName,
      ]),
    ].map(row => row.map(csvSafe).join(',')).join('\r\n');
    res.set('Content-Disposition', 'attachment; filename="PBS-course-expenses.csv"').type('text/csv').send(`\uFEFF${csv}`);
  }));

  app.get('/api/admin/money-flow.csv', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const data = await buildMoneyFlowData(db);
    const header = ['Date', 'Flow', 'Description', 'Course', 'Category', 'Amount INR', 'Method', 'Reference', 'Detail'];
    const csv = [
      header,
      ...data.ledger.map(item => [
        item.date,
        item.direction === 'in' ? 'IN (+)' : 'OUT (-)',
        item.title,
        item.courseTitle,
        item.category,
        `${item.direction === 'in' ? '' : '-'}${(item.amount / 100).toFixed(2)}`,
        item.method,
        item.reference,
        item.subtitle,
      ]),
    ].map(row => row.map(csvSafe).join(',')).join('\r\n');
    res.set('Content-Disposition', 'attachment; filename="PBS-money-flow.csv"').type('text/csv').send(`\uFEFF${csv}`);
  }));
}
