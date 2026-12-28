/**
 * What the demo on the website shows: the ticket office of a temple park. People, passes and
 * visits are made up; the temples and their dates are real.
 */
import type { DbObject } from "@/bindings";
import { mockDescribeTable, object, replaceMockSchema, type TableSpec } from "@/dev/mockSchema";
import { setTableRows, type Row } from "@/dev/mockRows";

/** The same rows on every visit. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = seeded(1113);
const whole = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
function pick<T>(list: readonly [T, ...T[]]): T {
  return list[Math.floor(random() * list.length)] ?? list[0];
}

const DAY = 86_400_000;
const NOW = Date.now();
const two = (n: number) => String(n).padStart(2, "0");
/** As Postgres prints it in Phnom Penh. */
function stamp(ms: number): string {
  const d = new Date(ms + 7 * 3_600_000);
  return `${date(ms)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}+07`;
}
const date = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
/** A moment on the day `daysAgo` days ago, between two hours in Phnom Penh. */
const moment = (daysAgo: number, from: number, to: number) => {
  const midnight = Math.floor((NOW + 7 * 3_600_000) / DAY) * DAY - 7 * 3_600_000;
  return midnight - daysAgo * DAY + whole(from * 3600, to * 3600) * 1000;
};

// name, Khmer name, century, built by, religion
const TEMPLES: [string, string, number, string, string][] = [
  ["Angkor Wat", "អង្គរវត្ត", 12, "Suryavarman II", "Hindu"],
  ["Bayon", "បាយ័ន", 12, "Jayavarman VII", "Buddhist"],
  ["Ta Prohm", "តាព្រហ្ម", 12, "Jayavarman VII", "Buddhist"],
  ["Preah Khan", "ព្រះខ័ន", 12, "Jayavarman VII", "Buddhist"],
  ["Banteay Srei", "បន្ទាយស្រី", 10, "Yajnavaraha", "Hindu"],
  ["Pre Rup", "ប្រែរូប", 10, "Rajendravarman II", "Hindu"],
  ["East Mebon", "មេបុណ្យខាងកើត", 10, "Rajendravarman II", "Hindu"],
  ["Ta Keo", "តាកែវ", 10, "Jayavarman V", "Hindu"],
  ["Baphuon", "បាពួន", 11, "Udayadityavarman II", "Hindu"],
  ["Phnom Bakheng", "ភ្នំបាខែង", 9, "Yasovarman I", "Hindu"],
  ["Bakong", "បាគង", 9, "Indravarman I", "Hindu"],
  ["Preah Ko", "ព្រះគោ", 9, "Indravarman I", "Hindu"],
  ["Lolei", "លលៃ", 9, "Yasovarman I", "Hindu"],
  ["Banteay Kdei", "បន្ទាយក្តី", 12, "Jayavarman VII", "Buddhist"],
  ["Neak Pean", "នាគព័ន្ធ", 12, "Jayavarman VII", "Buddhist"],
  ["Ta Som", "តាសោម", 12, "Jayavarman VII", "Buddhist"],
  ["Thommanon", "ធម្មនន្ទ", 12, "Suryavarman II", "Hindu"],
  ["Banteay Samre", "បន្ទាយសំរែ", 12, "Suryavarman II", "Hindu"],
];

const PEOPLE: [string, string, [string, ...string[]], [string, ...string[]]][] = [
  ["Cambodia", "km", ["Dara", "Sophea", "Vanna", "Bopha", "Rithy"], ["Sok", "Chan", "Keo", "Meas"]],
  ["France", "fr", ["Camille", "Louis", "Manon", "Hugo"], ["Moreau", "Lefebvre", "Garnier"]],
  ["Japan", "ja", ["Yuki", "Haruto", "Aoi", "Ren"], ["Tanaka", "Mori", "Kobayashi"]],
  ["South Korea", "ko", ["Minjun", "Seoyeon", "Jiwoo"], ["Kim", "Park", "Choi"]],
  ["United States", "en", ["Olivia", "Noah", "Ava", "Ethan"], ["Parker", "Reed", "Hayes"]],
  ["Germany", "de", ["Lena", "Jonas", "Mia", "Felix"], ["Vogel", "Brandt", "Keller"]],
  ["Thailand", "th", ["Somchai", "Malee", "Niran"], ["Srisuk", "Wongsa", "Chaiyo"]],
  ["Australia", "en", ["Isla", "Jack", "Matilda"], ["Walsh", "Doyle", "Nolan"]],
];

const PRICES = { "1 day": "37.00", "3 days": "62.00", "7 days": "72.00" } as const;
const KINDS = ["1 day", "1 day", "1 day", "3 days", "3 days", "7 days"] as const;
const LENGTHS = { "1 day": 1, "3 days": 10, "7 days": 30 } as const;
// More people go to the famous ones.
const CROWDS = [30, 18, 17, 7, 8, 4, 2, 4, 5, 9, 2, 1, 1, 2, 2, 2, 1, 1];
const CROWD_TOTAL = CROWDS.reduce((a, b) => a + b, 0);
function busyTemple(): number {
  let left = random() * CROWD_TOTAL;
  const found = CROWDS.findIndex((weight) => (left -= weight) < 0);
  return found < 0 ? 1 : found + 1;
}

function makeRows(): Record<string, Row[]> {
  const temples = TEMPLES.map(([name, khmer, century, by, religion], i): Row => [
    String(i + 1),
    name,
    khmer,
    String(century),
    by,
    religion,
    i === 9 || i === 8 ? "limited" : "open",
  ]);

  const visitors = Array.from({ length: 420 }, (_, i): Row => {
    const [country, language, first, last] = PEOPLE[whole(0, PEOPLE.length - 1)] ??
      PEOPLE[0] ?? ["Cambodia", "km", ["Dara"], ["Sok"]];
    const [given, family] = [pick(first), pick(last)];
    return [
      String(i + 1),
      `${given} ${family}`,
      `${given}.${family}${i + 1}@example.com`.toLowerCase(),
      country,
      random() < 0.3 ? null : `{"language": "${language}", "newsletter": ${random() < 0.4}}`,
      stamp(moment(210 - Math.floor(i / 2), 6, 21)),
    ];
  });

  const passes: Row[] = [];
  const visits: Row[] = [];
  const payments: Row[] = [];
  for (let i = 0; i < 1200; i++) {
    const daysAgo = Math.floor(((1199 - i) / 1200) * 180);
    const issued = moment(daysAgo, 5, 9);
    const kind = pick(KINDS);
    const chance = random();
    const status = chance < 0.04 ? "refunded" : chance < 0.1 && daysAgo < 12 ? "pending" : "paid";
    const id = String(i + 1);
    passes.push([
      id,
      String(whole(1, 420)),
      kind,
      PRICES[kind],
      status,
      stamp(issued),
      date(issued + (LENGTHS[kind] - 1) * DAY),
    ]);
    payments.push([
      id,
      id,
      pick(["card", "card", "cash", "KHQR", "KHQR"]),
      PRICES[kind],
      status === "paid" ? "settled" : status,
      status === "pending" ? null : stamp(issued + whole(5, 90) * 1000),
    ]);
    if (status !== "paid") continue;
    for (let v = whole(1, kind === "1 day" ? 3 : 5); v > 0; v--) {
      const entered = issued + whole(10, 420) * 60_000;
      if (entered < NOW)
        visits.push([
          String(visits.length + 1),
          id,
          String(busyTemple()),
          pick(["North", "South", "East", "West", "West"]),
          stamp(entered),
        ]);
    }
  }

  const guides = Array.from({ length: 24 }, (_, i): Row => {
    const [, , first, last] = PEOPLE[0] ?? ["", "", ["Dara"], ["Sok"]];
    const languages = ["en", ...["fr", "ja", "ko", "de", "th", "zh"].filter(() => random() < 0.3)];
    return [
      String(i + 1),
      `${pick(first)} ${pick(last)}`,
      `{${languages.join(",")}}`,
      (4 + random()).toFixed(1),
      random() < 0.85 ? "true" : "false",
    ];
  });

  const tours = Array.from({ length: 320 }, (_, i): Row => {
    const daysAgo = 45 - Math.floor(i / 6);
    const seats = pick([8, 12, 12, 16]);
    const status = random() < 0.07 ? "cancelled" : daysAgo > 0 ? "completed" : "scheduled";
    return [
      String(i + 1),
      String(whole(1, 24)),
      String(busyTemple()),
      String(seats),
      String(whole(2, seats)),
      status,
      stamp(moment(daysAgo, 5, 16)),
    ];
  });

  const visitsPerTemple = new Map<string, number>();
  for (const [, , temple] of visits)
    if (temple) visitsPerTemple.set(temple, (visitsPerTemple.get(temple) ?? 0) + 1);
  const traffic = temples
    .map((t): Row => [t[1] ?? null, String(visitsPerTemple.get(t[0] ?? "") ?? 0)])
    .sort((a, b) => Number(b[1]) - Number(a[1]));

  const months = new Map<string, { passes: number; revenue: number }>();
  for (const [, , , price, status, issued] of passes) {
    if (status !== "paid" || !issued) continue;
    const month = `${issued.slice(0, 7)}-01`;
    const sum = months.get(month) ?? { passes: 0, revenue: 0 };
    months.set(month, { passes: sum.passes + 1, revenue: sum.revenue + Number(price) });
  }

  return {
    "public.temples": temples,
    "public.visitors": visitors,
    "public.passes": passes,
    "public.visits": visits,
    "public.payments": payments,
    "public.guides": guides,
    "public.tours": tours,
    "public.temple_traffic": traffic,
    "finance.monthly_revenue": [...months].map(([month, m]) => [
      month,
      String(m.passes),
      m.revenue.toFixed(2),
    ]),
    "finance.payouts": Array.from({ length: 96 }, (_, i): Row => {
      const monthsAgo = 3 - Math.floor(i / 24);
      return [
        String(i + 1),
        `${guides[i % 24]?.[1] ?? "Dara Sok"}`,
        (whole(180, 640) + 0.5 * whole(0, 1)).toFixed(2),
        monthsAgo === 0 ? "pending" : "paid",
        monthsAgo === 0 ? null : date(NOW - monthsAgo * 30 * DAY),
      ];
    }),
  };
}

const id = { type: "bigint", pk: true, notNull: true, identity: "always" } as const;
const key = { kind: "primaryKey", columns: ["id"] } as TableSpec["identity"];
const at = { type: "timestamp with time zone", notNull: true, default: "now()" };
const text = { type: "text", notNull: true };
const money = { type: "numeric(10,2)", base: "numeric", notNull: true };

const TABLES: Record<string, TableSpec> = {
  "public.temples": {
    kind: "table",
    identity: key,
    comment: "One row per temple in the park",
    columns: {
      id,
      name: text,
      khmer_name: text,
      century: { type: "smallint", notNull: true },
      built_by: text,
      religion: text,
      status: { ...text, default: "'open'::text" },
    },
  },
  "public.visitors": {
    kind: "table",
    identity: key,
    columns: {
      id,
      name: text,
      email: text,
      country: text,
      preferences: { type: "jsonb" },
      created_at: at,
    },
  },
  "public.passes": {
    kind: "table",
    identity: key,
    columns: {
      id: {
        type: "bigint",
        pk: true,
        notNull: true,
        default: "nextval('passes_id_seq'::regclass)",
      },
      visitor_id: { type: "bigint", notNull: true, fk: ["visitors", "id"] },
      kind: text,
      price: money,
      status: { ...text, default: "'pending'::text" },
      issued_at: at,
      valid_until: { type: "date", notNull: true },
    },
  },
  "public.visits": {
    kind: "table",
    identity: key,
    columns: {
      id,
      pass_id: { type: "bigint", notNull: true, fk: ["passes", "id"] },
      temple_id: { type: "bigint", notNull: true, fk: ["temples", "id"] },
      gate: text,
      entered_at: at,
    },
  },
  "public.payments": {
    kind: "table",
    identity: key,
    columns: {
      id,
      pass_id: { type: "bigint", notNull: true, fk: ["passes", "id"] },
      method: text,
      amount: money,
      status: text,
      paid_at: { type: "timestamp with time zone" },
    },
  },
  "public.guides": {
    kind: "table",
    identity: key,
    columns: {
      id,
      name: text,
      languages: { type: "text[]", notNull: true },
      rating: { type: "numeric(2,1)", base: "numeric" },
      is_active: { type: "boolean", notNull: true, default: "true" },
    },
  },
  "public.tours": {
    kind: "table",
    identity: key,
    columns: {
      id,
      guide_id: { type: "bigint", notNull: true, fk: ["guides", "id"] },
      temple_id: { type: "bigint", notNull: true, fk: ["temples", "id"] },
      seats: { type: "integer", notNull: true },
      booked: { type: "integer", notNull: true, default: "0" },
      status: { ...text, default: "'scheduled'::text" },
      starts_at: at,
    },
  },
  "public.temple_traffic": {
    kind: "view",
    identity: { kind: "readOnly", reason: "Views can't be edited." },
    columns: { temple: { type: "text" }, visits: { type: "bigint" } },
  },
  "finance.monthly_revenue": {
    kind: "materializedView",
    identity: { kind: "readOnly", reason: "Materialized views can't be edited." },
    columns: {
      month: { type: "date" },
      passes: { type: "bigint" },
      revenue: { type: "numeric" },
    },
  },
  "finance.payouts": {
    kind: "table",
    identity: key,
    columns: { id, guide: text, amount: money, status: text, paid_on: { type: "date" } },
  },
};

/** Put the park in the mock server. */
export function installDemoData(): void {
  const rows = makeRows();
  const objects: Record<string, DbObject[]> = {
    public: [
      object("public", "pass_price", "function", null, "(p_kind text) → numeric"),
      object("public", "is_valid", "function", null, "(p_pass_id bigint) → boolean"),
      object("public", "passes_id_seq", "sequence"),
    ],
    finance: [],
  };
  for (const [name, spec] of Object.entries(TABLES)) {
    const [schema = "", table = ""] = name.split(".");
    const count = spec.kind === "view" ? null : (rows[name]?.length ?? null);
    objects[schema]?.push(object(schema, table, spec.kind, count));
  }
  replaceMockSchema({
    databases: ["angkor_park"],
    objects,
    tables: TABLES,
    sequences: { "public.passes_id_seq": { last: "1200", called: true } },
  });
  for (const [name, list] of Object.entries(rows)) {
    const [schema = "", table = ""] = name.split(".");
    setTableRows(mockDescribeTable(schema, table), list);
  }
}
