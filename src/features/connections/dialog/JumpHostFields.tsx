import type { SshAuth } from "@/bindings";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FileButton,
  HostAndPort,
  Row,
  SecretInput,
  type PartProps,
} from "@/features/connections/dialog/fields";
import { SSH_AUTH_METHODS, sshSecretLabel } from "@/features/connections/form";

export function JumpHostFields({ form, update, error }: PartProps) {
  return (
    <div className="flex flex-col gap-3 rounded-md border border-dashed p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={form.useJump}
          onChange={(e) => update({ useJump: e.target.checked })}
        />
        Go through a jump host first
      </label>
      {form.useJump && (
        <>
          <p className="text-xs text-muted-foreground">
            You connect to the jump host (a bastion), and the SSH server above is reached from it.
          </p>
          <Row label="Jump host" htmlFor="jump-host" error={error("jumpHost") ?? error("jumpPort")}>
            <HostAndPort
              prefix="jump"
              host={form.jumpHost}
              port={form.jumpPort}
              hostError={error("jumpHost")}
              portError={error("jumpPort")}
              onHost={(jumpHost) => update({ jumpHost })}
              onPort={(jumpPort) => update({ jumpPort })}
            />
          </Row>
          <Row label="User" htmlFor="jump-user" error={error("jumpUser")}>
            <Input
              id="jump-user"
              value={form.jumpUser}
              onChange={(e) => update({ jumpUser: e.target.value })}
              aria-invalid={!!error("jumpUser")}
              autoComplete="off"
              spellCheck={false}
            />
          </Row>
          <Row label="Log in with" htmlFor="jump-auth">
            <Select
              value={form.jumpAuth}
              onValueChange={(v) =>
                update({
                  jumpAuth: v as SshAuth["kind"],
                  jumpSecret: "",
                  removeJumpSecret: form.hasJumpSecret,
                })
              }
            >
              <SelectTrigger id="jump-auth" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SSH_AUTH_METHODS.map((method) => (
                  <SelectItem key={method.value} value={method.value}>
                    {method.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {form.jumpAuth === "privateKey" && (
            <Row label="Key file" error={error("jumpKeyPath")}>
              <div className="flex gap-2">
                <Input
                  id="jump-key"
                  aria-label="Jump host private key file"
                  value={form.jumpKeyPath}
                  onChange={(e) => update({ jumpKeyPath: e.target.value })}
                  placeholder="~/.ssh/id_ed25519"
                  aria-invalid={!!error("jumpKeyPath")}
                  autoComplete="off"
                  spellCheck={false}
                />
                <FileButton
                  label="Browse…"
                  value=""
                  title="Choose the private key file"
                  className="flex-none"
                  onChange={(jumpKeyPath) => update({ jumpKeyPath })}
                />
              </div>
            </Row>
          )}
          {form.jumpAuth !== "agent" && (
            <Row label={sshSecretLabel(form.jumpAuth)} htmlFor="jump-secret">
              <SecretInput
                id="jump-secret"
                noun="secret"
                value={form.jumpSecret}
                saved={form.hasJumpSecret}
                removing={form.removeJumpSecret}
                placeholder={form.jumpAuth === "password" ? "Required" : "Only if the key has one"}
                onChange={(jumpSecret) => update({ jumpSecret })}
                onRemove={(removeJumpSecret) => update({ removeJumpSecret })}
              />
            </Row>
          )}
        </>
      )}
    </div>
  );
}
