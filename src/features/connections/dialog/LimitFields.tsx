import type { SafeMode } from "@/bindings";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Row, type PartProps } from "@/features/connections/dialog/fields";
import { SAFE_MODES } from "@/features/connections/form";

/** What this connection may do, and for how long. */
export function LimitFields({ form, update, error }: PartProps) {
  return (
    <>
      <Row label="Safe mode" htmlFor="conn-safe">
        <Select value={form.safeMode} onValueChange={(v) => update({ safeMode: v as SafeMode })}>
          <SelectTrigger id="conn-safe" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SAFE_MODES.map((mode) => (
              <SelectItem key={mode.value} value={mode.value}>
                {mode.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      <Row label="Statement timeout" htmlFor="conn-timeout" error={error("statementTimeout")}>
        <Input
          id="conn-timeout"
          value={form.statementTimeout}
          onChange={(e) => update({ statementTimeout: e.target.value })}
          aria-invalid={!!error("statementTimeout")}
          placeholder="Seconds. No limit if empty"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
        />
      </Row>
    </>
  );
}
