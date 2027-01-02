import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ConnectionForm, FormErrors } from "@/features/connections/form";
import { fileName } from "@/lib/paths";
import { pickFile } from "@/lib/pickFile";
import { cn } from "@/lib/utils";
import { words } from "@/lib/words";

/** Fields to change, or how to change the form as it is then (after waiting for something). */
export type FormPatch =
  Partial<ConnectionForm> | ((current: ConnectionForm) => Partial<ConnectionForm>);

/** What every part of the connection form gets. */
export interface PartProps {
  form: ConnectionForm;
  /** Change fields. Any edit makes an earlier test result stale. */
  update: (patch: FormPatch) => void;
  /** What is wrong with a field, once it is time to say so. */
  error: (key: keyof FormErrors) => string | undefined;
}

/** One line of the form: its name right-aligned on the left, the control on the right. */
export function Row(props: {
  label: ReactNode;
  htmlFor?: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-3">
      {typeof props.label === "string" ? (
        <Label
          htmlFor={props.htmlFor}
          className="h-8 justify-end text-right font-normal text-muted-foreground"
        >
          {props.label}
        </Label>
      ) : (
        <div className="flex h-8 items-center justify-end text-muted-foreground">{props.label}</div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        {props.children}
        {props.error && (
          <span data-error className="text-xs text-destructive">
            {props.error}
          </span>
        )}
      </div>
    </div>
  );
}

export function LinkButton(props: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    >
      {props.children}
    </button>
  );
}

/** A button that picks a file with the system's dialog. Once one is chosen it shows its name. */
export function FileButton(props: {
  label: string;
  value: string;
  title?: string;
  className?: string;
  onChange: (path: string) => void;
}) {
  async function browse() {
    try {
      const chosen = await pickFile(props.title ?? props.label.replace("…", ""));
      if (chosen) props.onChange(chosen);
    } catch {
      // No file dialog here (a plain browser).
    }
  }
  const name = fileName(props.value) || null;
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => void browse()}
      title={props.value || props.title || props.label}
      className={cn("min-w-0 flex-1", props.className)}
    >
      <span className="truncate">{name ?? props.label}</span>
    </Button>
  );
}

/** A password box. The saved one is never shown: it can be replaced, or removed on Save. */
export function SecretInput(props: {
  id: string;
  /** What it is called in a sentence: "password", "passphrase". */
  noun: string;
  value: string;
  saved: boolean;
  removing: boolean;
  /** Shown when nothing is saved. */
  placeholder: string;
  onChange: (text: string) => void;
  onRemove: (remove: boolean) => void;
}) {
  const { noun, removing } = props;
  return (
    <>
      <Input
        id={props.id}
        type="password"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={
          removing
            ? `The saved ${noun} will be removed`
            : props.saved
              ? words("Saved in Keychain. Type to replace")
              : props.placeholder
        }
        autoComplete="new-password"
      />
      {props.saved && !props.value && (
        <LinkButton onClick={() => props.onRemove(!removing)}>
          {removing ? `Keep the saved ${noun}` : `Remove saved ${noun}`}
        </LinkButton>
      )}
    </>
  );
}

/** A host with its port beside it. */
export function HostAndPort(props: {
  prefix: "conn" | "ssh" | "jump";
  host: string;
  port: string;
  hostError: string | undefined;
  portError: string | undefined;
  onHost: (host: string) => void;
  onPort: (port: string) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <Input
        id={`${props.prefix}-host`}
        value={props.host}
        onChange={(e) => props.onHost(e.target.value)}
        aria-invalid={!!props.hostError}
        autoComplete="off"
        spellCheck={false}
      />
      <Label htmlFor={`${props.prefix}-port`} className="font-normal text-muted-foreground">
        Port
      </Label>
      <Input
        id={`${props.prefix}-port`}
        value={props.port}
        onChange={(e) => props.onPort(e.target.value)}
        inputMode="numeric"
        aria-invalid={!!props.portError}
        autoComplete="off"
        className="w-24 shrink-0"
      />
    </div>
  );
}
