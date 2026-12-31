import { useContext } from "react";

import { KEY_PATH, LINK_PATH, OBJECT_PATHS, TYPE_PATHS } from "@/components/icons/paths";
import { IndexSign, KeySign, LinkSign, TypeIcon } from "@/components/icons/signs";
import { GalleryContext, useText } from "@/dev/gallery/options";
import { Row, Section } from "@/dev/gallery/sample";
import { DENSITY_METRICS } from "@/features/appearance/prefs";
import { EnvTag } from "@/features/connections/EnvTag";
import { ENVIRONMENTS } from "@/features/connections/environment";
import { LoadingBar, TableSkeleton } from "@/features/grid/Loading";
import { OBJECT_COLORS, OBJECT_ICONS } from "@/features/sidebar/objectIcons";
import { Badge } from "@/features/structure/table";
import { useAppearance } from "@/stores/appearance";

const SURFACES = [
  "canvas",
  "background",
  "card",
  "popover",
  "sidebar",
  "muted",
  "secondary",
  "accent",
  "sidebar-accent",
];
const MARKS = [
  "primary",
  "destructive",
  "success-solid",
  "warning-solid",
  "caution-solid",
  "danger-solid",
  "info-solid",
  "border",
  "input",
  "ring",
];
const INKS = ["foreground", "muted-foreground", "primary", "success", "warning", "danger", "info"];
const CHART = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `chart-${n}`);

/** By variable, not by class: Tailwind only writes the classes that it finds in the source. */
const color = (token: string) => `var(--${token})`;

function Swatches({ tokens }: { tokens: string[] }) {
  return tokens.map((token) => (
    <span key={token} className="flex w-36 items-center gap-2 text-xs">
      <span className="size-7 shrink-0 rounded-md border" style={{ background: color(token) }} />
      <span className="min-w-0 truncate">{token}</span>
    </span>
  ));
}

export function Colors() {
  return (
    <Section title="Colors">
      <Row label="Surfaces">
        <Swatches tokens={SURFACES} />
      </Row>
      <Row label="Marks and lines">
        <Swatches tokens={MARKS} />
      </Row>
      <Row label="Charts">
        <Swatches tokens={CHART} />
      </Row>
      <Row label="Text">
        {INKS.map((ink) => (
          <span key={ink} className="w-36 text-sm" style={{ color: color(ink) }}>
            {ink}
          </span>
        ))}
      </Row>
    </Section>
  );
}

const SIZES = ["text-[10px]", "text-[11px]", "text-xs", "text-sm", "text-base", "text-lg"];

export function Type() {
  const text = useText();
  return (
    <Section title="Type">
      {SIZES.map((size) => (
        <Row key={size} label={size}>
          <span className={`${size} w-full truncate`}>{text("Orders of 2026 ភាសាខ្មែរ ไทย")}</span>
          <span className={`${size} w-full truncate font-mono`}>{text("1,204.50 0O l1I {}")}</span>
        </Row>
      ))}
    </Section>
  );
}

const TYPES = ["bigint", "text", "boolean", "date", "jsonb", "uuid", "bytea", "inet", "text[]"];

export function Icons() {
  const kinds = Object.keys(OBJECT_ICONS) as (keyof typeof OBJECT_ICONS)[];
  const paths = Object.entries({ ...OBJECT_PATHS, ...TYPE_PATHS, key: KEY_PATH, link: LINK_PATH });
  return (
    <Section title="Icons">
      <Row label="Objects">
        {kinds.map((kind) => {
          const Icon = OBJECT_ICONS[kind];
          return (
            <span key={kind} className="flex w-36 items-center gap-2 text-xs">
              <Icon className={`size-4 ${OBJECT_COLORS[kind]}`} />
              {kind}
            </span>
          );
        })}
      </Row>
      <Row label="Column types">
        {[...TYPES, "order_status", "point"].map((name) => (
          <span key={name} className="flex w-36 items-center gap-2 text-xs">
            <TypeIcon typeName={name} typeOid={name === "order_status" ? 24_000 : 600} />
            {name}
          </span>
        ))}
      </Row>
      <Row label="Keys and indexes">
        <span className="flex w-36 items-center gap-2 text-xs">
          <KeySign /> primary key
        </span>
        <span className="flex w-36 items-center gap-2 text-xs">
          <LinkSign /> foreign key
        </span>
        <span className="flex w-36 items-center gap-2 text-xs">
          <IndexSign primary={false} unique /> unique index
        </span>
        <span className="flex w-36 items-center gap-2 text-xs">
          <IndexSign primary={false} unique={false} /> index
        </span>
      </Row>
      <Row label="All at 14 px">
        {paths.map(([name, path]) => (
          <svg
            key={name}
            viewBox="0 0 24 24"
            className="size-3.5 fill-none stroke-current stroke-2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <title>{name}</title>
            <path d={path} />
          </svg>
        ))}
      </Row>
    </Section>
  );
}

export function Chips() {
  const text = useText();
  const { environment } = useContext(GalleryContext);
  return (
    <Section title="Chips">
      <Row label="This environment">
        <EnvTag connection={{ group: text("Group"), color: environment }} />
      </Row>
      <Row label="Environments">
        {ENVIRONMENTS.map(({ value, label }) => (
          <EnvTag key={value} connection={{ group: label, color: value }} />
        ))}
        {ENVIRONMENTS.map(({ value }) => (
          <EnvTag key={`dot-${value}`} connection={{ group: null, color: value }} />
        ))}
      </Row>
      <Row label="Badges">
        <Badge>{text("primary key")}</Badge>
        <Badge tone="warn">invalid</Badge>
      </Row>
    </Section>
  );
}

export function Empty() {
  const text = useText();
  const density = useAppearance((s) => s.density);
  const { rowHeight, headerHeight, cellPadding } = DENSITY_METRICS[density];
  return (
    <Section title="Rows, loading and empty">
      <Row label="Rows">
        <div className="w-full overflow-hidden rounded-lg border text-xs">
          {["Name", "Monday", "Tuesday", "Wednesday"].map((name, i) => (
            <div
              key={name}
              className={i === 0 ? "border-b bg-muted font-medium" : "border-b last:border-0"}
              style={{ height: i === 0 ? headerHeight : rowHeight, paddingInline: cellPadding }}
            >
              <span className="flex h-full items-center">
                <span className="truncate">{text(name)}</span>
              </span>
            </div>
          ))}
        </div>
      </Row>
      <Row label="Loading">
        <div className="relative flex h-40 w-full overflow-hidden rounded-lg border">
          <LoadingBar />
          <TableSkeleton columns={["id", text("name"), "created_at"]} />
        </div>
      </Row>
      <Row label="Empty">
        <div className="grid h-28 w-full place-items-center rounded-lg border px-6 text-center text-sm">
          <p className="max-w-full wrap-anywhere text-muted-foreground">
            {text("This table has no rows.")}
          </p>
        </div>
      </Row>
    </Section>
  );
}
