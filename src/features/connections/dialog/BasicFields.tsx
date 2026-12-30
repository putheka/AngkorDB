import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EnvironmentPicker } from "@/features/connections/dialog/EnvironmentPicker";
import {
  HostAndPort,
  Row,
  SecretInput,
  type PartProps,
} from "@/features/connections/dialog/fields";
import { ENVIRONMENTS, suggestEnvironment } from "@/features/connections/environment";
import { colorPatch } from "@/features/connections/form";

/** All that a plain connection needs: where it is, who signs in, and what to call it. */
export function BasicFields({
  form,
  update,
  error,
  groups,
  urlError,
  onUrl,
}: PartProps & {
  /** Group names already in use, offered as suggestions. */
  groups: string[];
  urlError: string | null;
  /** Fill the form from a URL. `true` when it could be read. */
  onUrl: (text: string) => Promise<boolean>;
}) {
  const [urlText, setUrlText] = useState("");
  const fill = async () => {
    if (await onUrl(urlText)) setUrlText("");
  };
  const suggested =
    form.color === "none"
      ? suggestEnvironment({ name: form.name, host: form.host, tunnelled: form.useSsh })
      : null;
  const suggestedLabel = ENVIRONMENTS.find((e) => e.value === suggested)?.label;

  return (
    <div className="flex flex-col gap-3">
      <Row label="URL" htmlFor="conn-url" error={urlError ?? undefined}>
        <div className="flex gap-2">
          <Input
            id="conn-url"
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && urlText.trim()) {
                e.preventDefault();
                void fill();
              }
            }}
            placeholder="Paste postgres://user:password@host:5432/database"
            autoComplete="off"
            spellCheck={false}
          />
          {urlText.trim() && (
            <Button type="button" variant="secondary" onClick={() => void fill()}>
              Fill
            </Button>
          )}
        </div>
      </Row>
      <Row label="Host or socket" htmlFor="conn-host" error={error("host") ?? error("port")}>
        <HostAndPort
          prefix="conn"
          host={form.host}
          port={form.port}
          hostError={error("host")}
          portError={error("port")}
          onHost={(host) => update({ host })}
          onPort={(port) => update({ port })}
        />
      </Row>
      <Row label="User" htmlFor="conn-user" error={error("user")}>
        <Input
          id="conn-user"
          value={form.user}
          onChange={(e) => update({ user: e.target.value })}
          aria-invalid={!!error("user")}
          autoComplete="off"
          spellCheck={false}
        />
      </Row>
      <Row label="Password" htmlFor="conn-password">
        <SecretInput
          id="conn-password"
          noun="password"
          value={form.password}
          saved={form.hasPassword}
          removing={form.removePassword}
          placeholder="Optional"
          onChange={(password) => update({ password })}
          onRemove={(removePassword) => update({ removePassword })}
        />
      </Row>
      <Row label="Database" htmlFor="conn-database" error={error("database")}>
        <Input
          id="conn-database"
          value={form.database}
          onChange={(e) => update({ database: e.target.value })}
          aria-invalid={!!error("database")}
          autoComplete="off"
          spellCheck={false}
        />
      </Row>
      <Row label="Name" htmlFor="conn-name">
        <div className="flex items-center gap-3">
          <Input
            id="conn-name"
            value={form.name}
            onChange={(e) => update({ name: e.target.value })}
            placeholder={
              form.database && form.host ? `${form.database} @ ${form.host}` : "My database"
            }
            autoComplete="off"
          />
          <Label htmlFor="conn-group" className="font-normal text-muted-foreground">
            Group
          </Label>
          <Input
            id="conn-group"
            value={form.group}
            onChange={(e) => update({ group: e.target.value })}
            list="conn-groups"
            placeholder="None"
            autoComplete="off"
            className="w-32 shrink-0"
          />
          <datalist id="conn-groups">
            {groups.map((group) => (
              <option key={group} value={group} />
            ))}
          </datalist>
        </div>
      </Row>
      <Row label="Environment">
        <div className="flex flex-col gap-1.5">
          <EnvironmentPicker
            value={form.color}
            onChange={(color) => update(colorPatch(form, color))}
          />
          {suggested && (
            <p className="text-xs text-muted-foreground">
              This looks like {suggestedLabel}.{" "}
              <button
                type="button"
                className="font-medium text-foreground underline underline-offset-2"
                onClick={() => update(colorPatch(form, suggested))}
              >
                Use it
              </button>
            </p>
          )}
        </div>
      </Row>
    </div>
  );
}
