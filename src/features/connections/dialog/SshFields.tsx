import { MinusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FileButton,
  HostAndPort,
  LinkButton,
  Row,
  SecretInput,
  type PartProps,
} from "@/features/connections/dialog/fields";
import { JumpHostFields } from "@/features/connections/dialog/JumpHostFields";
import { applySshAlias } from "@/features/connections/form";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";

/** Reach the database through an SSH server, and that one through a jump host. */
export function SshFields({
  form,
  update,
  error,
  busy,
  onTest,
}: PartProps & {
  busy: boolean;
  /** Test the SSH login only. */
  onTest: () => void;
}) {
  const [aliasNote, setAliasNote] = useState<string | null>(null);

  /** Fill the SSH section from the entry of `~/.ssh/config` for the host typed in it. */
  async function fillFromSshConfig() {
    const name = form.sshHost.trim();
    if (!name) return setAliasNote("Type the host name or alias first.");
    try {
      const alias = await commands.resolveSshAlias(name);
      if (!alias) return setAliasNote(`No entry for "${name}" in ~/.ssh/config.`);
      update((current) => applySshAlias(current, alias));
      setAliasNote(
        alias.jump
          ? `Filled from ~/.ssh/config, with its jump host ${alias.jump.host}.`
          : "Filled from ~/.ssh/config.",
      );
    } catch (error) {
      setAliasNote(errorMessage(error));
    }
  }

  return (
    <>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={form.useSsh}
          onChange={(e) => update({ useSsh: e.target.checked })}
        />
        Reach the database through an SSH server
      </label>
      {form.useSsh && (
        <>
          <p className="text-xs text-muted-foreground">
            The host and port above are the database as the SSH server sees it:{" "}
            <span className="font-mono">localhost</span> is the SSH server itself.
          </p>
          <Row label="Server" htmlFor="ssh-host" error={error("sshHost") ?? error("sshPort")}>
            <HostAndPort
              prefix="ssh"
              host={form.sshHost}
              port={form.sshPort}
              hostError={error("sshHost")}
              portError={error("sshPort")}
              onHost={(sshHost) => update({ sshHost })}
              onPort={(sshPort) => update({ sshPort })}
            />
          </Row>
          <Row label="User" htmlFor="ssh-user" error={error("sshUser")}>
            <Input
              id="ssh-user"
              value={form.sshUser}
              onChange={(e) => update({ sshUser: e.target.value })}
              aria-invalid={!!error("sshUser")}
              autoComplete="off"
              spellCheck={false}
            />
          </Row>
          {form.sshAuth !== "agent" && (
            <Row
              label={form.sshAuth === "password" ? "Password" : "Passphrase"}
              htmlFor="ssh-secret"
            >
              <SecretInput
                id="ssh-secret"
                noun="secret"
                value={form.sshSecret}
                saved={form.hasSshSecret}
                removing={form.removeSshSecret}
                placeholder={form.sshAuth === "password" ? "Required" : "Only if the key has one"}
                onChange={(sshSecret) => update({ sshSecret })}
                onRemove={(removeSshSecret) => update({ removeSshSecret })}
              />
            </Row>
          )}
          <Row
            label={
              <label className="flex cursor-pointer items-center justify-end gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.sshAuth === "privateKey"}
                  onChange={(e) =>
                    // A saved secret belongs to the way it was saved for.
                    update({
                      sshAuth: e.target.checked ? "privateKey" : "password",
                      sshSecret: "",
                      removeSshSecret: form.hasSshSecret,
                    })
                  }
                />
                Use SSH key
              </label>
            }
            error={error("sshKeyPath")}
          >
            {form.sshAuth === "privateKey" ? (
              <div className="flex gap-2">
                <Input
                  id="ssh-key"
                  aria-label="Private key file"
                  value={form.sshKeyPath}
                  onChange={(e) => update({ sshKeyPath: e.target.value })}
                  placeholder="~/.ssh/id_ed25519"
                  aria-invalid={!!error("sshKeyPath")}
                  autoComplete="off"
                  spellCheck={false}
                />
                <FileButton
                  label="Browse…"
                  value=""
                  title="Choose the private key file"
                  className="flex-none"
                  onChange={(sshKeyPath) => update({ sshKeyPath })}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Clear the key file"
                  title="Clear the key file"
                  disabled={!form.sshKeyPath}
                  onClick={() => update({ sshKeyPath: "" })}
                >
                  <MinusIcon />
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {form.sshAuth === "agent"
                  ? "The keys of the running ssh-agent (SSH_AUTH_SOCK) are tried in turn. Add yours with ssh-add."
                  : "Log in with the password above."}
              </p>
            )}
            <LinkButton
              onClick={() =>
                update({
                  sshAuth: form.sshAuth === "agent" ? "password" : "agent",
                  sshSecret: "",
                  removeSshSecret: form.hasSshSecret,
                })
              }
            >
              {form.sshAuth === "agent" ? "Use a password or key" : "Use the ssh-agent instead"}
            </LinkButton>
          </Row>

          <JumpHostFields form={form} update={update} error={error} />

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fillFromSshConfig()}
            >
              Fill from ~/.ssh/config
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={onTest} disabled={busy}>
              Test SSH
            </Button>
            {aliasNote && (
              <span role="status" className="text-xs text-muted-foreground">
                {aliasNote}
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}
