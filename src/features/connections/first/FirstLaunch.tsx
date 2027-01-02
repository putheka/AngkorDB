import { useQuery } from "@tanstack/react-query";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import type { ParsedConnectionUrl } from "@/bindings";
import { BusyLabel } from "@/components/BusyLabel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { openFirstTable } from "@/features/connections/first/openFirstTable";
import { holdsSecret } from "@/features/connections/first/pasted";
import {
  applyParsedUrl,
  emptyForm,
  formToConfig,
  formToPasswordChange,
} from "@/features/connections/form";
import { useSaveConnection } from "@/features/connections/useConnections";
import { errorMessage } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { words } from "@/lib/words";
import { useGeneral } from "@/stores/general";
import { useSessionStore } from "@/stores/session";
import { useWelcome } from "@/stores/welcome";

/**
 * The first launch (ANG-163): one field to paste into, and the other ways in below it. Shown while
 * nothing is saved.
 */
export function FirstLaunch({
  onImport,
  onBusy,
}: {
  onImport: () => void;
  /** Connecting: keep this screen although a connection is saved by now. */
  onBusy: (busy: boolean) => void;
}) {
  const [found, setFound] = useState<ParsedConnectionUrl | null>(null);

  return (
    <div className="mx-auto flex h-full w-full max-w-xl flex-col justify-center gap-6 overflow-y-auto px-6 py-10">
      <h1 className="text-xl font-semibold">Connect to a PostgreSQL database</h1>
      {found ? (
        <Found
          key={`${found.host}:${found.port}`}
          found={found}
          onBack={() => setFound(null)}
          onBusy={onBusy}
        />
      ) : (
        <Paste onFound={setFound} onImport={onImport} />
      )}
    </div>
  );
}

function Paste({
  onFound,
  onImport,
}: {
  onFound: (found: ParsedConnectionUrl) => void;
  onImport: () => void;
}) {
  const [text, setText] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const id = useId();
  const secret = holdsSecret(text);

  async function read(input: string) {
    const run = ++latest.current;
    try {
      const found = await commands.parseConnectionUrl(input);
      if (run === latest.current) onFound(found);
    } catch (e) {
      if (run === latest.current) setError(errorMessage(e));
    }
  }

  return (
    <>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void read(text);
        }}
      >
        <Label htmlFor={id}>Paste a connection URL</Label>
        <div className="relative">
          <Input
            id={id}
            autoFocus
            // A password in it is dots from the moment it is there.
            type={secret && !shown ? "password" : "text"}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onPaste={(e) => {
              // Into an empty field: read at once, with the lines an input would drop.
              if (text !== "") return;
              const pasted = e.clipboardData.getData("text");
              if (!pasted.trim()) return;
              e.preventDefault();
              setText(pasted.trim().replace(/\s*\n\s*/g, " "));
              setError(null);
              void read(pasted);
            }}
            placeholder="postgres://user:password@host:5432/database"
            aria-invalid={error !== null}
            aria-describedby={`${id}-help`}
            className="h-12 pr-12 font-mono text-sm"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {secret && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="absolute top-1/2 right-2 -translate-y-1/2"
              aria-label={shown ? "Hide the text" : "Show the text"}
              onClick={() => setShown(!shown)}
            >
              {shown ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
          )}
        </div>
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {error ? (
            <span role="alert" className="text-destructive">
              {error}
            </span>
          ) : (
            <>
              A <span className="font-mono">psql</span> command or the{" "}
              <span className="font-mono">DATABASE_URL</span> line of an env file works too.
            </>
          )}
        </p>
      </form>

      <div className="flex flex-col items-start gap-1 text-sm">
        <Way onClick={() => useWelcome.getState().requestNewConnection()}>Fill in a form</Way>
        <Way onClick={onImport}>Import connections from a file</Way>
        <LocalServers onPick={onFound} />
      </div>
    </>
  );
}

function Way({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="quiet" className="-ml-2.5" onClick={onClick}>
      {children}
    </Button>
  );
}

/** The servers of this Mac, when there are any. */
function LocalServers({ onPick }: { onPick: (found: ParsedConnectionUrl) => void }) {
  const look = useGeneral((s) => s.findLocalServers);
  const servers = useQuery({
    queryKey: ["localServers"],
    queryFn: () => commands.findLocalServers(),
    enabled: look,
    staleTime: 0,
    // A server started a moment ago is found when the person comes back to the app.
    refetchOnWindowFocus: true,
    retry: false,
  });
  if (!look) return null;
  return servers.data?.map(({ port, user }) => (
    <Way
      key={port}
      onClick={() =>
        onPick({
          name: servers.data.length > 1 ? words(`This Mac, port ${port}`) : words("This Mac"),
          host: "localhost",
          port,
          user,
          password: null,
          // Every server has this one.
          database: "postgres",
          sslMode: "prefer",
        })
      }
    >
      Use the server on {words("this Mac")} (port {port})
    </Way>
  ));
}

/** What was read, ready to connect with one key. Nothing is saved before it works. */
function Found({
  found,
  onBack,
  onBusy,
}: {
  found: ParsedConnectionUrl;
  onBack: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const save = useSaveConnection();
  const [password, setPassword] = useState(found.password ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ cause: string; advice: string | null } | null>(null);
  const passwordBox = useRef<HTMLInputElement>(null);
  const id = useId();
  // As long as the pasted password is not refused there is nothing to type.
  const [askPassword, setAskPassword] = useState(found.password === null);

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const form = applyParsedUrl(
      { ...emptyForm, safeMode: useGeneral.getState().defaultSafeMode },
      { ...found, password: password || null },
    );
    const config = formToConfig(form);
    const change = formToPasswordChange(form);
    setBusy(true);
    setProblem(null);
    onBusy(true);
    try {
      const { failure } = await commands.testConnection(config, change, null, null, null);
      if (failure) {
        setProblem(failure);
        if (failure.field === "password" || failure.field === "user") {
          setAskPassword(true);
          requestAnimationFrame(() => passwordBox.current?.select());
        }
        return;
      }
      const saved = await save.mutateAsync({
        config,
        password: change,
        sshSecret: null,
        sslKeySecret: null,
        sshJumpSecret: null,
      });
      await useSessionStore.getState().connect(saved);
      await openFirstTable(saved.id);
    } catch (e) {
      setProblem({ cause: errorMessage(e), advice: null });
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => void connect(e)}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl border bg-card p-4 text-sm">
        <Fact name="Server">
          {found.host}:{found.port}
        </Fact>
        <Fact name="Database">{found.database}</Fact>
        <Fact name="User">{found.user}</Fact>
        <Fact name="SSL">{found.sslMode}</Fact>
        {!askPassword && (
          <>
            <dt className="text-muted-foreground">Password</dt>
            <dd>{words("Goes to your Keychain, nowhere else")}</dd>
          </>
        )}
      </dl>
      {askPassword && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={id}>Password, if it needs one</Label>
          <Input
            id={id}
            ref={passwordBox}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={words("Kept in your Keychain")}
            autoComplete="new-password"
          />
        </div>
      )}
      {problem && (
        <div role="alert" className="text-sm">
          <p className="text-destructive">{problem.cause}</p>
          {problem.advice && <p className="text-muted-foreground">{problem.advice}</p>}
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" autoFocus aria-disabled={busy}>
          <BusyLabel busy={busy} working="Connecting…">
            Connect
          </BusyLabel>
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() =>
            useWelcome
              .getState()
              .requestNewConnection({ ...found, password: password || found.password })
          }
        >
          Change details…
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onBack}>
          Back
        </Button>
      </div>
    </form>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 font-mono break-all">{children}</dd>
    </>
  );
}
