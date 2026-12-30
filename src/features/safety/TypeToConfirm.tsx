import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** On production: the word to type, in the words that also say how else it can be done. */
export function TypeToConfirm({
  id,
  word,
  hold,
  value,
  onChange,
}: {
  id: string;
  word: string;
  /** The button that can be held instead. Without it typing is the only way. */
  hold?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const name = <span className="font-mono break-all">{word}</span>;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} id={`${id}-label`} className="block leading-snug">
        This is production.{" "}
        {hold ? (
          <>
            Hold “{hold}” for 2 seconds, or type {name} instead.
          </>
        ) : (
          <>Type {name} to confirm.</>
        )}
      </Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
    </div>
  );
}
