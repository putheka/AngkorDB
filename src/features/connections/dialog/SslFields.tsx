import { MinusIcon } from "lucide-react";

import type { SslMode } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FileButton, Row, SecretInput, type PartProps } from "@/features/connections/dialog/fields";
import { SSL_MODE_HELP, SSL_MODES, verifiesCertificate } from "@/features/connections/form";

export function SslFields({ form, update, error }: PartProps) {
  const hasFiles = Boolean(form.sslRootCert || form.sslClientCert || form.sslClientKey);
  return (
    <>
      <Row label="SSL mode" htmlFor="conn-ssl">
        <Select value={form.sslMode} onValueChange={(v) => update({ sslMode: v as SslMode })}>
          <SelectTrigger id="conn-ssl" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SSL_MODES.map((mode) => (
              <SelectItem key={mode.value} value={mode.value}>
                {mode.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{SSL_MODE_HELP[form.sslMode]}</p>
      </Row>
      {(form.sslMode !== "disable" || hasFiles) && (
        <Row label="SSL keys" error={error("sslClientCert")}>
          <div className="flex gap-2">
            {verifiesCertificate(form.sslMode) && (
              <FileButton
                label="CA cert…"
                value={form.sslRootCert}
                onChange={(sslRootCert) => update({ sslRootCert })}
              />
            )}
            <FileButton
              label="Cert…"
              value={form.sslClientCert}
              onChange={(sslClientCert) => update({ sslClientCert })}
            />
            <FileButton
              label="Key…"
              value={form.sslClientKey}
              onChange={(sslClientKey) => update({ sslClientKey })}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Clear the SSL files"
              title="Clear the SSL files"
              disabled={!form.sslRootCert && !form.sslClientCert && !form.sslClientKey}
              onClick={() => update({ sslRootCert: "", sslClientCert: "", sslClientKey: "" })}
            >
              <MinusIcon />
            </Button>
          </div>
        </Row>
      )}
      {form.sslMode !== "disable" && form.sslClientKey.trim() !== "" && (
        <Row label="Key passphrase" htmlFor="ssl-passphrase">
          <SecretInput
            id="ssl-passphrase"
            noun="passphrase"
            value={form.sslKeySecret}
            saved={form.hasSslKeySecret}
            removing={form.removeSslKeySecret}
            placeholder="Only if the key has one"
            onChange={(sslKeySecret) => update({ sslKeySecret })}
            onRemove={(removeSslKeySecret) => update({ removeSslKeySecret })}
          />
        </Row>
      )}
    </>
  );
}
