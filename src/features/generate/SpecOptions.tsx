import { useState } from "react";

import { Input } from "@/components/ui/input";
import type { GeneratorSpec } from "@/features/generate/generators";

/** A number that can be typed over: the text stays as typed until the field is left. */
function NumField({
  value,
  onCommit,
  label,
  className = "w-20",
  step,
}: {
  value: number;
  onCommit: (n: number) => void;
  label: string;
  className?: string;
  step?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      type="number"
      aria-label={label}
      title={label}
      step={step}
      className={`h-7 text-xs ${className}`}
      value={draft ?? String(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(n)) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

/** A list typed with commas: `a, b, c`. */
function ListField({
  values,
  onCommit,
  label,
}: {
  values: string[];
  onCommit: (values: string[]) => void;
  label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      aria-label={label}
      title={label}
      className="h-7 w-56 text-xs"
      value={draft ?? values.join(", ")}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => {
        setDraft(e.target.value);
        onCommit(
          e.target.value
            .split(",")
            .map((v) => v.trim())
            .filter((v) => v !== ""),
        );
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

const Dash = () => <span className="text-muted-foreground">to</span>;

/** The options of one generator: a range, a list, a ratio… Most have none. */
export function SpecOptions({
  spec,
  onChange,
}: {
  spec: GeneratorSpec;
  onChange: (spec: GeneratorSpec) => void;
}) {
  switch (spec.kind) {
    case "constant":
      return (
        <Input
          aria-label="Value"
          placeholder="Value"
          className="h-7 w-56 text-xs"
          value={spec.value}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange({ ...spec, value: e.target.value })}
        />
      );
    case "sequence":
      return (
        <NumField
          label="Start at"
          value={spec.start}
          onCommit={(start) => onChange({ ...spec, start: Math.trunc(start) })}
        />
      );
    case "integer":
    case "float":
    case "decimal":
      return (
        <>
          <NumField
            label="Lowest"
            value={spec.min}
            onCommit={(min) => onChange({ ...spec, min })}
          />
          <Dash />
          <NumField
            label="Highest"
            value={spec.max}
            onCommit={(max) => onChange({ ...spec, max })}
          />
          {spec.kind === "decimal" && (
            <span className="text-muted-foreground">{spec.scale} decimals</span>
          )}
        </>
      );
    case "boolean":
      return (
        <>
          <NumField
            label="Percent true"
            value={Math.round(spec.trueRatio * 100)}
            onCommit={(n) => onChange({ ...spec, trueRatio: Math.min(1, Math.max(0, n / 100)) })}
            className="w-16"
          />
          <span className="text-muted-foreground">% true</span>
        </>
      );
    case "date":
      return (
        <>
          <Input
            type="date"
            aria-label="From"
            className="h-7 w-36 text-xs"
            value={spec.from.slice(0, 10)}
            onChange={(e) => e.target.value && onChange({ ...spec, from: e.target.value })}
          />
          <Dash />
          <Input
            type="date"
            aria-label="To"
            className="h-7 w-36 text-xs"
            value={spec.to.slice(0, 10)}
            onChange={(e) => e.target.value && onChange({ ...spec, to: e.target.value })}
          />
        </>
      );
    case "timestamp":
      return (
        <>
          <Input
            type="date"
            aria-label="From"
            className="h-7 w-36 text-xs"
            value={spec.from.slice(0, 10)}
            onChange={(e) =>
              e.target.value && onChange({ ...spec, from: `${e.target.value}T00:00:00Z` })
            }
          />
          <Dash />
          <Input
            type="date"
            aria-label="To"
            className="h-7 w-36 text-xs"
            value={spec.to.slice(0, 10)}
            onChange={(e) =>
              e.target.value && onChange({ ...spec, to: `${e.target.value}T23:59:59Z` })
            }
          />
        </>
      );
    case "enum":
      return (
        <ListField
          label="Values, separated by commas"
          values={spec.values}
          onCommit={(values) => onChange({ ...spec, values })}
        />
      );
    case "lorem":
      return (
        <>
          <NumField
            label="Fewest words"
            value={spec.minWords}
            onCommit={(n) => onChange({ ...spec, minWords: Math.max(1, Math.trunc(n)) })}
            className="w-16"
          />
          <Dash />
          <NumField
            label="Most words"
            value={spec.maxWords}
            onCommit={(n) => onChange({ ...spec, maxWords: Math.max(1, Math.trunc(n)) })}
            className="w-16"
          />
          <span className="text-muted-foreground">words</span>
        </>
      );
    case "array":
      return (
        <>
          <NumField
            label="Fewest items"
            value={spec.min}
            onCommit={(n) => onChange({ ...spec, min: Math.max(0, Math.trunc(n)) })}
            className="w-16"
          />
          <Dash />
          <NumField
            label="Most items"
            value={spec.max}
            onCommit={(n) => onChange({ ...spec, max: Math.max(0, Math.trunc(n)) })}
            className="w-16"
          />
          <span className="text-muted-foreground">of {spec.element.kind}</span>
        </>
      );
    default:
      return null;
  }
}

export { NumField };
