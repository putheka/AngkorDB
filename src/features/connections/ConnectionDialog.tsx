import { BusyLabel } from "@/components/BusyLabel";
import { useMutation } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type FormEvent } from "react";

import type { ConnectionConfig, ParsedConnectionUrl } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BasicFields } from "@/features/connections/dialog/BasicFields";
import type { FormPatch } from "@/features/connections/dialog/fields";
import { Fold } from "@/features/connections/dialog/Fold";
import { ErrorNote, SshAnswer, TestFailure } from "@/features/connections/dialog/FormAnswers";
import { LimitFields } from "@/features/connections/dialog/LimitFields";
import {
  limitsSummary,
  openAtFirst,
  partOfField,
  partsWithErrors,
  sshSummary,
  sslSummary,
  type Part,
} from "@/features/connections/dialog/parts";
import { SshFields } from "@/features/connections/dialog/SshFields";
import { SslFields } from "@/features/connections/dialog/SslFields";
import {
  applyParsedUrl,
  emptyForm,
  formFromConnection,
  formToConfig,
  formToJumpSecretChange,
  formToPasswordChange,
  formToSshSecretChange,
  formToSslKeySecretChange,
  looksLikeConnection,
  validateForm,
  type ConnectionForm,
} from "@/features/connections/form";
import { hostKeyStop, type HostKeyStop } from "@/features/connections/hostKey";
import { TestResult } from "@/features/connections/TestResult";
import { useSaveConnection } from "@/features/connections/useConnections";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { useGeneral } from "@/stores/general";

interface ConnectionDialogProps {
  /** The connection to edit, or null to create one. */
  connection: ConnectionConfig | null;
  /** What a new connection starts with, when something was read already. */
  start?: ParsedConnectionUrl | null;
  /** Group names already in use, offered as suggestions. */
  groups: string[];
  onClose: () => void;
}

/** Mount this only while it should be visible: the form state resets each time it opens. */
export function ConnectionDialog({ connection, start, groups, onClose }: ConnectionDialogProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-xl">
        <ConnectionFormBody
          connection={connection}
          start={start}
          groups={groups}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function ConnectionFormBody({ connection, start, groups, onClose }: ConnectionDialogProps) {
  const [form, setForm] = useState<ConnectionForm>(() => {
    if (connection) return formFromConnection(connection);
    const blank = { ...emptyForm, safeMode: useGeneral.getState().defaultSafeMode };
    return start ? applyParsedUrl(blank, start) : blank;
  });
  const [open, setOpen] = useState<Part[]>(() => openAtFirst(form));
  const usualSafeMode = useGeneral((g) => g.defaultSafeMode);
  const element = useRef<HTMLFormElement>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const save = useSaveConnection();
  const test = useMutation({
    mutationFn: (values: ConnectionForm) =>
      commands.testConnection(
        formToConfig(values),
        formToPasswordChange(values),
        formToSshSecretChange(values),
        formToSslKeySecretChange(values),
        formToJumpSecretChange(values),
      ),
  });
  const sshTest = useMutation({
    mutationFn: (values: ConnectionForm) =>
      commands.testSsh(
        formToConfig(values),
        formToSshSecretChange(values),
        formToJumpSecretChange(values),
      ),
  });
  const [trusting, setTrusting] = useState(false);
  const [trustError, setTrustError] = useState<unknown>(null);

  const errors = validateForm(form);
  const isValid = Object.keys(errors).length === 0;
  const fieldError = (key: keyof typeof errors) => (showErrors ? errors[key] : undefined);

  /** Change fields. Any edit makes an earlier test result stale. */
  function update(patch: FormPatch) {
    setForm((current) => ({
      ...current,
      ...(typeof patch === "function" ? patch(current) : patch),
    }));
    test.reset();
    sshTest.reset();
    setTrustError(null);
  }

  async function importUrl(text: string): Promise<boolean> {
    try {
      const parsed = await commands.parseConnectionUrl(text.trim());
      setForm((current) => applyParsedUrl(current, parsed));
      setUrlError(null);
      test.reset();
      sshTest.reset();
      return true;
    } catch (error) {
      setUrlError(errorMessage(error));
      return false;
    }
  }

  /** Pasting a URL, a psql command or a DATABASE_URL line anywhere in the form fills the whole form. */
  function handlePaste(event: ClipboardEvent<HTMLFormElement>) {
    const text = event.clipboardData.getData("text");
    if (looksLikeConnection(text)) {
      event.preventDefault();
      void importUrl(text);
    }
  }

  const setPart = (part: Part, shown: boolean) =>
    setOpen((now) => (shown ? [...now, part] : now.filter((p) => p !== part)));

  /** Focus a field, opening the part it is in first. */
  function goTo(find: () => HTMLElement | null | undefined, parts: Part[]) {
    setOpen((now) => [...new Set([...now, ...parts])]);
    requestAnimationFrame(() => {
      const target = find();
      target?.focus({ preventScroll: true });
      // Not only as far as it takes: the bar with the buttons covers the lower edge.
      target?.scrollIntoView({ block: "center" });
    });
  }

  /** `false`, with the first problem in view, when the form can't be used yet. */
  function check(): boolean {
    if (isValid) return true;
    setShowErrors(true);
    goTo(
      () => element.current?.querySelector<HTMLElement>("[aria-invalid=true], [data-error]"),
      partsWithErrors(errors),
    );
    return false;
  }

  function handleTest() {
    if (!check()) return;
    sshTest.reset();
    test.mutate(form);
  }

  function handleTestSsh() {
    if (!check()) return;
    test.reset();
    sshTest.mutate(form);
  }

  /** The host key the last test stopped at is trusted; the same test runs again. */
  async function trustAndRetry(stop: HostKeyStop, again: "connection" | "ssh") {
    setTrusting(true);
    setTrustError(null);
    try {
      await commands.trustSshHost(stop.fingerprint);
      if (again === "ssh") sshTest.mutate(form);
      else test.mutate(form);
    } catch (error) {
      (again === "ssh" ? sshTest : test).reset();
      setTrustError(error);
    } finally {
      setTrusting(false);
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    try {
      await save.mutateAsync({
        config: formToConfig(form),
        password: formToPasswordChange(form),
        sshSecret: formToSshSecretChange(form),
        sslKeySecret: formToSslKeySecretChange(form),
        sshJumpSecret: formToJumpSecretChange(form),
      });
      onClose();
    } catch {
      // The error is shown under the buttons.
    }
  }

  const busy = save.isPending || test.isPending || sshTest.isPending || trusting;
  const part = { form, update, error: fieldError };

  return (
    <form
      ref={element}
      noValidate
      onSubmit={handleSave}
      onPaste={handlePaste}
      className="flex flex-col gap-4"
    >
      <DialogHeader className="items-center text-center">
        <DialogTitle>{connection ? "Edit connection" : "New connection"}</DialogTitle>
        <DialogDescription>
          PostgreSQL. Passwords are stored in the macOS Keychain, never in a file.
        </DialogDescription>
      </DialogHeader>

      <BasicFields {...part} groups={groups} urlError={urlError} onUrl={importUrl} />

      <div className="overflow-hidden rounded-xl border bg-muted/30">
        <Fold
          title="Security (SSL)"
          summary={sslSummary(form)}
          open={open.includes("ssl")}
          onOpen={(shown) => setPart("ssl", shown)}
        >
          <SslFields {...part} />
        </Fold>
        <Fold
          title="SSH tunnel"
          summary={sshSummary(form)}
          open={open.includes("ssh")}
          onOpen={(shown) => setPart("ssh", shown)}
        >
          <SshFields {...part} busy={busy} onTest={handleTestSsh} />
        </Fold>
        <Fold
          title="Limits"
          summary={limitsSummary(form, usualSafeMode)}
          open={open.includes("limits")}
          onOpen={(shown) => setPart("limits", shown)}
        >
          <LimitFields {...part} />
        </Fold>
      </div>

      {/* Stays in view while the fields scroll, with the answer to Test and Save. */}
      <DialogFooter className="sticky -bottom-4 bg-muted sm:flex-col">
        <div aria-live="polite" className="max-h-56 overflow-y-auto text-sm empty:hidden">
          {test.isPending && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Testing…
            </p>
          )}
          {test.isSuccess &&
            // A new SSH host key is not a failure yet: it asks to be trusted.
            (hostKeyStop(test.data.failure?.error)?.kind === "unknown" ? (
              <TestFailure
                error={test.data.failure?.error}
                busy={trusting}
                onTrust={(stop) => void trustAndRetry(stop, "connection")}
              />
            ) : (
              <TestResult
                test={test.data}
                onGoTo={(id) => {
                  const inside = partOfField(id);
                  goTo(() => document.getElementById(id), inside ? [inside] : []);
                }}
              />
            ))}
          {sshTest.isPending && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Testing SSH…
            </p>
          )}
          {sshTest.isSuccess && (
            <SshAnswer test={sshTest.data} address={`${form.host}:${form.port}`} />
          )}
          <TestFailure
            error={test.error}
            busy={trusting}
            onTrust={(stop) => void trustAndRetry(stop, "connection")}
          />
          <TestFailure
            error={sshTest.error}
            busy={trusting}
            onTrust={(stop) => void trustAndRetry(stop, "ssh")}
          />
          {trustError !== null && <ErrorNote error={trustError} />}
          {save.isError && <ErrorNote error={save.error} />}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="button" variant="outline" onClick={handleTest} disabled={busy}>
            Test
          </Button>
          <Button type="submit" disabled={busy}>
            <BusyLabel busy={save.isPending} working="Saving…">
              Save
            </BusyLabel>
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
